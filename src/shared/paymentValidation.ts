import type { PaymentRow, RowValidationResult } from './types'

/**
 * Validates that a date string is in `DD/MM/YYYY` (Buddhist Era) format
 * and represents a real calendar date.
 */
export function isValidThaiBEDate(value: string): boolean {
  const match = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (!match) return false

  const day = Number(match[1])
  const month = Number(match[2])
  const beYear = Number(match[3])
  if (beYear < 2400 || beYear > 2700) return false
  if (month < 1 || month > 12 || day < 1 || day > 31) return false

  const ceYear = beYear - 543
  const testDate = new Date(Date.UTC(ceYear, month - 1, day))
  return (
    testDate.getUTCFullYear() === ceYear &&
    testDate.getUTCMonth() === month - 1 &&
    testDate.getUTCDate() === day
  )
}

/**
 * Validates payment rows for required fields, date format, and duplicate reference numbers.
 */
export function validateRows(rows: PaymentRow[]): RowValidationResult[] {
  const reportRefCounts = new Map<string, number>()
  const expectedRefCounts = new Map<string, number>()

  for (const row of rows) {
    if (row.reportRefNo) {
      reportRefCounts.set(row.reportRefNo, (reportRefCounts.get(row.reportRefNo) ?? 0) + 1)
    }
    if (row.expectedRefNo) {
      expectedRefCounts.set(row.expectedRefNo, (expectedRefCounts.get(row.expectedRefNo) ?? 0) + 1)
    }
  }

  return rows.map((row) => {
    const errors: string[] = []
    const warnings: string[] = []

    if (!row.transactionDate) {
      errors.push('ยังไม่ได้ระบุวันที่ทำรายการ')
    } else if (!isValidThaiBEDate(row.transactionDate)) {
      errors.push(`วันที่ทำรายการไม่ถูกต้อง ("${row.transactionDate}" ต้องเป็น DD/MM/YYYY พ.ศ.)`)
    }

    if (!row.reportRefNo) {
      errors.push('ยังไม่ได้ระบุเลขที่อ้างอิงใบรายงาน')
    }

    if (!row.payeeName) {
      errors.push('ยังไม่ได้ระบุชื่อ-สกุลผู้รับเงิน')
    }

    if (!row.expectedRefNo) {
      warnings.push('ไม่ได้ระบุเลขที่อ้างอิง (จะข้ามการตรวจสอบเทียบเลขรันอัตโนมัติ)')
    } else if ((expectedRefCounts.get(row.expectedRefNo) ?? 0) > 1) {
      warnings.push(`เลขที่อ้างอิง "${row.expectedRefNo}" ซ้ำกันภายในไฟล์`)
    }

    if (row.reportRefNo && (reportRefCounts.get(row.reportRefNo) ?? 0) > 1) {
      warnings.push(`เลขที่อ้างอิงใบรายงาน "${row.reportRefNo}" ซ้ำกันภายในไฟล์`)
    }

    return {
      rowNumber: row.rowNumber,
      isValid: errors.length === 0,
      errors,
      warnings
    }
  })
}
