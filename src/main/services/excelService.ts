import ExcelJS from 'exceljs'
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type {
  ColumnMapping,
  ExcelHeaderColumn,
  ExcelInspectResult,
  ExcelParseOptions,
  ExcelParseResult,
  PaymentColumnKey,
  PaymentRow,
  RowRunStatus,
  RowValidationResult
} from '../../shared/types'

const DEFAULT_SHEET_NAME = 'payment_list'

const TEMPLATE_HEADERS = [
  'วันที่ทำรายการ',
  'เลขที่อ้างอิงใบรายงาน',
  'เลขที่อ้างอิง',
  'ชื่อ-สกุลผู้รับเงิน'
] as const

const TEMPLATE_SAMPLE_ROWS: ReadonlyArray<[string, string, string, string]> = [
  ['13/11/2569', '16656', '485', 'นางสาวจันทร์พิมพ์ รมยเวศม์'],
  ['13/11/2569', '16657', '486', 'นางสาวจันทร์พิมพ์ รมยเวศม์'],
  ['13/11/2569', '16658', '487', 'นายตัวอย่าง ใจดี']
]

const TEMPLATE_GUIDE_ROWS: ReadonlyArray<[string, string]> = [
  ['หัวข้อ', 'รายละเอียด'],
  [
    'แผ่นงานข้อมูล',
    "กรอกข้อมูลรายการสั่งจ่ายในแผ่นงาน 'payment_list' เริ่มตั้งแต่แถวที่ 2 เป็นต้นไป (ห้ามลบแถวหัวตารางแถวที่ 1)"
  ],
  [
    'วันที่ทำรายการ (บังคับ*)',
    'รูปแบบ DD/MM/YYYY (ปี พ.ศ.) เช่น 13/11/2569 — ใช้ทั้งหน้าหลัก (ffn0620) และหน้าผู้รับเงิน (ffn0421) *สามารถเว้นว่างแล้วกำหนดวันที่ทั้งรอบในหน้าแอปได้'
  ],
  [
    'เลขที่อ้างอิงใบรายงาน (บังคับ)',
    "เลขที่อ้างอิงสำหรับใช้กด 'ค้นหา' ในส่วนดึงข้อมูลตามเงื่อนไขใบรายงาน เช่น 16656"
  ],
  [
    'เลขที่อ้างอิง (ใช้เทียบเลขรันระบบ)',
    "เลขที่อ้างอิงช่องด้านบนหลังคำนำหน้า 'ค' เช่น 485 — แอปจะอ่านค่านี้ไปตรวจสอบเทียบคู่กับเลขที่ระบบรันให้อัตโนมัติ (ป้องกันเลขรันคลาดเคลื่อน)"
  ],
  [
    'ชื่อ-สกุลผู้รับเงิน (บังคับ)',
    'ชื่อ-สกุลเต็มของเจ้าหน้าที่ผู้รับเงิน เช่น นางสาวจันทร์พิมพ์ รมยเวศม์ (1 คนสามารถมีได้หลายแถวตามจำนวนใบรายงาน)'
  ],
  [
    'ค่าคงที่ที่ระบบกรอกให้อัตโนมัติ',
    'ประเภทเงิน = เงินกลาง | คำนำหน้าเลขที่อ้างอิง = ค (รันเลขอัตโนมัติ) | ติ๊กถูกชื่อผู้รับเงิน | ประเภทการจ่ายเงิน = โอนเงินเข้าบัญชี | เลขบัญชี = nktb | ธนาคาร = 5'
  ]
]

