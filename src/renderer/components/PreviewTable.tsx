import { useState } from 'react'
import {
  AUTOMATION_TOTAL_STEPS,
  type PaymentRow,
  type RowRunStatus,
  type RowValidationResult
} from '../../shared/types'

interface PreviewTableProps {
  rows: PaymentRow[]
  validations: Map<number, RowValidationResult>
  runStatuses: Map<number, RowRunStatus>
  disabled: boolean
  onToggleRow: (rowNumber: number) => void
  onToggleAll: (selected: boolean) => void
  onUpdateRow?: (rowNumber: number, patch: Partial<PaymentRow>) => void
  onDeleteRow?: (rowNumber: number) => void
  onMoveRow?: (rowNumber: number, direction: 'up' | 'down') => void
  onRenumberAll?: () => void
  onExportPaymentList?: () => void
}

const RUN_BADGE: Record<RowRunStatus['state'], { label: string; cls: string }> = {
  pending: { label: 'รอทำ', cls: 'bg-slate-100 text-slate-700' },
  running: { label: 'กำลังทำ', cls: 'bg-blue-100 text-blue-800' },
  success: { label: 'สำเร็จ', cls: 'bg-emerald-100 text-emerald-800' },
  failed: { label: 'ล้มเหลว', cls: 'bg-red-100 text-red-800' },
  skipped: { label: 'ข้าม', cls: 'bg-amber-100 text-amber-800' }
}

