import { EventEmitter } from 'node:events'
import { chromium, type Browser, type BrowserContext, type LaunchOptions, type Page } from 'playwright-core'
import { startMockCimsServer, type MockCimsServerInstance } from '../../../mock-cims/server'
import type { AppSettings, BrowserConnectionStatus } from '../../shared/types'

export interface BrowserLaunchOptions {
  headless?: boolean
  /**
   * URL fragment that identifies the CIMS payment page (e.g. `ffn0620.php`).
   * Used to track the page live in the connection status. Default: `ffn0620`.
   */
  workPageUrlPattern?: string
}

export interface ResolveWorkPageOptions {
  /** URL fragment of the payment page, e.g. `selectors.paymentPage.urlPattern`. */
  urlPattern: string
  /** Selector that must be visible on the payment page, e.g. `#pay_type`. */
  readySelector: string
  /** How long to wait for `readySelector` to become visible. */
  timeoutMs: number
}

const DEFAULT_WORK_PAGE_PATTERN = 'ffn0620'

/**
 * Manages a dedicated Chromium/Chrome window for the user to log in once to CIMS
 * (or auto-starts the local Mock CIMS server when `settings.mode === 'mock'`).
 *
 * Real CIMS opens the payment page (`ffn0620.php`) in a NEW popup window from
 * its menu, so every page in the browser context is tracked and the page to
 * automate is resolved at run time (see {@link resolveWorkPage}) rather than
 * assuming the first tab.
 */
export class BrowserService extends EventEmitter {
  private browser: Browser | null = null
  private context: BrowserContext | null = null
  /** Last resolved work page (or the initial tab before any resolution). */
  private page: Page | null = null
  private mockServer: MockCimsServerInstance | null = null
  private workPageUrlPattern = DEFAULT_WORK_PAGE_PATTERN
  private status: BrowserConnectionStatus = {
    state: 'disconnected',
    mode: 'mock'
  }

  getStatus(): BrowserConnectionStatus {
    return { ...this.status }
  }

  /**
   * Returns the most relevant open page without any DOM checks: the last
   * resolved page if still open, otherwise the newest page whose URL matches
   * the payment page pattern, otherwise the newest open page.
   */
  getActivePage(): Page | null {
    if (this.page && !this.page.isClosed()) return this.page
    const pages = this.getOpenPages()
    return this.findPagesByUrl(pages, this.workPageUrlPattern)[0] ?? pages[pages.length - 1] ?? null
  }

  /** All open pages in the automation browser context (creation order). */
  getOpenPages(): Page[] {
    if (!this.context) return []
    return this.context.pages().filter((p) => !p.isClosed())
  }

  getMockServer(): MockCimsServerInstance | null {
    return this.mockServer
  }

  /**
   * Finds the CIMS payment page among all open windows/tabs (including popups
   * opened by the CIMS menu), waits until it is ready and brings it to front.
   * Throws a user-friendly Thai error when it cannot be found.
   */
  async resolveWorkPage(options: ResolveWorkPageOptions): Promise<Page> {
    if (!this.context || !this.browser?.isConnected()) {
      throw new Error('ยังไม่ได้เปิดหน้าต่าง Chrome กรุณากด "เปิด Chrome เพื่อ Login" ก่อนเริ่มทำงาน')
    }

    const urlPattern = options.urlPattern.trim() || this.workPageUrlPattern
    const pages = this.getOpenPages()
    const urlMatches = this.findPagesByUrl(pages, urlPattern)

    let target: Page | null = null

    // 1) Newest page whose URL matches and already shows the ready selector
    for (const p of urlMatches) {
      if (await isSelectorVisible(p, options.readySelector)) {
        target = p
        break
      }
    }
    // 2) Newest URL match (may still be loading)
    if (!target && urlMatches.length > 0) target = urlMatches[0]
    // 3) Any page that shows the ready selector (URL pattern differs)
    if (!target) {
      for (const p of [...pages].reverse()) {
        if (await isSelectorVisible(p, options.readySelector)) {
          target = p
          break
        }
      }
    }

    if (!target) {
      const openUrls = pages.map((p) => p.url()).filter(Boolean)
      throw new Error(
        `ไม่พบหน้าสั่งจ่าย (${urlPattern}) ในหน้าต่าง Chrome ที่เปิดอยู่ ` +
          `กรุณา Login แล้วกดเมนูสั่งจ่ายใน CIMS ให้หน้าสั่งจ่ายเปิดขึ้นมาก่อนกดเริ่มทำงาน` +
          (openUrls.length > 0 ? ` (หน้าที่เปิดอยู่: ${openUrls.join(', ')})` : '')
      )
    }

    try {
      await target.locator(options.readySelector).first().waitFor({
        state: 'visible',
        timeout: options.timeoutMs
      })
    } catch {
      throw new Error(
        `พบหน้าสั่งจ่ายที่ ${target.url()} แต่ไม่พบช่อง "${options.readySelector}" ` +
          `กรุณารอให้หน้าโหลดเสร็จ หรือตรวจสอบค่า Selector ในเมนูตั้งค่า`
      )
    }

    await target.bringToFront().catch(() => {})
    this.page = target
    this.refreshStatus()
    return target
  }

