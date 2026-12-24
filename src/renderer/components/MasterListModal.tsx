import { useMemo, useState } from 'react'
import type { MasterPayeeEntry } from '../../shared/types'

interface MasterListModalProps {
  entries: MasterPayeeEntry[]
  onClose: () => void
  onChange: (entries: MasterPayeeEntry[]) => void
}

export function MasterListModal({
  entries,
  onClose,
  onChange
}: MasterListModalProps): React.JSX.Element {
  const [search, setSearch] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingValue, setEditingValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ type: 'info' | 'error'; text: string } | null>(null)

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return entries
    return entries.filter((e) => e.fullName.toLowerCase().includes(q))
  }, [entries, search])

  const handleImportFile = async (): Promise<void> => {
    setBusy(true)
    setMessage(null)
    try {
      const res = await window.api.masterList.importFile()
      if (!res.canceled) {
        onChange(res.entries)
        setMessage({
          type: 'info',
          text: `นำเข้าสำเร็จ เพิ่มใหม่ ${res.addedCount} รายชื่อ (รวมทั้งหมด ${res.totalCount} รายชื่อ)`
        })
      }
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const handleAddPaste = async (): Promise<void> => {
    if (!pasteText.trim()) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await window.api.masterList.addFromText(pasteText)
      onChange(res.entries)
      setPasteText('')
      setMessage({
        type: 'info',
        text: `เพิ่มรายชื่อใหม่ ${res.addedCount} รายชื่อ (รวมทั้งหมด ${res.totalCount} รายชื่อ)`
      })
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (id: string): Promise<void> => {
    setBusy(true)
    setMessage(null)
    try {
      const next = entries.filter((e) => e.id !== id)
      const saved = await window.api.masterList.save(next)
      onChange(saved)
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const handleSaveEdit = async (id: string): Promise<void> => {
    const trimmed = editingValue.replace(/\s+/g, ' ').trim()
    if (!trimmed) return
    setBusy(true)
    setMessage(null)
    try {
      const now = new Date().toISOString()
      const next = entries.map((e) =>
        e.id === id ? { ...e, fullName: trimmed, updatedAt: now } : e
      )
      const saved = await window.api.masterList.save(next)
      onChange(saved)
      setEditingId(null)
      setEditingValue('')
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const handleClearAll = async (): Promise<void> => {
    if (entries.length === 0) return
    setBusy(true)
    setMessage(null)
    try {
      const saved = await window.api.masterList.save([])
      onChange(saved)
      setMessage({ type: 'info', text: 'ล้างฐานรายชื่อทั้งหมดแล้ว' })
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-lg bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <div>
            <h2 className="text-sm font-bold text-slate-800">
              ฐานรายชื่อผู้รับเงิน (Master List)
            </h2>
            <p className="text-xs text-slate-500">
              ใช้จับคู่ชื่อจากการสแกนกล้อง (ปัจจุบันมี {entries.length} รายชื่อ)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-sm text-slate-500 hover:bg-slate-100"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-auto p-5 text-xs">
          {message && (
            <div
              className={`rounded border px-3 py-2 ${
                message.type === 'error'
                  ? 'border-red-300 bg-red-50 text-red-700'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-800'
              }`}
            >
              {message.text}
            </div>
          )}

          <div className="grid gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 md:grid-cols-2">
            <div className="space-y-2">
              <div className="font-semibold text-slate-700">นำเข้าจากไฟล์ (.xlsx / .csv)</div>
              <p className="text-slate-500">
                ระบบจะอ่านคอลัมน์ชื่อ-สกุลให้อัตโนมัติ และตัดรายชื่อซ้ำออก
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleImportFile()}
                className="rounded bg-[#1e3a5f] px-3 py-1.5 font-medium text-white hover:bg-[#162d4a] disabled:opacity-50"
              >
                เลือกไฟล์ .xlsx / .csv
              </button>
            </div>

            <div className="space-y-2">
              <div className="font-semibold text-slate-700">วางหรือพิมพ์รายชื่อเพิ่ม (บรรทัดละ 1 ชื่อ)</div>
              <textarea
                rows={3}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={'นางสาวจันทร์พิมพ์ รมยเวศม์\nนายตัวอย่าง ใจดี'}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={busy || !pasteText.trim()}
                onClick={() => void handleAddPaste()}
                className="rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                เพิ่มรายชื่อที่วาง
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาชื่อ-สกุล..."
              className="w-64 rounded border border-slate-300 px-2.5 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={busy || entries.length === 0}
              onClick={() => void handleClearAll()}
              className="rounded border border-red-300 px-2.5 py-1 text-red-700 hover:bg-red-50 disabled:opacity-40"
            >
              ล้างทั้งหมด
            </button>
          </div>

          <div className="max-h-72 overflow-auto rounded border border-slate-200">
            {filteredEntries.length === 0 ? (
              <div className="p-6 text-center text-slate-400">
                {entries.length === 0
                  ? 'ยังไม่มีรายชื่อในฐานข้อมูล กรุณานำเข้าจากไฟล์หรือวางรายชื่อด้านบน'
                  : 'ไม่พบรายชื่อที่ตรงกับคำค้นหา'}
              </div>
            ) : (
              <table className="w-full border-collapse text-left">
                <thead className="sticky top-0 bg-slate-100 text-slate-700">
                  <tr>
                    <th className="w-12 border-b border-slate-200 px-3 py-2">#</th>
                    <th className="border-b border-slate-200 px-3 py-2">ชื่อ-สกุลผู้รับเงิน</th>
                    <th className="w-32 border-b border-slate-200 px-3 py-2 text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEntries.map((entry, idx) => (
                    <tr key={entry.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="px-3 py-1.5 text-slate-500">{idx + 1}</td>
                      <td className="px-3 py-1.5">
                        {editingId === entry.id ? (
                          <input
                            type="text"
                            value={editingValue}
                            onChange={(e) => setEditingValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleSaveEdit(entry.id)
                              if (e.key === 'Escape') setEditingId(null)
                            }}
                            autoFocus
                            className="w-full rounded border border-blue-400 px-2 py-1 text-xs focus:outline-none"
                          />
                        ) : (
                          <span className="text-slate-800">{entry.fullName}</span>
                        )}
                      </td>
                      <td className="space-x-2 px-3 py-1.5 text-right">
                        {editingId === entry.id ? (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveEdit(entry.id)}
                              className="font-medium text-emerald-700 hover:underline"
                            >
                              บันทึก
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="text-slate-500 hover:underline"
                            >
                              ยกเลิก
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setEditingId(entry.id)
                                setEditingValue(entry.fullName)
                              }}
                              className="text-blue-700 hover:underline"
                            >
                              แก้ไข
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDelete(entry.id)}
                              className="text-red-600 hover:underline"
                            >
                              ลบ
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="flex justify-end border-t border-slate-200 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded bg-slate-200 px-4 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-300"
          >
            ปิด
          </button>
        </div>
      </div>
    </div>
  )
}
