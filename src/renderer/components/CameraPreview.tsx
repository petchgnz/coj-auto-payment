import { useCallback, useEffect, useRef, useState } from 'react'
import type { CameraScanSettings, NormalizedRect } from '../../shared/types'

type RoiKey = 'outerGuide' | 'reportRefRoi' | 'payeeNameRoi'

interface DragState {
  key: RoiKey
  mode: 'move' | 'resize'
  startX: number
  startY: number
  initialRect: NormalizedRect
}

interface CameraPreviewProps {
  settings: CameraScanSettings
  videoRef: React.RefObject<HTMLVideoElement | null>
  disabled?: boolean
  onChangeSettings: (next: CameraScanSettings) => void
  onCameraReadyChange?: (ready: boolean) => void
}

const DEFAULT_CAMERA_ROI: Pick<
  CameraScanSettings,
  'outerGuide' | 'reportRefRoi' | 'payeeNameRoi' | 'thresholdOffset'
> = {
  outerGuide: { x: 0.05, y: 0.12, width: 0.9, height: 0.24 },
  reportRefRoi: { x: 0.08, y: 0.15, width: 0.28, height: 0.18 },
  payeeNameRoi: { x: 0.4, y: 0.15, width: 0.52, height: 0.18 },
  thresholdOffset: 0
}

const ROI_META: Record<
  RoiKey,
  { label: string; borderCls: string; bgCls: string; badgeCls: string }
> = {
  outerGuide: {
    label: 'กรอบนำแนวแถบเอกสาร',
    borderCls: 'border-dashed border-amber-300/90',
    bgCls: 'bg-amber-400/5',
    badgeCls: 'bg-amber-500/90 text-slate-950'
  },
  reportRefRoi: {
    label: '1. เลขที่อ้างอิงใบรายงาน (0-9)',
    borderCls: 'border-2 border-cyan-400',
    bgCls: 'bg-cyan-400/10',
    badgeCls: 'bg-cyan-500 text-slate-950'
  },
  payeeNameRoi: {
    label: '2. ชื่อ-สกุลผู้รับเงิน (ไทย)',
    borderCls: 'border-2 border-emerald-400',
    bgCls: 'bg-emerald-400/10',
    badgeCls: 'bg-emerald-500 text-slate-950'
  }
}

function clampRect(rect: NormalizedRect): NormalizedRect {
  const width = Math.max(0.06, Math.min(1, rect.width))
  const height = Math.max(0.05, Math.min(1, rect.height))
  const x = Math.max(0, Math.min(1 - width, rect.x))
  const y = Math.max(0, Math.min(1 - height, rect.y))
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    width: Number(width.toFixed(4)),
    height: Number(height.toFixed(4))
  }
}

