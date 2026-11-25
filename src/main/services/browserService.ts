import { EventEmitter } from 'node:events'
import { chromium, type Browser, type BrowserContext, type LaunchOptions, type Page } from 'playwright-core'
import { startMockCimsServer, type MockCimsServerInstance } from '../../../mock-cims/server'
import type { AppSettings, BrowserConnectionStatus } from '../../shared/types'

export interface BrowserLaunchOptions {
  headless?: boolean
}

/**
 * Manages a dedicated Chromium/Chrome window for the user to log in once to CIMS
 * (or auto-starts the local Mock CIMS server when `settings.mode === 'mock'`).
 */
export class BrowserService extends EventEmitter {
  private browser: Browser | null = null
  private context: BrowserContext | null = null
  private page: Page | null = null
  private mockServer: MockCimsServerInstance | null = null
  private status: BrowserConnectionStatus = {
    state: 'disconnected',
    mode: 'mock'
  }

  getStatus(): BrowserConnectionStatus {
    return { ...this.status }
  }

  getActivePage(): Page | null {
    if (!this.page || this.page.isClosed()) return null
    return this.page
  }

  getMockServer(): MockCimsServerInstance | null {
    return this.mockServer
  }

  private setStatus(next: BrowserConnectionStatus): void {
    this.status = next
    this.emit('status-changed', this.getStatus())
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
      this.browser = await this.launchChromium(settings, headless)
      this.context = await this.browser.newContext({ viewport: null })
      this.page = await this.context.newPage()

      this.browser.on('disconnected', () => {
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

      this.page.on('close', () => {
        this.page = null
        if (this.status.state === 'connected') {
          this.setStatus({
            state: 'disconnected',
            mode: settings.mode,
            mockServerUrl
          })
        }
      })

      await this.page.goto(targetUrl, {
        waitUntil: 'domcontentloaded',
        timeout: settings.timeouts.navigationMs
      })

      this.setStatus({
        state: 'connected',
        mode: settings.mode,
        currentUrl: this.page.url(),
        mockServerUrl
      })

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