  private findPagesByUrl(pages: Page[], pattern: string): Page[] {
    const needle = pattern.trim().toLowerCase()
    if (!needle) return []
    return pages.filter((p) => p.url().toLowerCase().includes(needle)).reverse()
  }

  private setStatus(next: BrowserConnectionStatus): void {
    this.status = next
    this.emit('status-changed', this.getStatus())
  }

  /** Re-emits the connected status with the current work page info. */
  private refreshStatus(): void {
    if (this.status.state !== 'connected') return
    const workPage = this.findPagesByUrl(this.getOpenPages(), this.workPageUrlPattern)[0] ?? null
    const active = this.getActivePage()
    const next: BrowserConnectionStatus = {
      ...this.status,
      currentUrl: active?.url(),
      workPageUrl: workPage?.url()
    }
    if (next.currentUrl === this.status.currentUrl && next.workPageUrl === this.status.workPageUrl) return
    this.setStatus(next)
  }

  private trackPage(page: Page): void {
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) this.refreshStatus()
    })
    page.on('close', () => {
      if (this.page === page) this.page = null
      // User closed every window: treat as disconnected (browser may stay alive).
      if (this.context && this.getOpenPages().length === 0 && this.status.state === 'connected') {
        void this.close()
        return
      }
      this.refreshStatus()
    })
    this.refreshStatus()
  }

  private async launchChromium(settings: AppSettings, headless: boolean): Promise<Browser> {
    const baseOptions: LaunchOptions = {
      headless,
      args: ['--start-maximized']
    }

    if (settings.browserExecutablePath.trim()) {
      return chromium.launch({
        ...baseOptions,
        executablePath: settings.browserExecutablePath.trim()
      })
    }

    const channels =
      settings.browserChannel === 'msedge' ? (['msedge', 'chrome'] as const) : (['chrome', 'msedge'] as const)

    let lastError: unknown
    for (const channel of channels) {
      try {
        return await chromium.launch({ ...baseOptions, channel })
      } catch (err) {
        lastError = err
      }
    }

    throw new Error(
      `ไม่สามารถเปิด Google Chrome หรือ Microsoft Edge ได้: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`
    )
  }

  async launch(
    settings: AppSettings,
    options: BrowserLaunchOptions = {}
  ): Promise<BrowserConnectionStatus> {
    await this.close()

    this.workPageUrlPattern = options.workPageUrlPattern?.trim() || DEFAULT_WORK_PAGE_PATTERN
    this.setStatus({
      state: 'connecting',
      mode: settings.mode
    })

    try {
      let targetUrl = settings.cimsUrl
      let mockServerUrl: string | undefined

      if (settings.mode === 'mock') {
        try {
          this.mockServer = await startMockCimsServer({ port: settings.mockPort })
          targetUrl = this.mockServer.paymentPageUrl
          mockServerUrl = this.mockServer.baseUrl
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code
          if (code === 'EADDRINUSE' && settings.mockPort > 0) {
            // Reuse externally started Mock CIMS server (e.g., `npm run mock:cims` / `dev:all`)
            mockServerUrl = `http://127.0.0.1:${settings.mockPort}`
            targetUrl = `${mockServerUrl}/cims/ffn0620.php`
          } else {
            throw err
          }
        }
      }

      const headless = options.headless ?? false
      const browser = await this.launchChromium(settings, headless)
      this.browser = browser
      const context = await browser.newContext({ viewport: null })
      this.context = context

      browser.on('disconnected', () => {
        if (this.browser !== browser) return
        this.browser = null
        this.context = null
        this.page = null
        if (this.status.state !== 'disconnected') {
          this.setStatus({
            state: 'disconnected',
            mode: settings.mode,
            mockServerUrl
          })
        }
      })

      // Track every window/tab, including popups opened by the CIMS menu.
      context.on('page', (page) => this.trackPage(page))

      this.page = await context.newPage()

      await this.page.goto(targetUrl, {
        waitUntil: 'domcontentloaded',
        timeout: settings.timeouts.navigationMs
      })

      this.setStatus({
        state: 'connected',
        mode: settings.mode,
        mockServerUrl
      })
      this.refreshStatus()

      return this.getStatus()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await this.cleanupResources()
      this.setStatus({
        state: 'disconnected',
        mode: settings.mode,
        errorMessage: message
      })
      throw error
    }
  }

  async close(): Promise<BrowserConnectionStatus> {
    const mode = this.status.mode
    await this.cleanupResources()
    this.setStatus({
      state: 'disconnected',
      mode
    })
    return this.getStatus()
  }

  private async cleanupResources(): Promise<void> {
    const browser = this.browser
    this.browser = null
    this.context = null
    this.page = null

    if (browser) {
      try {
        await browser.close()
      } catch {
        // Ignore errors when browser was already closed by user
      }
    }

    const mock = this.mockServer
    this.mockServer = null
    if (mock) {
      try {
        await mock.close()
      } catch {
        // Ignore close errors
      }
    }
  }
}

async function isSelectorVisible(page: Page, selector: string): Promise<boolean> {
  try {
    return await page.locator(selector).first().isVisible()
  } catch {
    return false
  }
}
