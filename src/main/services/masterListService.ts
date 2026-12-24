import ExcelJS from 'exceljs'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import type { MasterListImportResult, MasterPayeeEntry } from '../../shared/types'

const HEADER_NAME_PATTERNS = [
  /^ชื่อ-?สกุลผู้รับเงิน$/i,
  /^ชื่อ-?สกุล$/i,
  /^ชื่อผู้รับเงิน$/i,
  /^ผู้รับเงิน$/i,
  /^ชื่อ$/i,
  /^payee/i,
  /^full\s*name$/i,
  /^name$/i
]

/**
 * Persists and manages the payee Master List stored under `userDataDir/master-payees.json`.
 */
export class MasterListService {
  private readonly filePath: string

  constructor(userDataDir: string) {
    this.filePath = join(userDataDir, 'master-payees.json')
  }

  async getAll(): Promise<MasterPayeeEntry[]> {
    if (!existsSync(this.filePath)) return []
    const raw = await readFile(this.filePath, 'utf-8')
    try {
      const parsed = JSON.parse(raw) as unknown
      if (!Array.isArray(parsed)) return []
      return normalizeEntries(
        parsed.filter(
          (item): item is MasterPayeeEntry =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as MasterPayeeEntry).fullName === 'string'
        )
      )
    } catch (error) {
      throw new Error(`ไฟล์ Master List เสียหาย: ${this.filePath} (${(error as Error).message})`)
    }
  }

  async saveAll(entries: MasterPayeeEntry[]): Promise<MasterPayeeEntry[]> {
    const normalized = normalizeEntries(entries)
    await mkdir(dirname(this.filePath), { recursive: true })
    await writeFile(this.filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf-8')
    return normalized
  }

  async addFromText(rawText: string): Promise<MasterListImportResult> {
    const names = rawText
      .split(/\r?\n/)
      .map((line) => cleanPayeeName(line))
      .filter((line) => line.length > 0 && !isHeaderLabel(line))

    return this.mergeNames(names)
  }

  async importFromFile(filePath: string): Promise<MasterListImportResult> {
    const ext = extname(filePath).toLowerCase()
    let names: string[]
    if (ext === '.csv' || ext === '.txt') {
      names = await readNamesFromCsv(filePath)
    } else if (ext === '.xlsx') {
      names = await readNamesFromXlsx(filePath)
    } else {
      throw new Error(`ไม่รองรับนามสกุลไฟล์ "${ext}" (รองรับเฉพาะ .xlsx, .csv, .txt)`)
    }

    const result = await this.mergeNames(names)
    return {
      ...result,
      filePath
    }
  }

  private async mergeNames(names: string[]): Promise<MasterListImportResult> {
    const existing = await this.getAll()
    const seen = new Set(existing.map((e) => normalizeKey(e.fullName)))
    const now = new Date().toISOString()
    let addedCount = 0

    const next = [...existing]
    for (const rawName of names) {
      const cleaned = cleanPayeeName(rawName)
      if (!cleaned || isHeaderLabel(cleaned)) continue
      const key = normalizeKey(cleaned)
      if (seen.has(key)) continue
      seen.add(key)
      next.push({
        id: randomUUID(),
        fullName: cleaned,
        updatedAt: now
      })
      addedCount++
    }

    const saved = await this.saveAll(next)
    return {
      canceled: false,
      addedCount,
      totalCount: saved.length,
      entries: saved
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function cleanPayeeName(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function normalizeKey(value: string): string {
  return cleanPayeeName(value).toLowerCase()
}

function isHeaderLabel(value: string): boolean {
  const cleaned = cleanPayeeName(value)
  return HEADER_NAME_PATTERNS.some((pattern) => pattern.test(cleaned))
}

function normalizeEntries(entries: MasterPayeeEntry[]): MasterPayeeEntry[] {
  const seen = new Set<string>()
  const now = new Date().toISOString()
  const result: MasterPayeeEntry[] = []

  for (const entry of entries) {
    const cleaned = cleanPayeeName(entry.fullName ?? '')
    if (!cleaned) continue
    const key = normalizeKey(cleaned)
    if (seen.has(key)) continue
    seen.add(key)
    result.push({
      id: entry.id?.trim() || randomUUID(),
      fullName: cleaned,
      updatedAt: entry.updatedAt?.trim() || now
    })
  }

  return result
}

async function readNamesFromCsv(filePath: string): Promise<string[]> {
  const raw = await readFile(filePath, 'utf-8')
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/)
  const names: string[] = []
  let targetCol = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim()
    if (!line) continue
    const cols = parseCsvLine(line)
    if (i === 0) {
      const headerIdx = cols.findIndex((c) => isHeaderLabel(c))
      if (headerIdx >= 0) {
        targetCol = headerIdx
        continue
      }
    }
    const candidate = cleanPayeeName(cols[targetCol] ?? cols[0] ?? '')
    if (candidate && !isHeaderLabel(candidate)) {
      names.push(candidate)
    }
  }
  return names
}

function parseCsvLine(line: string): string[] {
  const result: string[] = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  result.push(current.trim())
  return result
}

async function readNamesFromXlsx(filePath: string): Promise<string[]> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(filePath)

  const sheet = workbook.worksheets[0]
  if (!sheet) throw new Error('ไฟล์ .xlsx ไม่มีแผ่นงาน (worksheet)')

  // Find column matching a payee header in row 1; otherwise fall back to column 1.
  let targetCol = 1
  let startRow = 1
  const row1 = sheet.getRow(1)
  for (let col = 1; col <= Math.max(row1.cellCount, sheet.columnCount); col++) {
    const label = extractCellString(row1.getCell(col).value)
    if (label && isHeaderLabel(label)) {
      targetCol = col
      startRow = 2
      break
    }
  }

  const names: string[] = []
  for (let r = startRow; r <= sheet.rowCount; r++) {
    const text = extractCellString(sheet.getRow(r).getCell(targetCol).value)
    if (text && !isHeaderLabel(text)) {
      names.push(text)
    }
  }
  return names
}

function extractCellString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return cleanPayeeName(value)
  if (typeof value === 'number') return String(value)
  if (typeof value === 'object' && 'richText' in value && Array.isArray(value.richText)) {
    return cleanPayeeName(value.richText.map((p) => p.text ?? '').join(''))
  }
  if (typeof value === 'object' && 'result' in value) {
    return extractCellString(value.result as ExcelJS.CellValue)
  }
  if (typeof value === 'object' && 'text' in value && typeof value.text === 'string') {
    return cleanPayeeName(value.text)
  }
  return cleanPayeeName(String(value))
}