// Order matters: more specific patterns (e.g. `เลขที่อ้างอิงใบรายงาน`) must be checked before `เลขที่อ้างอิง`.
const HEADER_MATCHERS: ReadonlyArray<{ key: PaymentColumnKey; patterns: RegExp[] }> = [
  {
    key: 'transactionDate',
    patterns: [/วันที่ทำรายการ/i, /วันที่/i, /trans.*date/i, /transaction.*date/i, /^date$/i]
  },
  {
    key: 'reportRefNo',
    patterns: [
      /เลขที่อ้างอิงใบรายงาน/i,
      /เลขอ้างอิงใบรายงาน/i,
      /ใบรายงาน/i,
      /report.*ref/i,
      /report.*no/i
    ]
  },
  {
    key: 'expectedRefNo',
    patterns: [/^เลขที่อ้างอิง$/i, /^เลขอ้างอิง$/i, /expected.*ref/i, /^ref.*no$/i]
  },
  {
    key: 'payeeName',
    patterns: [/ชื่อ-?สกุลผู้รับเงิน/i, /ชื่อผู้รับเงิน/i, /ผู้รับเงิน/i, /payee/i, /^name$/i]
  }
]

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function columnIndexToLetter(index: number): string {
  let col = index
  let letter = ''
  while (col > 0) {
    const rem = (col - 1) % 26
    letter = String.fromCharCode(65 + rem) + letter
    col = Math.floor((col - 1) / 26)
  }
  return letter
}

/**
 * Formats a JS Date into `DD/MM/YYYY` (Buddhist Era).
 * Uses UTC getters because ExcelJS stores Excel date serials as UTC midnight.
 */
function formatDateToThaiBE(date: Date): string {
  const dd = String(date.getUTCDate()).padStart(2, '0')
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0')
  const rawYear = date.getUTCFullYear()
  const beYear = rawYear < 2400 ? rawYear + 543 : rawYear
  return `${dd}/${mm}/${beYear}`
}

/** Extracts a trimmed string from any ExcelJS cell value (string, number, Date, richText, formula). */
function extractCellText(value: ExcelJS.CellValue, asDate = false): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return formatDateToThaiBE(value)
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number') return String(value).trim()
  if (typeof value === 'boolean') return value ? 'true' : 'false'

  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText
        .map((part) => part.text ?? '')
        .join('')
        .trim()
    }
    if ('result' in value) {
      return extractCellText(value.result as ExcelJS.CellValue, asDate)
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim()
    }
  }
  return String(value).trim()
}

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

function selectWorksheet(workbook: ExcelJS.Workbook, requestedSheet?: string): ExcelJS.Worksheet {
  if (requestedSheet) {
    const found = workbook.getWorksheet(requestedSheet)
    if (!found) throw new Error(`ไม่พบแผ่นงานชื่อ "${requestedSheet}" ในไฟล์ .xlsx`)
    return found
  }
  const preferred = workbook.getWorksheet(DEFAULT_SHEET_NAME)
  if (preferred) return preferred

  const first = workbook.worksheets[0]
  if (!first) throw new Error('ไฟล์ .xlsx ไม่มีแผ่นงาน (worksheet)')
  return first
}

function readHeaders(sheet: ExcelJS.Worksheet): ExcelHeaderColumn[] {
  const headerRow = sheet.getRow(1)
  const headers: ExcelHeaderColumn[] = []
  const colCount = Math.max(headerRow.cellCount, sheet.columnCount)

  for (let col = 1; col <= colCount; col++) {
    const label = extractCellText(headerRow.getCell(col).value)
    if (label) {
      headers.push({
        index: col,
        letter: columnIndexToLetter(col),
        label
      })
    }
  }
  return headers
}

export function detectColumnMapping(headers: ExcelHeaderColumn[]): ColumnMapping {
  const mapping: ColumnMapping = {}
  const usedIndices = new Set<number>()

  for (const matcher of HEADER_MATCHERS) {
    for (const pattern of matcher.patterns) {
      const hit = headers.find((h) => !usedIndices.has(h.index) && pattern.test(h.label))
      if (hit) {
        mapping[matcher.key] = hit.index
        usedIndices.add(hit.index)
        break
      }
    }
  }

  return mapping
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function inspectWorkbook(
  filePath: string,
  sheetName?: string
): Promise<ExcelInspectResult> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(filePath)

  const sheetNames = workbook.worksheets.map((ws) => ws.name)
  const sheet = selectWorksheet(workbook, sheetName)
  const headers = readHeaders(sheet)
  const detectedMapping = detectColumnMapping(headers)

  return {
    filePath,
    sheetNames,
    selectedSheet: sheet.name,
    headers,
    detectedMapping
  }
}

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

