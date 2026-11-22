import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  AppInfo,
  AppMode,
  AppSettings,
  AutomationLogEntry,
  BrowserConnectionStatus,
  CimsSelectors,
  ColumnMapping,
  ExcelHeaderColumn,
  PaymentColumnKey,
  PaymentRow,
  RowRunStatus,
  RowValidationResult,
  RunnerState
} from '../shared/types'
import { ConnectionBar } from './components/ConnectionBar'
import { ExcelImportPanel } from './components/ExcelImportPanel'
import { LogConsole } from './components/LogConsole'
import { PreviewTable } from './components/PreviewTable'
import { RunnerControls } from './components/RunnerControls'
import { SettingsModal } from './components/SettingsModal'

export default function App(): React.JSX.Element {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [selectors, setSelectors] = useState<CimsSelectors | null>(null)
  const [browserStatus, setBrowserStatus] = useState<BrowserConnectionStatus>({
    state: 'disconnected',
    mode: 'mock'
  })
  const [browserBusy, setBrowserBusy] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [banner, setBanner] = useState<{ type: 'info' | 'error'; text: string } | null>(null)

  // Excel state
  const [filePath, setFilePath] = useState<string | null>(null)
  const [sheetNames, setSheetNames] = useState<string[]>([])
  const [selectedSheet, setSelectedSheet] = useState('')
  const [headers, setHeaders] = useState<ExcelHeaderColumn[]>([])
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>({})
  const [overrideDate, setOverrideDate] = useState('')
  const [rows, setRows] = useState<PaymentRow[]>([])
  const [validations, setValidations] = useState<Map<number, RowValidationResult>>(new Map())

  // Automation state
  const [runnerState, setRunnerState] = useState<RunnerState>('idle')
  const [runStatuses, setRunStatuses] = useState<Map<number, RowRunStatus>>(new Map())
  const [logs, setLogs] = useState<AutomationLogEntry[]>([])

  const isRunningOrPaused =
    runnerState === 'running' || runnerState === 'paused' || runnerState === 'stopping'

  useEffect(() => {
    let cancelled = false
    Promise.all([
      window.api.getAppInfo(),
      window.api.settings.get(),
      window.api.selectors.get(),
      window.api.browser.getStatus(),
      window.api.automation.getState()
    ])
      .then(([info, loadedSettings, loadedSelectors, bStatus, aState]) => {
        if (cancelled) return
        setAppInfo(info)
        setSettings(loadedSettings)
        setSelectors(loadedSelectors)
        setBrowserStatus(bStatus)
        setRunnerState(aState.runnerState)
        setRunStatuses(new Map(aState.results.map((r) => [r.rowNumber, r])))
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setBanner({ type: 'error', text: err instanceof Error ? err.message : String(err) })
        }
      })

    const unsubBrowser = window.api.browser.onStatusChanged((status) => setBrowserStatus(status))
    const unsubRow = window.api.automation.onRowUpdate((status) => {
      setRunStatuses((prev) => {
        const next = new Map(prev)
        next.set(status.rowNumber, status)
        return next
      })
    })
    const unsubState = window.api.automation.onStateChanged((state) => setRunnerState(state))
    const unsubLog = window.api.automation.onLog((entry) => {
      setLogs((prev) => [...prev.slice(-499), entry])
    })

    return () => {
      cancelled = true
      unsubBrowser()
      unsubRow()
      unsubState()
      unsubLog()
    }
  }, [])

  const parseFile = useCallback(
    async (
      targetPath: string,
      opts?: { sheetName?: string; columnMapping?: ColumnMapping; overrideDate?: string }
    ): Promise<void> => {
      const parsed = await window.api.excel.parse(targetPath, opts)
      setSelectedSheet(parsed.sheetName)
      setHeaders(parsed.headers)
      setColumnMapping(parsed.columnMapping)
      setRows(parsed.rows)
      setValidations(new Map(parsed.validations.map((v) => [v.rowNumber, v])))
      setRunStatuses(new Map())
      setRunnerState('idle')
    },
    []
  )

  const loadExcelFile = async (targetPath: string): Promise<void> => {
    setBanner(null)
    try {
      const info = await window.api.excel.inspect(targetPath)
      setFilePath(targetPath)
      setSheetNames(info.sheetNames)
      await parseFile(targetPath, {
        sheetName: info.selectedSheet,
        columnMapping: info.detectedMapping,
        overrideDate: overrideDate.trim() || undefined
      })
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handlePickFile = async (): Promise<void> => {
    setBanner(null)
    try {
      const picked = await window.api.excel.pickFile()
      if (picked.canceled || !picked.filePath) return
      await loadExcelFile(picked.filePath)
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleDownloadTemplate = async (): Promise<void> => {
    setBanner(null)
    try {
      const res = await window.api.excel.downloadTemplate()
      if (!res.canceled && res.filePath) {
        setBanner({ type: 'info', text: `บันทึกไฟล์ตัวอย่างเรียบร้อยที่: ${res.filePath}` })
      }
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleSheetChange = async (sheetName: string): Promise<void> => {
    if (!filePath) return
    setBanner(null)
    try {
      const info = await window.api.excel.inspect(filePath, sheetName)
      await parseFile(filePath, {
        sheetName: info.selectedSheet,
        columnMapping: info.detectedMapping,
        overrideDate: overrideDate.trim() || undefined
      })
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleMappingChange = async (
    key: PaymentColumnKey,
    colIndex: number | undefined
  ): Promise<void> => {
    const nextMapping: ColumnMapping = { ...columnMapping, [key]: colIndex }
    setColumnMapping(nextMapping)
    if (!filePath) return
    try {
      await parseFile(filePath, {
        sheetName: selectedSheet,
        columnMapping: nextMapping,
        overrideDate: overrideDate.trim() || undefined
      })
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleApplyOptions = async (): Promise<void> => {
    if (!filePath) return
    setBanner(null)
    try {
      await parseFile(filePath, {
        sheetName: selectedSheet,
        columnMapping,
        overrideDate: overrideDate.trim() || undefined
      })
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleModeChange = async (mode: AppMode): Promise<void> => {
    if (!settings) return
    const saved = await window.api.settings.save({ ...settings, mode })
    setSettings(saved)
  }

  const handleCimsUrlChange = (cimsUrl: string): void => {
    if (!settings) return
    setSettings({ ...settings, cimsUrl })
  }

  const handleLaunchBrowser = async (): Promise<void> => {
    if (!settings) return
    setBanner(null)
    setBrowserBusy(true)
    try {
      await window.api.settings.save(settings)
      const status = await window.api.browser.launch()
      setBrowserStatus(status)
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBrowserBusy(false)
    }
  }

  const handleCloseBrowser = async (): Promise<void> => {
    setBanner(null)
    const status = await window.api.browser.close()
    setBrowserStatus(status)
  }

  const handleStart = async (): Promise<void> => {
    setBanner(null)
    try {
      await window.api.automation.start(rows)
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleRetryFailed = async (): Promise<void> => {
    setBanner(null)
    try {
      await window.api.automation.retryFailed()
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleExportResults = async (): Promise<void> => {
    setBanner(null)
    try {
      const res = await window.api.excel.exportResults(rows, Array.from(runStatuses.values()))
      if (!res.canceled && res.filePath) {
        setBanner({ type: 'info', text: `ส่งออกรายงานผลเรียบร้อยที่: ${res.filePath}` })
      }
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const selectedRows = useMemo(() => rows.filter((r) => r.selected), [rows])
  const hasSelectedInvalid = useMemo(
    () => selectedRows.some((r) => validations.get(r.rowNumber)?.isValid === false),
    [selectedRows, validations]
  )
  const completedCount = useMemo(
    () =>
      selectedRows.filter((r) => {
        const s = runStatuses.get(r.rowNumber)?.state
        return s === 'success' || s === 'failed' || s === 'skipped'
      }).length,
    [selectedRows, runStatuses]
  )
  const hasFailedRows = useMemo(
    () => Array.from(runStatuses.values()).some((s) => s.state === 'failed'),
    [runStatuses]
  )

  const canStart =
    browserStatus.state === 'connected' && selectedRows.length > 0 && !hasSelectedInvalid

  if (!settings || !selectors) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-100 text-sm text-slate-600">
        กำลังโหลดระบบ...
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col bg-slate-100 text-slate-800">
      <header className="flex items-center justify-between bg-[#1e3a5f] px-6 py-3 text-white shadow">
        <div>
          <h1 className="text-base font-bold">CIMS Payment-List Automation</h1>
          <p className="text-xs text-slate-200">
            ระบบช่วยทำรายการสั่งจ่ายเงิน (ffn0620 / ffn0421) จากไฟล์ .xlsx
          </p>
        </div>
        {appInfo && <span className="text-xs text-slate-300">v{appInfo.version}</span>}
      </header>

      <main className="flex-1 space-y-4 overflow-auto p-5">
        {banner && (
          <div
            role="alert"
            className={`flex items-center justify-between rounded-md border px-4 py-2 text-xs ${
              banner.type === 'error'
                ? 'border-red-300 bg-red-50 text-red-800'
                : 'border-emerald-300 bg-emerald-50 text-emerald-800'
            }`}
          >
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)} className="ml-4 font-bold">
              ✕
            </button>
          </div>
        )}

        <ConnectionBar
          settings={settings}
          browserStatus={browserStatus}
          busy={browserBusy}
          disabled={isRunningOrPaused}
          onModeChange={(m) => void handleModeChange(m)}
          onCimsUrlChange={handleCimsUrlChange}
          onLaunchBrowser={() => void handleLaunchBrowser()}
          onCloseBrowser={() => void handleCloseBrowser()}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <ExcelImportPanel
          filePath={filePath}
          sheetNames={sheetNames}
          selectedSheet={selectedSheet}
          headers={headers}
          columnMapping={columnMapping}
          overrideDate={overrideDate}
          disabled={isRunningOrPaused}
          onPickFile={() => void handlePickFile()}
          onDropFile={(droppedPath) => void loadExcelFile(droppedPath)}
          onDropError={(msg) => setBanner({ type: 'error', text: msg })}
          onDownloadTemplate={() => void handleDownloadTemplate()}
          onSheetChange={(s) => void handleSheetChange(s)}
          onMappingChange={(k, v) => void handleMappingChange(k, v)}
          onOverrideDateChange={setOverrideDate}
          onApplyOptions={() => void handleApplyOptions()}
        />

        <PreviewTable
          rows={rows}
          validations={validations}
          runStatuses={runStatuses}
          disabled={isRunningOrPaused}
          onToggleRow={(rowNum) =>
            setRows((prev) =>
              prev.map((r) => (r.rowNumber === rowNum ? { ...r, selected: !r.selected } : r))
            )
          }
          onToggleAll={(selected) => setRows((prev) => prev.map((r) => ({ ...r, selected })))}
        />

        <RunnerControls
          runnerState={runnerState}
          canStart={canStart}
          hasFailedRows={hasFailedRows}
          hasResults={runStatuses.size > 0}
          totalSelected={selectedRows.length}
          completedCount={completedCount}
          onStart={() => void handleStart()}
          onPause={() => void window.api.automation.pause()}
          onResume={() => void window.api.automation.resume()}
          onStop={() => void window.api.automation.stop()}
          onRetryFailed={() => void handleRetryFailed()}
          onExportResults={() => void handleExportResults()}
        />

        <LogConsole logs={logs} onClear={() => setLogs([])} />
      </main>

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          selectors={selectors}
          onClose={() => setSettingsOpen(false)}
          onSaveSettings={async (next) => {
            const saved = await window.api.settings.save(next)
            setSettings(saved)
          }}
          onResetSettings={async () => {
            const reset = await window.api.settings.reset()
            setSettings(reset)
            return reset
          }}
          onSaveSelectors={async (next) => {
            const saved = await window.api.selectors.save(next)
            setSelectors(saved)
          }}
          onResetSelectors={async () => {
            const reset = await window.api.selectors.reset()
            setSelectors(reset)
            return reset
          }}
        />
      )}
    </div>
  )
}
