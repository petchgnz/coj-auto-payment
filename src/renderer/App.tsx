import { useEffect, useState } from 'react'
import type { AppInfo, AppSettings, CimsSelectors } from '../shared/types'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; info: AppInfo; ping: string; settings: AppSettings; selectors: CimsSelectors }

/** Planned sections, implemented in later sessions (docs/software-planning.md §4). */
const UPCOMING_SECTIONS = [
  { title: 'การเชื่อมต่อ CIMS / Mock', session: 'Session 2 & 4' },
  { title: 'นำเข้าไฟล์ .xlsx และ Preview', session: 'Session 3 & 5' },
  { title: 'ควบคุมการทำงานและ Log', session: 'Session 4 & 5' },
  { title: 'ตั้งค่าและ Selector', session: 'Session 5' }
]

export default function App(): React.JSX.Element {
  const [state, setState] = useState<LoadState>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    Promise.all([
      window.api.getAppInfo(),
      window.api.ping(),
      window.api.settings.get(),
      window.api.selectors.get()
    ])
      .then(([info, ping, settings, selectors]) => {
        if (!cancelled) setState({ status: 'ready', info, ping, settings, selectors })
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({ status: 'error', message: error instanceof Error ? error.message : String(error) })
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="flex h-full flex-col bg-slate-100 text-slate-800">
      <header className="bg-[#1e3a5f] px-6 py-4 text-white shadow">
        <h1 className="text-lg font-bold">CIMS Payment-List Automation</h1>
        <p className="text-sm text-slate-200">ระบบช่วยทำรายการสั่งจ่ายเงิน (ffn0620 / ffn0421) จากไฟล์ .xlsx</p>
      </header>

      <main className="flex-1 space-y-4 overflow-auto p-6">
        {state.status === 'loading' && <p className="text-slate-500">กำลังโหลดข้อมูล...</p>}

        {state.status === 'error' && (
          <div role="alert" className="rounded border border-red-300 bg-red-50 p-4 text-red-700">
            เกิดข้อผิดพลาดในการเชื่อมต่อกับระบบหลัก: {state.message}
          </div>
        )}

        {state.status === 'ready' && (
          <>
            <section className="rounded-lg bg-white p-4 shadow-sm">
              <h2 className="mb-2 font-semibold">สถานะระบบ</h2>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-4">
                <dt className="text-slate-500">เวอร์ชัน</dt>
                <dd>{state.info.version}</dd>
                <dt className="text-slate-500">Electron</dt>
                <dd>{state.info.electronVersion}</dd>
                <dt className="text-slate-500">IPC</dt>
                <dd className={state.ping === 'pong' ? 'text-green-700' : 'text-red-700'}>
                  {state.ping === 'pong' ? 'เชื่อมต่อแล้ว' : 'ผิดปกติ'}
                </dd>
                <dt className="text-slate-500">โหมด</dt>
                <dd>{state.settings.mode === 'mock' ? 'ทดสอบ (Mock CIMS)' : 'ระบบจริง CIMS'}</dd>
              </dl>
            </section>

            <section className="rounded-lg bg-white p-4 shadow-sm">
              <h2 className="mb-2 font-semibold">ค่าคงที่ที่ใช้ในการทำรายการ</h2>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-4">
                <dt className="text-slate-500">ประเภทเงิน</dt>
                <dd>{state.settings.fixedValues.moneyType}</dd>
                <dt className="text-slate-500">คำนำหน้าเลขที่อ้างอิง</dt>
                <dd>{state.settings.fixedValues.refPrefix}</dd>
                <dt className="text-slate-500">ประเภทการจ่ายเงิน</dt>
                <dd>{state.settings.fixedValues.paymentMethod}</dd>
                <dt className="text-slate-500">เลขบัญชี / ธนาคาร</dt>
                <dd>
                  {state.settings.fixedValues.bankAccountNo} / {state.settings.fixedValues.bankCode}
                </dd>
              </dl>
              <p className="mt-2 text-xs text-slate-500">Selector config version {state.selectors.version}</p>
            </section>

            <section className="grid gap-4 md:grid-cols-2">
              {UPCOMING_SECTIONS.map((section) => (
                <div
                  key={section.title}
                  className="rounded-lg border border-dashed border-slate-300 bg-white/60 p-4 text-sm text-slate-500"
                >
                  <p className="font-medium text-slate-700">{section.title}</p>
                  <p>จะพัฒนาใน {section.session}</p>
                </div>
              ))}
            </section>
          </>
        )}
      </main>
    </div>
  )
}
