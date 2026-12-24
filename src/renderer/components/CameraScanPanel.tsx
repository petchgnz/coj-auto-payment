import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { matchPayeeNames, type PayeeMatchCandidate } from '../../shared/fuzzyMatch'
import type { CameraScanSettings, MasterPayeeEntry, PaymentRow } from '../../shared/types'
import { recognizeRoiPair } from '../services/ocrService'
import { captureAndPreprocessRois, type CapturedRoiPair } from '../utils/imagePreprocessing'
import { CameraPreview } from './CameraPreview'

interface ReviewDraft {
  crops: CapturedRoiPair
  reportRefNo: string
  rawReportRefText: string
  payeeName: string
  rawPayeeText: string
  candidates: PayeeMatchCandidate[]
  durationMs: number
}

interface CameraScanPanelProps {
  cameraSettings: CameraScanSettings
  masterList: MasterPayeeEntry[]
  existingRows: PaymentRow[]
  transactionDate: string
  startRefNo: string
  nextExpectedRefNo: string
  disabled: boolean
  modalOpen: boolean
  onTransactionDateChange: (value: string) => void
  onStartRefNoChange: (value: string) => void
  onChangeCameraSettings: (next: CameraScanSettings) => void
  onOpenMasterList: () => void
  onConfirmRow: (draft: { reportRefNo: string; payeeName: string }) => void
}

