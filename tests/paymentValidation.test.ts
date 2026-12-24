import { describe, expect, it } from 'vitest'
import { isValidThaiBEDate, validateRows } from '../src/shared/paymentValidation'
import type { PaymentRow } from '../src/shared/types'

describe('paymentValidation', () => {
  it('validates Buddhist Era DD/MM/YYYY dates correctly', () => {
    expect(isValidThaiBEDate('13/11/2569')).toBe(true)
    expect(isValidThaiBEDate('29/02/2567')).toBe(true) // 2024 leap year
    expect(isValidThaiBEDate('29/02/2568')).toBe(false) // 2025 non-leap year
    expect(isValidThaiBEDate('13/11/2026')).toBe(false) // CE year rejected
    expect(isValidThaiBEDate('2569-11-13')).toBe(false)
  })

  it('flags missing fields and duplicate reference numbers', () => {
    const rows: PaymentRow[] = [
      {
        rowNumber: 1,
        transactionDate: '13/11/2569',
        reportRefNo: '16656',
        expectedRefNo: '500',
        payeeName: 'นาย ก',
        selected: true
      },
      {
        rowNumber: 2,
        transactionDate: '13/11/2569',
        reportRefNo: '16656',
        expectedRefNo: '500',
        payeeName: '',
        selected: true
      }
    ]

    const results = validateRows(rows)
    expect(results[0]?.isValid).toBe(true)
    expect(results[0]?.warnings.length).toBeGreaterThanOrEqual(2)
    expect(results[1]?.isValid).toBe(false)
    expect(results[1]?.errors).toContain('ยังไม่ได้ระบุชื่อ-สกุลผู้รับเงิน')
  })
})