export async function parseWorkbook(
  filePath: string,
  options: ExcelParseOptions = {}
): Promise<ExcelParseResult> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(filePath)

  const sheet = selectWorksheet(workbook, options.sheetName)
  const headers = readHeaders(sheet)
  const detected = detectColumnMapping(headers)
  const columnMapping: ColumnMapping = {
    ...detected,
    ...options.columnMapping
  }

  const overrideDate = options.overrideDate?.trim() || ''
  const rows: PaymentRow[] = []

  for (let rowNum = 2; rowNum <= sheet.rowCount; rowNum++) {
    const row = sheet.getRow(rowNum)
    const rawDate = columnMapping.transactionDate
      ? extractCellText(row.getCell(columnMapping.transactionDate).value, true)
      : ''
    const reportRefNo = columnMapping.reportRefNo
      ? extractCellText(row.getCell(columnMapping.reportRefNo).value)
      : ''
    const expectedRefNo = columnMapping.expectedRefNo
      ? extractCellText(row.getCell(columnMapping.expectedRefNo).value)
      : ''
    const payeeName = columnMapping.payeeName
      ? extractCellText(row.getCell(columnMapping.payeeName).value)
      : ''

    // Skip completely empty rows
    if (!rawDate && !reportRefNo && !expectedRefNo && !payeeName) {
      continue
    }

    rows.push({
      rowNumber: rowNum,
      transactionDate: overrideDate || rawDate,
      reportRefNo,
      expectedRefNo,
      payeeName,
      selected: true
    })
  }

  const validations = validateRows(rows)
  const validRows = validations.filter((v) => v.isValid).length
  const errorRows = validations.length - validRows
  const warningRows = validations.filter((v) => v.warnings.length > 0).length

  return {
    filePath,
    sheetName: sheet.name,
    headers,
    columnMapping,
    rows,
    validations,
    summary: {
      totalRows: rows.length,
      validRows,
      errorRows,
      warningRows
    }
  }
}

function styleHeaderRow(row: ExcelJS.Row): void {
  row.height = 24
  row.eachCell((cell) => {
    cell.font = { name: 'Tahoma', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } }
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFD0D7DE' } },
      bottom: { style: 'thin', color: { argb: 'FFD0D7DE' } },
      left: { style: 'thin', color: { argb: 'FFD0D7DE' } },
      right: { style: 'thin', color: { argb: 'FFD0D7DE' } }
    }
  })
}

function styleDataRow(row: ExcelJS.Row): void {
  row.height = 20
  row.eachCell((cell) => {
    cell.font = { name: 'Tahoma', size: 11 }
    cell.numFmt = '@'
    cell.alignment = { vertical: 'middle', wrapText: true }
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFD0D7DE' } },
      bottom: { style: 'thin', color: { argb: 'FFD0D7DE' } },
      left: { style: 'thin', color: { argb: 'FFD0D7DE' } },
      right: { style: 'thin', color: { argb: 'FFD0D7DE' } }
    }
  })
}

