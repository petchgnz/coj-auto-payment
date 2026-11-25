import type { RunnerState } from '../../shared/types'

interface RunnerControlsProps {
  runnerState: RunnerState
  canStart: boolean
  hasFailedRows: boolean
  hasResults: boolean
  totalSelected: number
  completedCount: number
  onStart: () => void
  onPause: () => void
  onResume: () => void
  onStop: () => void
  onRetryFailed: () => void
  onExportResults: () => void
}

export function RunnerControls({
  runnerState,
  canStart,
  hasFailedRows,
  hasResults,
  totalSelected,
  completedCount,
  onStart,
  onPause,
  onResume,
  onStop,
  onRetryFailed,
  onExportResults
}: RunnerControlsProps): React.JSX.Element {
  const isRunning = runnerState === 'running'
  const isPaused = runnerState === 'paused'
  const isStopping = runnerState === 'stopping'
  const isActive = isRunning || isPaused || isStopping

  const percent = totalSelected > 0 ? Math.min(100, Math.round((completedCount / totalSelected) * 100)) : 0

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canStart || isActive}
            onClick={onStart}
            className="rounded-md bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
          >
            เริ่มทำงาน (Start)
          </button>

          {isRunning && (
            <button
              type="button"
              onClick={onPause}
              className="rounded-md bg-amber-500 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-600"
            >
              พัก (Pause)
            </button>
          )}

          {isPaused && (
            <button
              type="button"
              onClick={onResume}
              className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              ทำต่อ (Resume)
            </button>
          )}

          {isActive && (
            <button
              type="button"
              disabled={isStopping}
              onClick={onStop}
              className="rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              {isStopping ? 'กำลังหยุด...' : 'หยุด (Stop)'}
            </button>
          )}

          {!isActive && hasFailedRows && (
            <button
              type="button"
              onClick={onRetryFailed}
              className="rounded-md border border-amber-400 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-800 hover:bg-amber-100"
            >
              รันซ้ำเฉพาะที่พลาด (Retry Failed)
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={!hasResults || isActive}
          onClick={onExportResults}
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
        >
          ส่งออกรายงานผล (.xlsx)
        </button>
      </div>

      <div className="mt-3">
        <div className="mb-1 flex justify-between text-xs text-slate-600">
          <span>
            ความคืบหน้า: {completedCount} / {totalSelected} รายการ ({percent}%)
          </span>
          <span className="font-medium">
            สถานะ:{' '}
            {runnerState === 'idle'
              ? 'พร้อมทำงาน'
              : runnerState === 'running'
                ? 'กำลังทำงาน...'
                : runnerState === 'paused'
                  ? 'พักชั่วคราว'
                  : runnerState === 'stopping'
                    ? 'กำลังหยุด...'
                    : 'เสร็จสิ้นรอบนี้'}
          </span>
        </div>
        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
          <div
            className={`h-full transition-all duration-300 ${
              isPaused ? 'bg-amber-500' : 'bg-emerald-600'
            }`}
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>
    </section>
  )
}
