import type { AppMode, AppSettings, BrowserConnectionStatus } from '../../shared/types'

interface ConnectionBarProps {
  settings: AppSettings
  browserStatus: BrowserConnectionStatus
  busy: boolean
  disabled: boolean
  onModeChange: (mode: AppMode) => void
  onCimsUrlChange: (url: string) => void
  onLaunchBrowser: () => void
  onCloseBrowser: () => void
  onOpenSettings: () => void
}

export function ConnectionBar({
  settings,
  browserStatus,
  busy,
  disabled,
  onModeChange,
  onCimsUrlChange,
  onLaunchBrowser,
  onCloseBrowser,
  onOpenSettings
}: ConnectionBarProps): React.JSX.Element {
  const isConnected = browserStatus.state === 'connected'
  const isConnecting = browserStatus.state === 'connecting' || busy

  const badgeClass = isConnected
    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
    : isConnecting
      ? 'bg-amber-100 text-amber-800 border-amber-300'
      : 'bg-slate-100 text-slate-600 border-slate-300'

  const badgeText = isConnected
    ? 'เชื่อมต่อ Chrome แล้ว'
    : isConnecting
      ? 'กำลังเปิด Chrome...'
      : 'ยังไม่เชื่อมต่อ'

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5 text-sm">
            <button
              type="button"
              disabled={disabled || isConnected}
              onClick={() => onModeChange('mock')}
              className={`rounded px-3 py-1 font-medium transition ${
                settings.mode === 'mock'
                  ? 'bg-[#1e3a5f] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              } disabled:opacity-60`}
            >
              โหมดทดสอบ (Mock CIMS)
            </button>
            <button
              type="button"
              disabled={disabled || isConnected}
              onClick={() => onModeChange('cims')}
              className={`rounded px-3 py-1 font-medium transition ${
                settings.mode === 'cims'
                  ? 'bg-[#1e3a5f] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              } disabled:opacity-60`}
            >
              ระบบจริง CIMS
            </button>
          </div>

          {settings.mode === 'cims' ? (
            <input
              type="text"
              value={settings.cimsUrl}
              disabled={disabled || isConnected}
              onChange={(e) => onCimsUrlChange(e.target.value)}
              placeholder="http://tbmcserver/cims/ffn0620.php"
              className="w-72 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-[#1e3a5f] focus:outline-none disabled:bg-slate-100"
            />
          ) : (
            <span className="text-xs text-slate-500">
              Mock URL: http://127.0.0.1:{settings.mockPort}/cims/ffn0620.php
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full border px-3 py-1 text-xs font-medium ${badgeClass}`}>
            {badgeText}
          </span>

          {!isConnected ? (
            <button
              type="button"
              disabled={disabled || isConnecting}
              onClick={onLaunchBrowser}
              className="rounded-md bg-[#1e3a5f] px-4 py-1.5 text-sm font-medium text-white hover:bg-[#162d4a] disabled:opacity-50"
            >
              {isConnecting ? 'กำลังเปิด...' : 'เปิด Chrome เพื่อ Login'}
            </button>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={onCloseBrowser}
              className="rounded-md border border-red-300 bg-red-50 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
            >
              ปิด Chrome
            </button>
          )}

          <button
            type="button"
            disabled={disabled}
            onClick={onOpenSettings}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            ตั้งค่า / Selectors
          </button>
        </div>
      </div>

      {isConnected && (
        <p
          className={`mt-2 rounded px-3 py-1.5 text-xs ${
            browserStatus.workPageUrl
              ? 'bg-emerald-50 text-emerald-700'
              : 'bg-amber-50 text-amber-800'
          }`}
        >
          {browserStatus.workPageUrl
            ? `✓ พบหน้าสั่งจ่ายแล้ว: ${browserStatus.workPageUrl}`
            : '⚠ ยังไม่พบหน้าสั่งจ่าย (ffn0620) — กรุณา Login แล้วกดเมนูสั่งจ่ายในหน้าต่าง Chrome ก่อนกดเริ่มทำงาน'}
        </p>
      )}

      {browserStatus.errorMessage && (
        <p className="mt-2 rounded bg-red-50 px-3 py-1.5 text-xs text-red-700">
          {browserStatus.errorMessage}
        </p>
      )}
    </section>
  )
}