export function CameraScanPanel({
  cameraSettings,
  masterList,
  existingRows,
  transactionDate,
  startRefNo,
  nextExpectedRefNo,
  disabled,
  modalOpen,
  onTransactionDateChange,
  onStartRefNoChange,
  onChangeCameraSettings,
  onOpenMasterList,
  onConfirmRow
}: CameraScanPanelProps): React.JSX.Element {
  const panelRef = useRef<HTMLElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [cameraReady, setCameraReady] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [review, setReview] = useState<ReviewDraft | null>(null)

  const focusPanel = useCallback(() => {
    requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true })
    })
  }, [])

  const handleScan = useCallback(async () => {
    if (disabled || scanning || !cameraReady || !videoRef.current) return
    setScanning(true)
    setScanError(null)
    try {
      const crops = captureAndPreprocessRois(videoRef.current, cameraSettings)
      const ocr = await recognizeRoiPair(crops.reportRef.previewDataUrl, crops.payeeName.previewDataUrl)
      const candidates = matchPayeeNames(ocr.payeeText, masterList, 5)
      const topName = candidates[0]?.entry.fullName ?? ocr.payeeText

      setReview({
        crops,
        reportRefNo: ocr.reportRefNo,
        rawReportRefText: ocr.rawReportRefText,
        payeeName: topName,
        rawPayeeText: ocr.payeeText,
        candidates,
        durationMs: ocr.durationMs
      })
      focusPanel()
    } catch (err) {
      if (err instanceof Error) {
        setScanError(err.message)
      } else if (err && typeof err === 'object' && 'message' in err) {
        setScanError(String((err as { message: unknown }).message))
      } else {
        setScanError(
          err === undefined
            ? 'เกิดข้อผิดพลาดระหว่างเริ่มระบบ OCR (Worker ไม่สามารถโหลดได้)'
            : String(err)
        )
      }
    } finally {
      setScanning(false)
    }
  }, [cameraReady, cameraSettings, disabled, masterList, scanning])

  const handleConfirm = useCallback(() => {
    if (!review || disabled) return
    const reportRefNo = review.reportRefNo.trim()
    const payeeName = review.payeeName.trim()
    if (!reportRefNo || !payeeName) {
      setScanError('กรุณาระบุเลขที่อ้างอิงใบรายงานและชื่อ-สกุลผู้รับเงินให้ครบถ้วน')
      return
    }
    setScanError(null)
    onConfirmRow({ reportRefNo, payeeName })
    setReview(null)
    focusPanel()
  }, [disabled, focusPanel, onConfirmRow, review])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (disabled || modalOpen) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase() ?? ''
      const isEditable = tag === 'input' || tag === 'textarea' || tag === 'select'

      if (e.code === 'Space' && !isEditable && tag !== 'button') {
        e.preventDefault()
        void handleScan()
        return
      }

      if (e.key === 'Enter' && review && tag !== 'button' && tag !== 'textarea') {
        e.preventDefault()
        handleConfirm()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [disabled, handleConfirm, handleScan, modalOpen, review])

  const duplicateReportRef = useMemo(() => {
    if (!review?.reportRefNo.trim()) return false
    const target = review.reportRefNo.trim()
    return existingRows.some((r) => r.reportRefNo === target)
  }, [existingRows, review?.reportRefNo])

  const duplicatePayee = useMemo(() => {
    if (!review?.payeeName.trim()) return false
    const target = review.payeeName.trim()
    return existingRows.some((r) => r.payeeName === target)
  }, [existingRows, review?.payeeName])

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 shadow-sm outline-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-sm font-bold text-slate-800">
            1. สแกนเอกสารด้วยกล้อง (Camera Scan Station — Offline OCR)
          </h2>
          <p className="text-xs text-slate-500">
            วางเอกสารให้ตรงกรอบ แล้วกด <kbd className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[11px]">Spacebar</kbd> เพื่อสแกน และกด <kbd className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[11px]">Enter</kbd> เพื่อยืนยันเข้าตาราง
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5">
            <span className="font-medium text-slate-700">วันที่ทำรายการ:</span>
            <input
              type="text"
              disabled={disabled}
              value={transactionDate}
              onChange={(e) => onTransactionDateChange(e.target.value)}
              placeholder="DD/MM/YYYY พ.ศ."
              className="w-28 rounded border border-slate-300 px-2 py-1 font-mono text-xs focus:border-blue-500 focus:outline-none"
            />
          </label>

          <label className="flex items-center gap-1.5">
            <span className="font-medium text-slate-700">เลขรันเริ่มต้น:</span>
            <input
              type="text"
              disabled={disabled}
              value={startRefNo}
              onChange={(e) => onStartRefNoChange(e.target.value.replace(/\D+/g, ''))}
              placeholder="500"
              className="w-20 rounded border border-slate-300 px-2 py-1 font-mono text-xs focus:border-blue-500 focus:outline-none"
            />
          </label>

          <span className="rounded bg-blue-50 px-2.5 py-1 font-mono text-blue-800">
            เลขถัดไป: {nextExpectedRefNo || '-'}
          </span>

          <button
            type="button"
            onClick={onOpenMasterList}
            className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
          >
            ฐานรายชื่อ ({masterList.length})
          </button>
        </div>
      </div>

      {masterList.length === 0 && (
        <div className="flex items-center justify-between rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <span>
            ยังไม่มีรายชื่อใน Master List — แนะนำให้นำเข้าฐานรายชื่อก่อน เพื่อให้ระบบจับคู่ชื่อภาษาไทยได้แม่นยำ
          </span>
          <button
            type="button"
            onClick={onOpenMasterList}
            className="ml-3 rounded bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700"
          >
            นำเข้ารายชื่อ
          </button>
        </div>
      )}

      {scanError && (
        <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">
          {scanError}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-7">
          <CameraPreview
            settings={cameraSettings}
            videoRef={videoRef}
            disabled={disabled}
            onChangeSettings={onChangeCameraSettings}
            onCameraReadyChange={setCameraReady}
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              เคล็ดลับ: รอ ~0.5 วินาทีหลังวางปึกเอกสารให้กล้อง Auto-focus ก่อนกดสแกน
            </span>
            <button
              type="button"
              disabled={disabled || scanning || !cameraReady}
              onClick={() => void handleScan()}
              className="rounded-md bg-[#1e3a5f] px-4 py-2 text-xs font-semibold text-white shadow hover:bg-[#162d4a] disabled:opacity-50"
            >
              {scanning ? 'กำลังอ่าน OCR...' : 'สแกนภาพ (Spacebar)'}
            </button>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-slate-50 p-4 lg:col-span-5">
          {!review ? (
            <div className="flex h-full min-h-64 flex-col items-center justify-center text-center text-xs text-slate-400">
              <p className="font-medium text-slate-500">ยังไม่มีภาพที่สแกน</p>
              <p className="mt-1">จัดกรอบ ROI ให้ตรงแถบด้านบนของเอกสาร แล้วกด Spacebar หรือปุ่มสแกน</p>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-slate-800">ตรวจสอบผลสแกนก่อนเพิ่มเข้าตาราง</h3>
                <span className="text-[11px] text-slate-500">OCR ใช้เวลา {review.durationMs} ms</span>
              </div>

              {(duplicateReportRef || duplicatePayee) && (
                <div className="space-y-1 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-800">
                  {duplicateReportRef && (
                    <div>⚠ เลขที่อ้างอิงใบรายงาน "{review.reportRefNo}" มีอยู่ในตารางแล้ว</div>
                  )}
                  {duplicatePayee && (
                    <div>⚠ ชื่อ "{review.payeeName}" มีอยู่ในตารางแล้ว (1 คนมีหลายใบรายงานได้)</div>
                  )}
                </div>
              )}

              {/* ROI 1: Report Ref No */}
              <div className="space-y-1.5 rounded border border-slate-200 bg-white p-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-cyan-800">1. เลขที่อ้างอิงใบรายงาน</span>
                  {review.rawReportRefText && (
                    <span className="text-[11px] text-slate-400">
                      ดิบ: {review.rawReportRefText}
                    </span>
                  )}
                </div>
                <img
                  src={review.crops.reportRef.previewDataUrl}
                  alt="ภาพครอปเลขใบรายงาน"
                  className="max-h-16 w-full rounded border border-slate-200 bg-white object-contain"
                />
                <input
                  type="text"
                  value={review.reportRefNo}
                  onChange={(e) =>
                    setReview({ ...review, reportRefNo: e.target.value.replace(/\D+/g, '') })
                  }
                  placeholder="กรอกตัวเลข 0-9"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono text-sm font-semibold focus:border-blue-500 focus:outline-none"
                />
              </div>

              {/* ROI 2: Payee Name */}
              <div className="space-y-1.5 rounded border border-slate-200 bg-white p-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-emerald-800">2. ชื่อ-สกุลผู้รับเงิน</span>
                  {review.rawPayeeText && (
                    <span
                      className="max-w-[180px] truncate text-[11px] text-slate-400"
                      title={review.rawPayeeText}
                    >
                      OCR: {review.rawPayeeText}
                    </span>
                  )}
                </div>
                <img
                  src={review.crops.payeeName.previewDataUrl}
                  alt="ภาพครอปชื่อผู้รับเงิน"
                  className="max-h-16 w-full rounded border border-slate-200 bg-white object-contain"
                />

                <input
                  type="text"
                  list="master-payee-options"
                  value={review.payeeName}
                  onChange={(e) => setReview({ ...review, payeeName: e.target.value })}
                  placeholder="เลือกหรือพิมพ์ชื่อ-สกุลผู้รับเงิน"
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium focus:border-blue-500 focus:outline-none"
                />
                <datalist id="master-payee-options">
                  {masterList.map((m) => (
                    <option key={m.id} value={m.fullName} />
                  ))}
                </datalist>

                {review.candidates.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="text-[11px] text-slate-500">
                      รายชื่อที่ใกล้เคียงจาก Master List:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {review.candidates.map((c) => {
                        const active = review.payeeName === c.entry.fullName
                        const lowConfidence = c.score < 70
                        return (
                          <button
                            key={c.entry.id}
                            type="button"
                            onClick={() => {
                              setReview({ ...review, payeeName: c.entry.fullName })
                              focusPanel()
                            }}
                            className={`rounded border px-2 py-1 text-[11px] transition ${
                              active
                                ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-900'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {c.entry.fullName}{' '}
                            <span
                              className={`ml-1 font-mono ${
                                lowConfidence ? 'text-amber-600' : 'text-emerald-700'
                              }`}
                            >
                              ({c.score}%)
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setReview(null)}
                  className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  ล้างผลสแกน
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={handleConfirm}
                  className="rounded bg-emerald-600 px-4 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  ยืนยันเข้าตาราง (Enter)
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
