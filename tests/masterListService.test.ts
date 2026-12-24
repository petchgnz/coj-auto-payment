import ExcelJS from 'exceljs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MasterListService } from '../src/main/services/masterListService'

describe('MasterListService', () => {
  let tempDir: string
  let service: MasterListService

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'coj-masterlist-'))
    service = new MasterListService(tempDir)
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('adds names from pasted text, trims whitespace, skips headers, and deduplicates', async () => {
    const res = await service.addFromText(
      'ชื่อ-สกุลผู้รับเงิน\n  นางสาวจันทร์พิมพ์   รมยเวศม์ \nนายตัวอย่าง ใจดี\nนางสาวจันทร์พิมพ์ รมยเวศม์\n\n'
    )

    expect(res.addedCount).toBe(2)
    expect(res.totalCount).toBe(2)
    expect(res.entries.map((e) => e.fullName)).toEqual([
      'นางสาวจันทร์พิมพ์ รมยเวศม์',
      'นายตัวอย่าง ใจดี'
    ])

    const persisted = await service.getAll()
    expect(persisted).toHaveLength(2)
  })

  it('imports names from a .csv file and skips duplicates already in store', async () => {
    await service.addFromText('นายตัวอย่าง ใจดี')

    const csvPath = join(tempDir, 'payees.csv')
    await writeFile(
      csvPath,
      '\uFEFFลำดับ,ชื่อ-สกุลผู้รับเงิน\n1,นายตัวอย่าง ใจดี\n2,"นางสมศรี มีสุข"\n',
      'utf-8'
    )

    const res = await service.importFromFile(csvPath)
    expect(res.addedCount).toBe(1)
    expect(res.totalCount).toBe(2)
    expect(res.entries.map((e) => e.fullName)).toEqual(['นายตัวอย่าง ใจดี', 'นางสมศรี มีสุข'])
  })

  it('imports names from a .xlsx file', async () => {
    const xlsxPath = join(tempDir, 'payees.xlsx')
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Sheet1')
    ws.addRow(['รหัส', 'ชื่อผู้รับเงิน'])
    ws.addRow(['001', 'นายสมชาย สายลม'])
    ws.addRow(['002', 'นางสาวสมหญิง ใจงาม'])
    await wb.xlsx.writeFile(xlsxPath)

    const res = await service.importFromFile(xlsxPath)
    expect(res.addedCount).toBe(2)
    expect(res.entries.map((e) => e.fullName)).toEqual(['นายสมชาย สายลม', 'นางสาวสมหญิง ใจงาม'])
  })
})
