import ExcelJS from 'exceljs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  exportResults,
  generateTemplate,
  inspectWorkbook,
  isValidThaiBEDate,
  parseWorkbook,
  validateRows
} from '../src/main/services/excelService'
import type { PaymentRow, RowRunStatus } from '../src/shared/types'

let tempDir: string

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'coj-excel-test-'))
})

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true })
})

describe('excelService', () => {
  it('inspects and parses the bundled templates/payment-list-template.xlsx cleanly', async () => {
    const templatePath = join(process.cwd(), 'templates', 'payment-list-template.xlsx')

    const info = await inspectWorkbook(templatePath)
    expect(info.selectedSheet).toBe('payment_list')
    expect(info.sheetNames).toContain('payment_list')
    expect(info.detectedMapping).toEqual({
      transactionDate: 1,
      reportRefNo: 2,
      expectedRefNo: 3,
      payeeName: 4
    })

    const parsed = await parseWorkbook(templatePath)
    expect(parsed.rows).toHaveLength(3)
    expect(parsed.summary).toEqual({
      totalRows: 3,
      validRows: 3,
      errorRows: 0,
      warningRows: 0
    })
    expect(parsed.rows[0]).toMatchObject({
      rowNumber: 2,
      transactionDate: '13/11/2569',
      reportRefNo: '16656',
      expectedRefNo: '485',
      payeeName: 'นางสาวจันทร์พิมพ์ รมยเวศม์',
      selected: true
    })
  })

  it('supports custom column mapping, overrideDate, Excel Date objects, and RichText', async () => {
    const filePath = join(tempDir, 'custom.xlsx')
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('รายการ')
    ws.addRow(['ColPayee', 'ColReport', 'ColRef', 'ColDate'])
    ws.addRow([
      { richText: [{ text: 'นางสาว' }, { text: 'ทดสอบ ใจดี' }] },
      17001,
      490,
      new Date(Date.UTC(2026, 10, 15)) // 15/11/2026 CE -> 15/11/2569 BE
    ])
    ws.addRow(['', '', '', '']) // empty row should be skipped
    ws.addRow(['นายสอง ทดสอบ', '17002', '491', ''])
    await wb.xlsx.writeFile(filePath)

    const parsedAutoDate = await parseWorkbook(filePath, {
      sheetName: 'รายการ',
      columnMapping: {
        payeeName: 1,
        reportRefNo: 2,
        expectedRefNo: 3,
        transactionDate: 4
      }
    })
    expect(parsedAutoDate.rows).toHaveLength(2)
    expect(parsedAutoDate.rows[0].payeeName).toBe('นางสาวทดสอบ ใจดี')
    expect(parsedAutoDate.rows[0].transactionDate).toBe('15/11/2569')
    expect(parsedAutoDate.rows[0].reportRefNo).toBe('17001')
    expect(parsedAutoDate.rows[0].expectedRefNo).toBe('490')
    expect(parsedAutoDate.validations[1].isValid).toBe(false)

    // With overrideDate, row 2 becomes valid as well
    const parsedOverride = await parseWorkbook(filePath, {
      sheetName: 'รายการ',
      columnMapping: {
        payeeName: 1,
        reportRefNo: 2,
        expectedRefNo: 3,
        transactionDate: 4
      },
      overrideDate: '20/11/2569'
    })
    expect(parsedOverride.rows[0].transactionDate).toBe('20/11/2569')
    expect(parsedOverride.rows[1].transactionDate).toBe('20/11/2569')
    expect(parsedOverride.summary.validRows).toBe(2)
    expect(parsedOverride.summary.errorRows).toBe(0)
  })

  it('validates Thai BE dates and detects missing fields and duplicate warnings', () => {
    expect(isValidThaiBEDate('13/11/2569')).toBe(true)
    expect(isValidThaiBEDate('29/02/2567')).toBe(true) // 2024 CE leap year
    expect(isValidThaiBEDate('29/02/2569')).toBe(false) // 2026 CE non-leap year
    expect(isValidThaiBEDate('13/11/2026')).toBe(false) // CE instead of BE
    expect(isValidThaiBEDate('2569-11-13')).toBe(false)

    const rows: PaymentRow[] = [
      {
        rowNumber: 2,
        transactionDate: '13/11/2569',
        reportRefNo: '16656',
        expectedRefNo: '485',
        payeeName: 'นางสาวเอ',
        selected: true
      },
      {
        rowNumber: 3,
        transactionDate: '31/02/2569',
        reportRefNo: '',
        expectedRefNo: '',
        payeeName: '',
        selected: true
      },
      {
        rowNumber: 4,
        transactionDate: '13/11/2569',
        reportRefNo: '16656',
        expectedRefNo: '485',
        payeeName: 'นางสาวบี',
        selected: true
      }
    ]

    const validations = validateRows(rows)
    expect(validations[0].isValid).toBe(true)
    expect(validations[0].warnings.length).toBeGreaterThanOrEqual(2) // duplicate reportRefNo & expectedRefNo

    expect(validations[1].isValid).toBe(false)
    expect(validations[1].errors).toHaveLength(3)
    expect(validations[1].warnings).toHaveLength(1) // missing expectedRefNo warning

    expect(validations[2].isValid).toBe(true)
    expect(validations[2].warnings.length).toBeGreaterThanOrEqual(2)
  })

  it('generates a valid template .xlsx and exports run results cleanly', async () => {
    const generatedPath = join(tempDir, 'generated-template.xlsx')
    await generateTemplate(generatedPath)

    const parsed = await parseWorkbook(generatedPath)
    expect(parsed.sheetName).toBe('payment_list')
    expect(parsed.rows).toHaveLength(3)
    expect(parsed.summary.validRows).toBe(3)

    const results: RowRunStatus[] = [
      { rowNumber: 2, state: 'success', currentStep: 13, actualRefNo: '485', durationMs: 4250 },
      {
        rowNumber: 3,
        state: 'failed',
        currentStep: 2,
        actualRefNo: '487',
        errorMessage: 'เลขที่อ้างอิงไม่ตรงกัน (คาดหวัง 486 ได้ 487)',
        durationMs: 1200
      },
      { rowNumber: 4, state: 'skipped', currentStep: 0 }
    ]

    const exportPath = join(tempDir, 'results.xlsx')
    await exportResults(parsed.rows, results, exportPath)

    const exportedWb = new ExcelJS.Workbook()
    await exportedWb.xlsx.readFile(exportPath)
    const sheet = exportedWb.getWorksheet('payment_results')
    expect(sheet).toBeDefined()
    expect(sheet!.getRow(2).getCell(5).value).toBe('485')
    expect(sheet!.getRow(2).getCell(7).value).toBe('สำเร็จ')
    expect(sheet!.getRow(3).getCell(7).value).toBe('ล้มเหลว')
    expect(sheet!.getRow(3).getCell(9).value).toContain('คาดหวัง 486')
    expect(sheet!.getRow(4).getCell(7).value).toBe('ข้าม')
  })
})
