import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startMockCimsServer, type MockCimsServerInstance } from '../mock-cims/server'
import type { CimsSelectors } from '../src/shared/types'

let mock: MockCimsServerInstance

beforeAll(async () => {
  mock = await startMockCimsServer({ port: 0, loadingDelayMs: 5 })
})

afterAll(async () => {
  await mock.close()
})

beforeEach(() => {
  mock.reset(485)
})

describe('Mock CIMS Server (ffn0620 & ffn0421)', () => {
  it('renders ffn0620 and ffn0421 HTML containing all IDs from selectors.default.json', async () => {
    const selectorsRaw = await readFile(
      join(process.cwd(), 'config', 'selectors.default.json'),
      'utf-8'
    )
    const selectors = JSON.parse(selectorsRaw) as CimsSelectors

    const paymentHtml = await (await fetch(`${mock.baseUrl}/cims/ffn0620.php`)).text()
    const payeeHtml = await (
      await fetch(`${mock.baseUrl}/cims/ffn0421.php?payback_running=123826&rcv_amt=14700.00`)
    ).text()

    const extractId = (sel: string): string | null => {
      const m = sel.match(/^#([a-zA-Z0-9_-]+)$/)
      return m ? m[1] : null
    }

    for (const sel of Object.values(selectors.common)) {
      const id = extractId(sel)
      if (id) {
        expect(paymentHtml).toContain(`id="${id}"`)
        expect(payeeHtml).toContain(`id="${id}"`)
      }
    }

    for (const [key, sel] of Object.entries(selectors.paymentPage)) {
      if (key === 'urlPattern') continue
      const id = extractId(sel)
      if (id) expect(paymentHtml).toContain(`id="${id}"`)
    }

    for (const [key, sel] of Object.entries(selectors.payeePage)) {
      if (key === 'urlPattern') continue
      const id = extractId(sel)
      if (id) expect(payeeHtml).toContain(`id="${id}"`)
    }

    expect(paymentHtml).toContain('class="msgBox"')
    expect(payeeHtml).toContain('class="msgBox"')
    expect(paymentHtml).toContain('searchNoticeRunNoRPT')
    expect(paymentHtml).toContain('value="ผู้รับเงิน"')
    expect(payeeHtml).toContain('value="ปิด"')
    expect(payeeHtml).toContain('value="14700.00"')
  })

  it('auto-increments running reference number for prefix ค after saving payment', async () => {
    const first = await (await fetch(`${mock.baseUrl}/api/next-ref?prefix=${encodeURIComponent('ค')}`)).json()
    expect(first.nextRefNo).toBe(485)

    // Calling next-ref again before saving should NOT skip numbers
    const stillFirst = await (await fetch(`${mock.baseUrl}/api/next-ref?prefix=${encodeURIComponent('ค')}`)).json()
    expect(stillFirst.nextRefNo).toBe(485)

    const saveRes = await fetch(`${mock.baseUrl}/api/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        moneyType: 'เงินกลาง',
        refPrefix: 'ค',
        refNo: '485',
        transactionDate: '13/11/2569',
        reportRefNo: '16656',
        totalAmount: 14700,
        itemCount: 21
      })
    })
    expect(saveRes.status).toBe(201)
    const saved = await saveRes.json()
    expect(saved.payment.paybackRunning).toBe(123922)

    const second = await (await fetch(`${mock.baseUrl}/api/next-ref?prefix=${encodeURIComponent('ค')}`)).json()
    expect(second.nextRefNo).toBe(486)
  })

  it('saves payee record linked to paybackRunning and reflects it in state', async () => {
    const savePayment = await (
      await fetch(`${mock.baseUrl}/api/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          moneyType: 'เงินกลาง',
          refPrefix: 'ค',
          refNo: '485',
          transactionDate: '13/11/2569',
          reportRefNo: '16656',
          totalAmount: 14700,
          itemCount: 21
        })
      })
    ).json()

    const paybackId = savePayment.payment.paybackRunning

    const payeeRes = await fetch(`${mock.baseUrl}/api/payments/${paybackId}/payees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payeeName: 'นางสาวจันทร์พิมพ์ รมยเวศม์',
        receiptName: 'นางสาวจันทร์พิมพ์ รมยเวศม์',
        paymentMethod: 'โอนเงินเข้าบัญชี',
        bankAccount: 'nktb',
        bankCode: '5',
        paymentDate: '13/11/2569',
        amount: 14700
      })
    })
    expect(payeeRes.status).toBe(201)

    const state = mock.getState()
    expect(state.payments).toHaveLength(1)
    expect(state.payments[0].payees).toHaveLength(1)
    expect(state.payments[0].payees[0].payeeName).toBe('นางสาวจันทร์พิมพ์ รมยเวศม์')
    expect(state.payments[0].payees[0].bankAccount).toBe('nktb')
    expect(state.payments[0].payees[0].bankCode).toBe('5')
  })

  it('simulates empty report (99999), server error (88888), and state reset', async () => {
    const emptyRes = await (await fetch(`${mock.baseUrl}/api/reports/99999`)).json()
    expect(emptyRes.items).toEqual([])

    const errRes = await fetch(`${mock.baseUrl}/api/reports/88888`)
    expect(errRes.status).toBe(500)

    const resetRes = await fetch(`${mock.baseUrl}/api/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initialRefNo: 500 })
    })
    expect(resetRes.status).toBe(200)
    const nextRef = await (await fetch(`${mock.baseUrl}/api/next-ref?prefix=${encodeURIComponent('ค')}`)).json()
    expect(nextRef.nextRefNo).toBe(500)
  })
})
