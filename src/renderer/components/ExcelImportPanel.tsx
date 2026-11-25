import { useState } from 'react'
import type {
  ColumnMapping,
  ExcelHeaderColumn,
  PaymentColumnKey
} from '../../shared/types'

interface ExcelImportPanelProps {
  filePath: string | null
  sheetNames: string[]
  selectedSheet: string
  headers: ExcelHeaderColumn[]
  columnMapping: ColumnMapping
  overrideDate: string
  disabled: boolean
  onPickFile: () => void
  onDropFile: (filePath: string) => void
  onDropError: (message: string) => void
  onDownloadTemplate: () => void
  onSheetChange: (sheetName: string) => void
  onMappingChange: (key: PaymentColumnKey, colIndex: number | undefined) => void
  onOverrideDateChange: (value: string) => void
  onApplyOptions: () => void
}

const COLUMN_FIELDS: ReadonlyArray<{ key: PaymentColumnKey; label: string; required: boolean }> = [
  { key: 'transactionDate', label: 'วันที่ทำรายการ', required: true },
  { key: 'reportRefNo', label: 'เลขที่อ้างอิงใบรายงาน', required: true },
  { key: 'expectedRefNo', label: 'เลขที่อ้างอิง (เทียบเลขรัน)', required: false },
  { key: 'payeeName', label: 'ชื่อ-สกุลผู้รับเงิน', required: true }
]

export function ExcelImportPanel({
  filePath,
  sheetNames,
  selectedSheet,
  headers,
  columnMapping,
  overrideDate,
  disabled,
  onPickFile,
  onDropFile,
  onDropError,
  onDownloadTemplate,
  onSheetChange,
  onMappingChange,
  onOverrideDateChange,
  onApplyOptions
}: ExcelImportPanelProps): React.JSX.Element {
  const [dragging, setDragging] = useState(false)

  const handleDragOver = (e: React.DragEvent<HTMLElement>): void => {
    e.preventDefault()
    if (!disabled && !dragging) setDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent<HTMLElement>): void => {
    e.preventDefault()
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setDragging(false)
    }
  }

  const handleDrop = (e: React.DragEvent<HTMLElement>): void => {
    e.preventDefault()
    setDragging(false)
    if (disabled) return

    const file = e.dataTransfer.files?.[0]
    if (!file) return

    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      onDropError(`รองรับเฉพาะไฟล์ .xlsx เท่านั้น (ไฟล์ที่วางคือ "${file.name}")`)
      return
    }

    const droppedPath = window.api.excel.getPathForFile(file)
    if (!droppedPath) {
      onDropError('ไม่สามารถอ่านตำแหน่งไฟล์ได้ กรุณาใช้ปุ่ม "เลือกไฟล์ .xlsx"')
      return
    }

    onDropFile(droppedPath)
  }

  return (
    <section
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-slate-800">1. นำเข้าข้อมูลจากไฟล์ Excel (.xlsx)</h2>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={onDownloadTemplate}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            ดาวน์โหลด Template (.xlsx)
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onPickFile}
            className="rounded-md bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            เลือกไฟล์ .xlsx
          </button>
        </div>
      </div>

      <button
        type="button"
        disabled={disabled}
        onClick={onPickFile}
        className={`mt-3 flex w-full flex-col items-center justify-center rounded-lg border-2 border-dashed text-center transition ${
          filePath ? 'px-4 py-3' : 'px-4 py-6'
        } ${
          dragging
            ? 'border-blue-500 bg-blue-50 text-blue-700'
            : 'border-slate-300 bg-slate-50/70 text-slate-600 hover:border-blue-400 hover:bg-blue-50/40'
        } disabled:cursor-not-allowed disabled:opacity-60`}
      >
        <svg
          className={`mb-1.5 h-7 w-7 ${dragging ? 'text-blue-600' : 'text-slate-400'}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.6}
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5"
          />
        </svg>

        {dragging ? (
          <p className="text-sm font-semibold text-blue-700">ปล่อยไฟล์ .xlsx ที่นี่เพื่อนำเข้าข้อมูล</p>
        ) : filePath ? (
          <>
            <p className="text-xs font-semibold text-slate-700">ไฟล์ปัจจุบัน: {filePath}</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              ลากไฟล์ .xlsx ใหม่มาวางในกล่องนี้ หรือคลิกเพื่อเปลี่ยนไฟล์
            </p>
          </>
        ) : (
          <>
            <p className="text-sm font-medium text-slate-700">
              ลากไฟล์ .xlsx มาวางในกล่องนี้ หรือคลิกเพื่อเลือกไฟล์
            </p>
            <p className="mt-0.5 text-xs text-slate-500">รองรับไฟล์ Microsoft Excel (.xlsx)</p>
          </>
        )}
      </button>

      {filePath && (
        <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">แผ่นงาน (Sheet)</label>
              <select
                value={selectedSheet}
                disabled={disabled}
                onChange={(e) => onSheetChange(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm disabled:bg-slate-100"
              >
                {sheetNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                กำหนด/ทับวันที่ทำรายการทั้งรอบ (ไม่บังคับ — DD/MM/YYYY พ.ศ.)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={overrideDate}
                  disabled={disabled}
                  onChange={(e) => onOverrideDateChange(e.target.value)}
                  placeholder="เช่น 13/11/2569 (เว้นว่างเพื่อใช้ค่าในไฟล์)"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm disabled:bg-slate-100"
                />
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onApplyOptions}
                  className="shrink-0 rounded-md bg-slate-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  อัปเดต
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {COLUMN_FIELDS.map((field) => (
              <div key={field.key}>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {field.label} {field.required && <span className="text-red-500">*</span>}
                </label>
                <select
                  value={columnMapping[field.key] ?? ''}
                  disabled={disabled}
                  onChange={(e) =>
                    onMappingChange(
                      field.key,
                      e.target.value ? Number(e.target.value) : undefined
                    )
                  }
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs disabled:bg-slate-100"
                >
                  <option value="">-- ไม่ระบุ --</option>
                  {headers.map((h) => (
                    <option key={h.index} value={h.index}>
                      {h.letter}: {h.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
