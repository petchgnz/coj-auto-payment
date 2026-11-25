import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AutomationRunner } from '../src/main/services/automationRunner'
import { BrowserService } from '../src/main/services/browserService'
import { DEFAULT_SETTINGS } from '../src/main/services/configService'
import { parseWorkbook } from '../src/main/services/excelService'
import type { AppSettings, CimsSelectors, PaymentRow } from '../src/shared/types'

let browserService: BrowserService
let selectors: CimsSelectors
let testSettings: AppSettings

beforeAll(async () => {
  const selectorsRaw = await readFile(
    join(process.cwd(), 'config', 'selectors.default.json'),
    'utf-8'
  )
  selectors = JSON.parse(selectorsRaw) as CimsSelectors

  testSettings = {
    ...DEFAULT_SETTINGS,
    mode: 'mock',
    mockPort: 0, // ephemeral port
    stepDelayMs: 0
  }

  browserService = new BrowserService()
  await browserService.launch(testSettings, { headless: true })
}, 30_000)

afterAll(async () => {
  await browserService.close()
})

beforeEach(async () => {
  const mock = browserService.getMockServer()
  expect(mock).not.toBeNull()
  mock!.reset(485)

  const page = browserService.getActivePage()
  expect(page).not.toBeNull()
  await page!.goto(mock!.paymentPageUrl, { waitUntil: 'domcontentloaded' })
})

describe('AutomationRunner E2E (Playwright + Mock CIMS)', () => {
  it('completes all 3 rows from templates/payment-list-template.xlsx end-to-end', async () => {
    const templatePath = join(process.cwd(), 'templates', 'payment-list-template.xlsx')
    const parsed = await parseWorkbook(templatePath)
    expect(parsed.rows).toHaveLength(3)

    const runner = new AutomationRunner()
    const page = browserService.getActivePage()!

    const results = await runner.start(parsed.rows, {
      page,
      settings: testSettings,
      selectors
    })

    expect(results).toHaveLength(3)
    for (const r of results) {
      expect(r.state).toBe('success')
      expect(r.currentStep).toBe(14)
    }
    expect(results.map((r) => r.actualRefNo)).toEqual(['485', '486', '487'])

    const mockState = browserService.getMockServer()!.getState()
    expect(mockState.payments).toHaveLength(3)

    expect(mockState.payments[0]).toMatchObject({
      moneyType: 'เงินกลาง',
      refPrefix: 'ค',
      refNo: '485',
      transactionDate: '13/11/2569',
      ordererId1: '00001',
      payerId: '00041',
      reportRefNo: '16656',
      totalAmount: 14700
    })
    expect(mockState.payments[0].payees).toHaveLength(1)
    expect(mockState.payments[0].payees[0]).toMatchObject({
      payeeName: 'นางสาวจันทร์พิมพ์ รมยเวศม์',
      receiptName: 'นางสาวจันทร์พิมพ์ รมยเวศม์',
      paymentMethod: 'โอนเงินเข้าบัญชี',
      bankAccount: 'nktb',
      bankCode: '5',
      paymentDate: '13/11/2569'
    })

    expect(mockState.payments[2].refNo).toBe('487')
    expect(mockState.payments[2].payees[0].payeeName).toBe('นายตัวอย่าง ใจดี')
  }, 30_000)

  it('halts the queue immediately when expectedRefNo mismatches and policy is stop-queue', async () => {
    const rows: PaymentRow[] = [
      {
        rowNumber: 2,
        transactionDate: '13/11/2569',
        reportRefNo: '16656',
        expectedRefNo: '999', // Mock CIMS generates 485 -> mismatch!
        payeeName: 'นางสาวจันทร์พิมพ์ รมยเวศม์',
        selected: true
      },
      {
        rowNumber: 3,
        transactionDate: '13/11/2569',
        reportRefNo: '16657',
        expectedRefNo: '486',
        payeeName: 'นายตัวอย่าง ใจดี',
        selected: true
      }
    ]

    const runner = new AutomationRunner()
    const results = await runner.start(rows, {
      page: browserService.getActivePage()!,
      settings: { ...testSettings, refMismatchPolicy: 'stop-queue' },
      selectors
    })

    expect(results[0].state).toBe('failed')
    expect(results[0].currentStep).toBe(2)
    expect(results[0].actualRefNo).toBe('485')
    expect(results[0].errorMessage).toContain('999')
    expect(results[0].errorMessage).toContain('485')

    expect(results[1].state).toBe('skipped')

    // Ensure nothing was saved to Mock CIMS
    expect(browserService.getMockServer()!.getState().payments).toHaveLength(0)
  }, 20_000)

  it('handles empty report (99999) and server error (88888) cleanly without saving', async () => {
    const rows: PaymentRow[] = [
      {
        rowNumber: 2,
        transactionDate: '13/11/2569',
        reportRefNo: '99999',
        expectedRefNo: '485',
        payeeName: 'นางสาวไม่พบข้อมูล',
        selected: true
      },
      {
        rowNumber: 3,
        transactionDate: '13/11/2569',
        reportRefNo: '88888',
        expectedRefNo: '485',
        payeeName: 'นางสาวเซิร์ฟเวอร์พัง',
        selected: true
      }
    ]

    const runner = new AutomationRunner()
    const results = await runner.start(rows, {
      page: browserService.getActivePage()!,
      settings: testSettings,
      selectors
    })

    expect(results[0].state).toBe('failed')
    expect(results[0].currentStep).toBe(6)
    expect(results[0].errorMessage).toContain('99999')

    expect(results[1].state).toBe('failed')
    expect(results[1].currentStep).toBe(6)
    expect(results[1].errorMessage).toContain('88888')

    expect(browserService.getMockServer()!.getState().payments).toHaveLength(0)
  }, 20_000)
})