export function CameraPreview({
  settings,
  videoRef,
  disabled = false,
  onChangeSettings,
  onCameraReadyChange
}: CameraPreviewProps): React.JSX.Element {
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [resolutionText, setResolutionText] = useState<string>('')
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [cameraEnabled, setCameraEnabled] = useState(true)
  const [localSettings, setLocalSettings] = useState<CameraScanSettings>(settings)
  const dragRef = useRef<DragState | null>(null)

  useEffect(() => {
    setLocalSettings(settings)
  }, [settings])

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return
    const all = await navigator.mediaDevices.enumerateDevices()
    setDevices(all.filter((d) => d.kind === 'videoinput'))
  }, [])

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop()
      }
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    setResolutionText('')
    onCameraReadyChange?.(false)
  }, [onCameraReadyChange, videoRef])

  useEffect(() => {
    if (!cameraEnabled) {
      stopStream()
      return
    }

    let cancelled = false
    setCameraError(null)

    const startCamera = async (): Promise<void> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('เบราว์เซอร์/ระบบไม่รองรับการเปิดกล้อง (getUserMedia)')
        onCameraReadyChange?.(false)
        return
      }

      stopStream()
      try {
        const videoConstraints: MediaTrackConstraints = {
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        }
        if (settings.deviceId) {
          videoConstraints.deviceId = { exact: settings.deviceId }
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false
        })

        if (cancelled) {
          for (const track of stream.getTracks()) track.stop()
          return
        }

        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play().catch(() => undefined)
        }

        await refreshDevices()
        onCameraReadyChange?.(true)
      } catch (err) {
        if (cancelled) return
        const msg = err instanceof Error ? err.message : String(err)
        setCameraError(`ไม่สามารถเปิดกล้องได้: ${msg}`)
        onCameraReadyChange?.(false)
      }
    }

    void startCamera()

    const handleDeviceChange = (): void => {
      void refreshDevices()
    }
    navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange)

    return () => {
      cancelled = true
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange)
      stopStream()
    }
  }, [cameraEnabled, settings.deviceId, refreshDevices, stopStream, videoRef, onCameraReadyChange])

  const handlePointerDown = (
    e: React.PointerEvent,
    key: RoiKey,
    mode: 'move' | 'resize'
  ): void => {
    if (disabled) return
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    dragRef.current = {
      key,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      initialRect: localSettings[key]
    }
  }

  const handlePointerMove = (e: React.PointerEvent): void => {
    const drag = dragRef.current
    const container = overlayRef.current
    if (!drag || !container) return

    const bounds = container.getBoundingClientRect()
    if (bounds.width <= 0 || bounds.height <= 0) return

    const dx = (e.clientX - drag.startX) / bounds.width
    const dy = (e.clientY - drag.startY) / bounds.height

    const nextRect =
      drag.mode === 'move'
        ? clampRect({
            ...drag.initialRect,
            x: drag.initialRect.x + dx,
            y: drag.initialRect.y + dy
          })
        : clampRect({
            ...drag.initialRect,
            width: drag.initialRect.width + dx,
            height: drag.initialRect.height + dy
          })

    setLocalSettings((prev) => ({ ...prev, [drag.key]: nextRect }))
  }

  const handlePointerUp = (): void => {
    if (!dragRef.current) return
    dragRef.current = null
    onChangeSettings(localSettings)
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <label className="font-medium text-slate-700" htmlFor="camera-device-select">
            กล้อง:
          </label>
          <select
            id="camera-device-select"
            disabled={disabled}
            value={settings.deviceId}
            onChange={(e) => onChangeSettings({ ...localSettings, deviceId: e.target.value })}
            className="max-w-xs rounded border border-slate-300 bg-white px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
          >
            <option value="">กล้องเริ่มต้นของระบบ</option>
            {devices.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `กล้อง #${i + 1}`}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setCameraEnabled((v) => !v)}
            className={`rounded border px-2.5 py-1 font-medium ${
              cameraEnabled
                ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                : 'border-emerald-500 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
            }`}
          >
            {cameraEnabled ? 'พักกล้อง' : 'เปิดกล้อง'}
          </button>

          {resolutionText && (
            <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
              {resolutionText}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-slate-600">
            <span>ความเข้มขาว-ดำ:</span>
            <input
              type="range"
              min={-60}
              max={60}
              step={5}
              disabled={disabled}
              value={localSettings.thresholdOffset}
              onChange={(e) => {
                const next = { ...localSettings, thresholdOffset: Number(e.target.value) }
                setLocalSettings(next)
                onChangeSettings(next)
              }}
              className="w-24"
            />
            <span className="w-7 text-right font-mono text-[11px]">
              {localSettings.thresholdOffset}
            </span>
          </label>

          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              const next = { ...localSettings, ...DEFAULT_CAMERA_ROI }
              setLocalSettings(next)
              onChangeSettings(next)
            }}
            className="rounded border border-slate-300 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            รีเซ็ตกรอบ ROI
          </button>
        </div>
      </div>

      <div
        ref={overlayRef}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="relative aspect-video w-full overflow-hidden rounded-lg border border-slate-300 bg-slate-950 select-none"
      >
        <video
          ref={videoRef}
          playsInline
          muted
          onLoadedMetadata={() => {
            if (videoRef.current) {
              setResolutionText(
                `${videoRef.current.videoWidth}×${videoRef.current.videoHeight}`
              )
            }
          }}
          className="h-full w-full object-contain"
        />

        {cameraError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/90 p-4 text-center text-xs text-red-300">
            <p className="font-semibold">{cameraError}</p>
            <p className="mt-1 text-slate-400">
              ตรวจสอบการเชื่อมต่อสาย USB (Iriun Webcam) หรือสิทธิ์การใช้กล้องของ Windows
            </p>
          </div>
        )}

        {!cameraEnabled && !cameraError && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-900/80 text-xs text-slate-300">
            พักการแสดงผลกล้องชั่วคราว
          </div>
        )}

        {/* Interactive ROI Boxes */}
        {(['outerGuide', 'reportRefRoi', 'payeeNameRoi'] as const).map((key) => {
          const rect = localSettings[key]
          const meta = ROI_META[key]
          return (
            <div
              key={key}
              onPointerDown={(e) => handlePointerDown(e, key, 'move')}
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.width * 100}%`,
                height: `${rect.height * 100}%`
              }}
              className={`absolute cursor-move ${meta.borderCls} ${meta.bgCls}`}
            >
              <span
                className={`pointer-events-none absolute -top-5 left-0 rounded px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap shadow ${meta.badgeCls}`}
              >
                {meta.label}
              </span>
              <div
                onPointerDown={(e) => handlePointerDown(e, key, 'resize')}
                title="ลากเพื่อปรับขนาด"
                className="absolute right-0 bottom-0 h-3.5 w-3.5 cursor-nwse-resize rounded-tl bg-white/90 shadow"
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}