export function PreviewTable({
  rows,
  validations,
  runStatuses,
  disabled,
  onToggleRow,
  onToggleAll,
  onUpdateRow,
  onDeleteRow,
  onMoveRow,
  onRenumberAll,
  onExportPaymentList
}: PreviewTableProps): React.JSX.Element {
  const [editingRowNum, setEditingRowNum] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState<{
    transactionDate: string
    reportRefNo: string
    expectedRefNo: string
    payeeName: string
  }>({ transactionDate: '', reportRefNo: '', expectedRefNo: '', payeeName: '' })

  const allSelected = rows.length > 0 && rows.every((r) => r.selected)
  const selectedCount = rows.filter((r) => r.selected).length
  const errorCount = rows.filter((r) => validations.get(r.rowNumber)?.isValid === false).length
  const successCount = Array.from(runStatuses.values()).filter((s) => s.state === 'success').length
  const failedCount = Array.from(runStatuses.values()).filter((s) => s.state === 'failed').length

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-800">2. ตรวจสอบรายการ (Preview &amp; Status)</h2>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded bg-slate-100 px-2.5 py-1 text-slate-700">
            ทั้งหมด {rows.length}
          </span>
          <span className="rounded bg-blue-50 px-2.5 py-1 text-blue-700">
            เลือกทำ {selectedCount}
          </span>
          {errorCount > 0 && (
            <span className="rounded bg-red-50 px-2.5 py-1 font-medium text-red-700">
              ข้อมูลไม่ถูกต้อง {errorCount}
            </span>
          )}
          <span className="rounded bg-emerald-50 px-2.5 py-1 text-emerald-700">
            สำเร็จ {successCount}
          </span>
          {failedCount > 0 && (
            <span className="rounded bg-red-100 px-2.5 py-1 font-medium text-red-800">
              ล้มเหลว {failedCount}
            </span>
          )}
          {onRenumberAll && rows.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={onRenumberAll}
              title="รันเลขที่อ้างอิงใหม่ทั้งหมดตามเลขเริ่มต้น"
              className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              จัดเลขรันใหม่
            </button>
          )}
          {onExportPaymentList && rows.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={onExportPaymentList}
              className="rounded border border-emerald-600 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            >
              ส่งออก .xlsx (Template)
            </button>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded border border-dashed border-slate-300 py-10 text-center text-sm text-slate-500">
          กรุณาเลือกไฟล์ .xlsx หรือสแกนเอกสารด้วยกล้องเพื่อแสดงรายการก่อนเริ่ม Automation
        </div>
      ) : (
        <div className="max-h-72 overflow-auto rounded border border-slate-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 bg-slate-100 text-slate-700">
              <tr>
                <th className="w-10 border-b border-slate-200 p-2 text-center">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    disabled={disabled}
                    onChange={(e) => onToggleAll(e.target.checked)}
                    aria-label="เลือกทั้งหมด"
                  />
                </th>
                <th className="w-14 border-b border-slate-200 p-2">แถว</th>
                <th className="border-b border-slate-200 p-2">วันที่ทำรายการ</th>
                <th className="border-b border-slate-200 p-2">ใบรายงาน</th>
                <th className="border-b border-slate-200 p-2">เลขที่อ้างอิง (ไฟล์ / ระบบ)</th>
                <th className="border-b border-slate-200 p-2">ชื่อ-สกุลผู้รับเงิน</th>
                <th className="border-b border-slate-200 p-2">การตรวจสอบ</th>
                <th className="border-b border-slate-200 p-2">สถานะการทำงาน</th>
                {(onUpdateRow || onDeleteRow || onMoveRow) && (
                  <th className="w-36 border-b border-slate-200 p-2 text-right">จัดการ</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row, index) => {
                const validation = validations.get(row.rowNumber)
                const run = runStatuses.get(row.rowNumber)
                const isInvalid = validation && !validation.isValid
                const hasWarn = validation && validation.warnings.length > 0
                const isEditing = editingRowNum === row.rowNumber

                return (
                  <tr
                    key={row.rowNumber}
                    className={`${isInvalid ? 'bg-red-50/50' : 'hover:bg-slate-50'} ${
                      !row.selected ? 'opacity-50' : ''
                    }`}
                  >
                    <td className="p-2 text-center">
                      <input
                        type="checkbox"
                        checked={row.selected}
                        disabled={disabled}
                        onChange={() => onToggleRow(row.rowNumber)}
                      />
                    </td>
                    <td className="p-2 font-mono text-slate-500">{row.rowNumber}</td>
                    <td className="p-2">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editDraft.transactionDate}
                          onChange={(e) =>
                            setEditDraft((d) => ({ ...d, transactionDate: e.target.value }))
                          }
                          className="w-24 rounded border border-blue-400 px-1.5 py-0.5 font-mono text-xs"
                        />
                      ) : (
                        row.transactionDate || '-'
                      )}
                    </td>
                    <td className="p-2 font-mono">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editDraft.reportRefNo}
                          onChange={(e) =>
                            setEditDraft((d) => ({ ...d, reportRefNo: e.target.value }))
                          }
                          className="w-24 rounded border border-blue-400 px-1.5 py-0.5 font-mono text-xs"
                        />
                      ) : (
                        row.reportRefNo || '-'
                      )}
                    </td>
                    <td className="p-2 font-mono">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editDraft.expectedRefNo}
                          onChange={(e) =>
                            setEditDraft((d) => ({ ...d, expectedRefNo: e.target.value }))
                          }
                          className="w-20 rounded border border-blue-400 px-1.5 py-0.5 font-mono text-xs"
                        />
                      ) : (
                        <>
                          <span>{row.expectedRefNo || '-'}</span>
                          {run?.actualRefNo && (
                            <span className="ml-1 text-emerald-700">/ {run.actualRefNo}</span>
                          )}
                        </>
                      )}
                    </td>
                    <td className="p-2">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editDraft.payeeName}
                          onChange={(e) =>
                            setEditDraft((d) => ({ ...d, payeeName: e.target.value }))
                          }
                          className="w-48 rounded border border-blue-400 px-1.5 py-0.5 text-xs"
                        />
                      ) : (
                        row.payeeName || '-'
                      )}
                    </td>
                    <td className="p-2">
                      {isInvalid ? (
                        <span className="text-red-700" title={validation.errors.join(' | ')}>
                          ✗ {validation.errors[0]}
                        </span>
                      ) : hasWarn ? (
                        <span className="text-amber-700" title={validation.warnings.join(' | ')}>
                          ⚠ {validation.warnings[0]}
                        </span>
                      ) : (
                        <span className="text-emerald-700">✓ ผ่าน</span>
                      )}
                    </td>
                    <td className="p-2">
                      {run ? (
                        <div>
                          <span
                            className={`inline-block rounded px-2 py-0.5 font-medium ${RUN_BADGE[run.state].cls}`}
                          >
                            {run.state === 'running'
                              ? `ขั้น ${run.currentStep}/${AUTOMATION_TOTAL_STEPS}`
                              : RUN_BADGE[run.state].label}
                          </span>
                          {run.errorMessage && (
                            <p className="mt-0.5 text-[11px] text-red-700">{run.errorMessage}</p>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">พร้อมรัน</span>
                      )}
                    </td>
                    {(onUpdateRow || onDeleteRow || onMoveRow) && (
                      <td className="space-x-1.5 p-2 text-right whitespace-nowrap">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() => {
                                onUpdateRow?.(row.rowNumber, {
                                  transactionDate: editDraft.transactionDate.trim(),
                                  reportRefNo: editDraft.reportRefNo.trim(),
                                  expectedRefNo: editDraft.expectedRefNo.trim(),
                                  payeeName: editDraft.payeeName.trim()
                                })
                                setEditingRowNum(null)
                              }}
                              className="font-medium text-emerald-700 hover:underline"
                            >
                              บันทึก
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingRowNum(null)}
                              className="text-slate-500 hover:underline"
                            >
                              ยกเลิก
                            </button>
                          </>
                        ) : (
                          <>
                            {onMoveRow && (
                              <>
                                <button
                                  type="button"
                                  disabled={disabled || index === 0}
                                  onClick={() => onMoveRow(row.rowNumber, 'up')}
                                  title="เลื่อนขึ้น"
                                  className="text-slate-600 hover:text-slate-900 disabled:opacity-30"
                                >
                                  ↑
                                </button>
                                <button
                                  type="button"
                                  disabled={disabled || index === rows.length - 1}
                                  onClick={() => onMoveRow(row.rowNumber, 'down')}
                                  title="เลื่อนลง"
                                  className="text-slate-600 hover:text-slate-900 disabled:opacity-30"
                                >
                                  ↓
                                </button>
                              </>
                            )}
                            {onUpdateRow && (
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() => {
                                  setEditingRowNum(row.rowNumber)
                                  setEditDraft({
                                    transactionDate: row.transactionDate,
                                    reportRefNo: row.reportRefNo,
                                    expectedRefNo: row.expectedRefNo,
                                    payeeName: row.payeeName
                                  })
                                }}
                                className="text-blue-700 hover:underline disabled:opacity-40"
                              >
                                แก้ไข
                              </button>
                            )}
                            {onDeleteRow && (
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() => onDeleteRow(row.rowNumber)}
                                className="text-red-600 hover:underline disabled:opacity-40"
                              >
                                ลบ
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
