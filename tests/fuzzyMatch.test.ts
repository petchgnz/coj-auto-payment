import { describe, expect, it } from 'vitest'
import { matchPayeeNames, normalizeThaiPayeeName, stripThaiPrefix } from '../src/shared/fuzzyMatch'
import type { MasterPayeeEntry } from '../src/shared/types'

const MASTER_LIST: MasterPayeeEntry[] = [
  { id: '1', fullName: 'นางสาวจันทร์พิมพ์ รมยเวศม์', updatedAt: '2026-01-01T00:00:00Z' },
  { id: '2', fullName: 'นายตัวอย่าง ใจดี', updatedAt: '2026-01-01T00:00:00Z' },
  { id: '3', fullName: 'นางสมศรี มีสุข', updatedAt: '2026-01-01T00:00:00Z' },
  { id: '4', fullName: 'นายสมชาย สายลม', updatedAt: '2026-01-01T00:00:00Z' }
]

describe('fuzzyMatch', () => {
  it('normalizes OCR noise and strips Thai prefixes', () => {
    const cleaned = normalizeThaiPayeeName('  นางสาว|จันทร์พิมพ์   รมยเวศม์_12 ')
    expect(cleaned).toBe('นางสาว จันทร์พิมพ์ รมยเวศม์')
    expect(stripThaiPrefix('นางสาวจันทร์พิมพ์ รมยเวศม์')).toBe('จันทร์พิมพ์ รมยเวศม์')
  })

  it('matches noisy Thai OCR output to the right Master List entry', () => {
    const matches = matchPayeeNames('น.ส. จันทรพิมพ์ รมยเวศม', MASTER_LIST, 3)
    expect(matches).toHaveLength(3)
    expect(matches[0]?.entry.id).toBe('1')
    expect(matches[0]?.score).toBeGreaterThanOrEqual(75)
  })

  it('ranks exact match at 100%', () => {
    const matches = matchPayeeNames('นายตัวอย่าง ใจดี', MASTER_LIST, 3)
    expect(matches[0]?.entry.id).toBe('2')
    expect(matches[0]?.score).toBe(100)
  })
})