export async function generateTemplate(savePath: string): Promise<void> {
  const workbook = new ExcelJS.Workbook()

  const dataSheet = workbook.addWorksheet(DEFAULT_SHEET_NAME, {
    views: [{ state: 'frozen', ySplit: 1 }]
  })
  dataSheet.columns = [
    { header: TEMPLATE_HEADERS[0], width: 20 },
    { header: TEMPLATE_HEADERS[1], width: 26 },
    { header: TEMPLATE_HEADERS[2], width: 18 },
    { header: TEMPLATE_HEADERS[3], width: 34 }
  ]
  styleHeaderRow(dataSheet.getRow(1))

  for (const sample of TEMPLATE_SAMPLE_ROWS) {
    const added = dataSheet.addRow([...sample])
    styleDataRow(added)
  }

  const guideSheet = workbook.addWorksheet('คำแนะนำ', {
    views: [{ state: 'frozen', ySplit: 1 }]
  })
  guideSheet.columns = [
    { header: TEMPLATE_GUIDE_ROWS[0][0], width: 30 },
    { header: TEMPLATE_GUIDE_ROWS[0][1], width: 95 }
  ]
  styleHeaderRow(guideSheet.getRow(1))

  for (const guideRow of TEMPLATE_GUIDE_ROWS.slice(1)) {
    const added = guideSheet.addRow([...guideRow])
    styleDataRow(added)
  }

  await mkdir(dirname(savePath), { recursive: true })
  await workbook.xlsx.writeFile(savePath)
}

const RUN_STATE_LABEL: Readonly<Record<RowRunStatus['state'], string>> = {
  pending: 'รอดำเนินการ',
  running: 'กำลังดำเนินการ',
  success: 'สำเร็จ',
  failed: 'ล้มเหลว',
  skipped: 'ข้าม'
}

export async function exportResults(
  rows: PaymentRow[],
  results: RowRunStatus[],
  savePath: string
): Promise<void> {
  const resultByRow = new Map<number, RowRunStatus>(results.map((r) => [r.rowNumber, r]))

  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('payment_results', {
    views: [{ state: 'frozen', ySplit: 1 }]
  })

  sheet.columns = [
    { header: 'แถวที่', width: 10 },
    { header: 'วันที่ทำรายการ', width: 18 },
    { header: 'เลขที่อ้างอิงใบรายงาน', width: 24 },
    { header: 'เลขที่อ้างอิง (คาดหวัง)', width: 20 },
    { header: 'เลขที่อ้างอิง (ระบบรันได้)', width: 22 },
    { header: 'ชื่อ-สกุลผู้รับเงิน', width: 32 },
    { header: 'สถานะ', width: 16 },
    { header: 'เวลาที่ใช้ (วินาที)', width: 18 },
    { header: 'ข้อความผิดพลาด', width: 42 }
  ]
  styleHeaderRow(sheet.getRow(1))

  let successCount = 0
  let failedCount = 0
  let skippedCount = 0

  for (const row of rows) {
    const status = resultByRow.get(row.rowNumber)
    const state: RowRunStatus['state'] = status?.state ?? (row.selected ? 'pending' : 'skipped')
    if (state === 'success') successCount++
    else if (state === 'failed') failedCount++
    else if (state === 'skipped') skippedCount++

    const durationSec =
      typeof status?.durationMs === 'number' ? (status.durationMs / 1000).toFixed(2) : ''

    const added = sheet.addRow([
      String(row.rowNumber),
      row.transactionDate,
      row.reportRefNo,
      row.expectedRefNo,
      status?.actualRefNo ?? '',
      row.payeeName,
      RUN_STATE_LABEL[state],
      durationSec,
      status?.errorMessage ?? ''
    ])
    styleDataRow(added)
  }

  // Summary block
  sheet.addRow([])
  const summaryRow = sheet.addRow([
    'สรุปผล',
    `ทั้งหมด ${rows.length} รายการ`,
    `สำเร็จ ${successCount}`,
    `ล้มเหลว ${failedCount}`,
    `ข้าม ${skippedCount}`
  ])
  summaryRow.eachCell((cell) => {
    cell.font = { name: 'Tahoma', size: 11, bold: true }
  })

  await mkdir(dirname(savePath), { recursive: true })
  await workbook.xlsx.writeFile(savePath)
}
