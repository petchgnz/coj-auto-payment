import { useState } from 'react'
import type { AppSettings, BrowserChannel, CimsSelectors, RefMismatchPolicy } from '../../shared/types'

interface SettingsModalProps {
  settings: AppSettings
  selectors: CimsSelectors
  onClose: () => void
  onSaveSettings: (next: AppSettings) => Promise<void>
  onResetSettings: () => Promise<AppSettings>
  onSaveSelectors: (next: CimsSelectors) => Promise<void>
  onResetSelectors: () => Promise<CimsSelectors>
}

export function SettingsModal({
  settings,
  selectors,
  onClose,
  onSaveSettings,
  onResetSettings,
  onSaveSelectors,
  onResetSelectors
}: SettingsModalProps): React.JSX.Element {
  const [tab, setTab] = useState<'general' | 'selectors'>('general')
  const [draft, setDraft] = useState<AppSettings>(() => structuredClone(settings))
  const [selectorsText, setSelectorsText] = useState(() => JSON.stringify(selectors, null, 2))
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  const handleSaveGeneral = async (): Promise<void> => {
    setSaving(true)
    setFeedback(null)
    try {
      await onSaveSettings(draft)
      setFeedback({ type: 'ok', text: 'บันทึกการตั้งค่าเรียบร้อยแล้ว' })
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const handleResetGeneral = async (): Promise<void> => {
    setSaving(true)
    setFeedback(null)
    try {
      const reset = await onResetSettings()
      setDraft(structuredClone(reset))
      setFeedback({ type: 'ok', text: 'คืนค่าเริ่มต้นเรียบร้อยแล้ว' })
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const handleSaveSelectors = async (): Promise<void> => {
    setSaving(true)
    setFeedback(null)
    try {
      const parsed = JSON.parse(selectorsText) as CimsSelectors
      await onSaveSelectors(parsed)
      setFeedback({ type: 'ok', text: 'บันทึก CIMS Selectors เรียบร้อยแล้ว' })
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const handleResetSelectors = async (): Promise<void> => {
    setSaving(true)
    setFeedback(null)
    try {
      const reset = await onResetSelectors()
      setSelectorsText(JSON.stringify(reset, null, 2))
      setFeedback({ type: 'ok', text: 'คืนค่า Selectors เริ่มต้นเรียบร้อยแล้ว' })
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const handleExportSelectors = (): void => {
    const blob = new Blob([selectorsText], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'cims-selectors.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleImportSelectors = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSelectorsText(reader.result)
        setFeedback({ type: 'ok', text: 'นำเข้าไฟล์ JSON แล้ว กด "บันทึก Selectors" เพื่อยืนยัน' })
      }
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-lg bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h2 className="text-base font-bold text-slate-800">ตั้งค่าระบบและ CIMS Selectors</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-sm text-slate-500 hover:bg-slate-100"
          >
            ✕
          </button>
        </div>

        <div className="flex border-b border-slate-200 px-5 text-sm">
          <button
            type="button"
            onClick={() => {
              setTab('general')
              setFeedback(null)
            }}
            className={`border-b-2 px-4 py-2 font-medium ${
              tab === 'general'
                ? 'border-[#1e3a5f] text-[#1e3a5f]'
                : 'border-transparent text-slate-500'
            }`}
          >
            ทั่วไปและค่าคงที่
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('selectors')
              setFeedback(null)
            }}
            className={`border-b-2 px-4 py-2 font-medium ${
              tab === 'selectors'
                ? 'border-[#1e3a5f] text-[#1e3a5f]'
                : 'border-transparent text-slate-500'
            }`}
          >
            CIMS Selectors (JSON)
          </button>
        </div>

        <div className="flex-1 overflow-auto p-5 text-sm">
          {feedback && (
            <div
              className={`mb-3 rounded px-3 py-2 text-xs ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-red-50 text-red-800'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {tab === 'general' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    ประเภทเงิน (Fixed)
                  </label>
                  <input
                    type="text"
                    value={draft.fixedValues.moneyType}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        fixedValues: { ...draft.fixedValues, moneyType: e.target.value }
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    คำนำหน้าเลขที่อ้างอิง (Fixed)
                  </label>
                  <input
                    type="text"
                    value={draft.fixedValues.refPrefix}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        fixedValues: { ...draft.fixedValues, refPrefix: e.target.value }
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    ผู้สั่งจ่ายเงินคนที่ 1 (Fixed)
                  </label>
                  <input
                    type="text"
                    value={draft.fixedValues.ordererId1}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        fixedValues: { ...draft.fixedValues, ordererId1: e.target.value }
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    ผู้จ่ายเงิน/ผู้ทำรายการ (Fixed)
                  </label>
                  <input
                    type="text"
                    value={draft.fixedValues.payerId}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        fixedValues: { ...draft.fixedValues, payerId: e.target.value }
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    ประเภทการจ่ายเงิน (Fixed)
                  </label>
                  <input
                    type="text"
                    value={draft.fixedValues.paymentMethod}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        fixedValues: { ...draft.fixedValues, paymentMethod: e.target.value }
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      เลขบัญชีธนาคาร
                    </label>
                    <input
                      type="text"
                      value={draft.fixedValues.bankAccountNo}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          fixedValues: { ...draft.fixedValues, bankAccountNo: e.target.value }
                        })
                      }
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      รหัสธนาคาร
                    </label>
                    <input
                      type="text"
                      value={draft.fixedValues.bankCode}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          fixedValues: { ...draft.fixedValues, bankCode: e.target.value }
                        })
                      }
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    เมื่อเลขที่อ้างอิงไม่ตรงกับในไฟล์ Excel
                  </label>
                  <select
                    value={draft.refMismatchPolicy}
                    onChange={(e) =>
                      setDraft({ ...draft, refMismatchPolicy: e.target.value as RefMismatchPolicy })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  >
                    <option value="stop-queue">หยุดคิวทันที (ปลอดภัยที่สุด)</option>
                    <option value="fail-row">ทำเครื่องหมายล้มเหลวแล้วข้ามแถว</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    หน่วงเวลาระหว่างขั้นตอน (ms)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={draft.stepDelayMs}
                    onChange={(e) => setDraft({ ...draft, stepDelayMs: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">เบราว์เซอร์</label>
                  <select
                    value={draft.browserChannel}
                    onChange={(e) =>
                      setDraft({ ...draft, browserChannel: e.target.value as BrowserChannel })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  >
                    <option value="chrome">Google Chrome</option>
                    <option value="msedge">Microsoft Edge</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    พอร์ต Mock Server
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={draft.mockPort}
                    onChange={(e) => setDraft({ ...draft, mockPort: Number(e.target.value) })}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 md:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    Timeout ช่องกรอก (ms)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    step={1000}
                    value={draft.timeouts.elementMs}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        timeouts: { ...draft.timeouts, elementMs: Number(e.target.value) }
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    Timeout Loading (ms)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    step={1000}
                    value={draft.timeouts.loadingMs}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        timeouts: { ...draft.timeouts, loadingMs: Number(e.target.value) }
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    Timeout Popup (ms)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    step={1000}
                    value={draft.timeouts.popupMs}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        timeouts: { ...draft.timeouts, popupMs: Number(e.target.value) }
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    Timeout โหลดหน้า (ms)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    step={1000}
                    value={draft.timeouts.navigationMs}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        timeouts: { ...draft.timeouts, navigationMs: Number(e.target.value) }
                      })
                    }
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>ปรับแก้ CSS Selector ให้ตรงกับหน้าเว็บ CIMS จริงของศาล (ดูคู่มือใน README.md)</span>
                <div className="flex gap-2">
                  <label className="cursor-pointer rounded border border-slate-300 px-2.5 py-1 hover:bg-slate-50">
                    Import JSON
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={handleImportSelectors}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleExportSelectors}
                    className="rounded border border-slate-300 px-2.5 py-1 hover:bg-slate-50"
                  >
                    Export JSON
                  </button>
                </div>
              </div>
              <textarea
                value={selectorsText}
                onChange={(e) => setSelectorsText(e.target.value)}
                rows={16}
                spellCheck={false}
                className="w-full rounded border border-slate-300 bg-slate-50 p-3 font-mono text-xs"
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3">
          <button
            type="button"
            disabled={saving}
            onClick={tab === 'general' ? handleResetGeneral : handleResetSelectors}
            className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            คืนค่าเริ่มต้น
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-slate-300 px-4 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
            >
              ปิด
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={tab === 'general' ? handleSaveGeneral : handleSaveSelectors}
              className="rounded bg-[#1e3a5f] px-4 py-1.5 text-sm font-medium text-white hover:bg-[#162d4a] disabled:opacity-50"
            >
              {tab === 'general' ? 'บันทึกการตั้งค่า' : 'บันทึก Selectors'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
