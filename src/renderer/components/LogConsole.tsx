import { useEffect, useRef } from 'react'
import type { AutomationLogEntry } from '../../shared/types'

interface LogConsoleProps {
  logs: AutomationLogEntry[]
  onClear: () => void
}

const LEVEL_COLOR: Record<AutomationLogEntry['level'], string> = {
  info: 'text-slate-200',
  success: 'text-emerald-300',
  warn: 'text-amber-300',
  error: 'text-red-300'
}

export function LogConsole({ logs, onClear }: LogConsoleProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (logs.length > 0 && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight
    }
  }, [logs.length])

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-bold text-slate-800">3. บันทึกการทำงาน (Live Log)</h2>
        <button
          type="button"
          onClick={onClear}
          className="text-xs text-slate-500 hover:text-slate-800"
        >
          ล้าง Log
        </button>
      </div>

      <div
        ref={containerRef}
        className="h-44 overflow-auto rounded-md bg-slate-900 p-3 font-mono text-xs leading-relaxed"
      >
        {logs.length === 0 ? (
          <p className="text-slate-500">ยังไม่มีบันทึกการทำงาน...</p>
        ) : (
          logs.map((entry) => {
            const time = new Date(entry.timestamp).toLocaleTimeString('th-TH', { hour12: false })
            const rowTag = entry.rowNumber ? `[แถว ${entry.rowNumber}] ` : ''
            return (
              <div key={entry.id} className={LEVEL_COLOR[entry.level]}>
                <span className="text-slate-500">{time}</span> {rowTag}
                {entry.message}
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
