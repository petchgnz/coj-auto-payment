import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AutomationRunner } from '../src/main/services/automationRunner'
import { BrowserService } from '../src/main/services/browserService'
import { DEFAULT_SETTINGS } from '../src/main/services/configService'
import type { AppSettings, CimsSelectors, PaymentRow } from '../src/shared/types'

/**
 * Real CIMS: after login, clicking the payment menu opens ffn0620 in a NEW
 * popup window while the original menu window stays open. The automation must
 * find and use that popup instead of the original tab.
 */
let browserService: BrowserService
let selectors: CimsSelectors
let testSettings: AppSettings

beforeAll(async () => {
  selectors = JSON.parse(
    await readFile(join(process.cwd(), 'config', 'selectors.default.json'), 'utf-8')
  ) as CimsSelectors

  testSettings = { ...DEFAULT_SETTINGS, mode: 'mock', mockPort: 0, stepDelayMs: 0 }
  browserService = new BrowserService()
  await browserService.launch(testSettings, {
    headless: true,
    workPageUrlPattern: selectors.paymentPage.urlPattern
  })
}, 30_000)

afterAll(async () => {
  await browserService.close()
})

const resolveOptions = () => ({
  urlPattern: selectors.paymentPage.urlPattern,
  readySelector: selectors.paymentPage.moneyTypeSelect,
  timeoutMs: 2_000
})

describe('CIMS menu opens ffn0620 in a popup window', () => {
  it('throws a clear Thai error when only the menu window is open', async () => {
    const mock = browserService.getMockServer()!
    const menuPage = browserService.getActivePage()!
    await menuPage.goto(mock.menuPageUrl, { waitUntil: 'domcontentloaded' })

    expect(browserService.getStatus().workPageUrl).toBeUndefined()
    await expect(browserService.resolveWorkPage(resolveOptions())).rejects.toThrow(
      /ไม่พบหน้าสั่งจ่าย/
    )
  })

  it('resolves the popup and completes a row while the menu window stays open', async () => {
    const mock = browserService.getMockServer()!
    mock.reset(485)
    const menuPage = browserService.getOpenPages()[0]

    const [popup] = await Promise.all([
      menuPage.waitForEvent('popup'),
      menuPage.locator('#menu-ffn0620').click()
    ])
    await popup.waitForLoadState('domcontentloaded')

    const workPage = await browserService.resolveWorkPage(resolveOptions())
    expect(workPage).toBe(popup)
    expect(workPage).not.toBe(menuPage)
    expect(menuPage.isClosed()).toBe(false)
    expect(browserService.getStatus().state).toBe('connected')
    expect(browserService.getStatus().workPageUrl).toContain('ffn0620.php')

    const rows: PaymentRow[] = [
      {
        rowNumber: 2,
        transactionDate: '13/11/2569',
        reportRefNo: '16656',
        expectedRefNo: '485',
        payeeName: 'นางสาวจันทร์พิมพ์ รมยเวศม์',
        selected: true
      }
    ]
    const results = await new AutomationRunner().start(rows, {
      page: workPage,
      settings: testSettings,
      selectors
    })

    expect(results[0].state).toBe('success')
    expect(mock.getState().payments).toHaveLength(1)
  }, 30_000)

  it('stays connected when the popup is closed, and reports the page as missing', async () => {
    const popup = browserService
      .getOpenPages()
      .find((p) => p.url().includes('ffn0620.php'))!
    await popup.close()

    expect(browserService.getStatus().state).toBe('connected')
    expect(browserService.getStatus().workPageUrl).toBeUndefined()
    await expect(browserService.resolveWorkPage(resolveOptions())).rejects.toThrow(
      /ไม่พบหน้าสั่งจ่าย/
    )
  })
})
