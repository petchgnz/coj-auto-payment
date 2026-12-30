import { createWorker, PSM, type Worker } from 'tesseract.js'

export interface OcrScanResult {
  reportRefNo: string
  rawReportRefText: string
  payeeText: string
  durationMs: number
}

const BASE_OFFLINE_OPTIONS = {
  corePath: 'local-ocr://ocr/tesseract-core-simd-lstm.wasm.js',
  langPath: 'local-ocr://tessdata',
  gzip: false,
  workerBlobURL: false
} as const

let workerBlobUrlPromise: Promise<string> | null = null
let digitWorkerPromise: Promise<Worker> | null = null
let thaiWorkerPromise: Promise<Worker> | null = null

/**
 * Fetches `worker.min.js` from the offline `local-ocr://` protocol and wraps it in a
 * same-origin `blob:` URL so Chromium allows `new Worker(...)` from `http://` or `file://`.
 */
async function getWorkerBlobUrl(): Promise<string> {
  if (!workerBlobUrlPromise) {
    workerBlobUrlPromise = (async () => {
      const response = await fetch('local-ocr://ocr/worker.min.js')
      if (!response.ok) {
        throw new Error(`โหลดไฟล์ OCR worker ไม่สำเร็จ (HTTP ${response.status})`)
      }
      const scriptText = await response.text()
      const blob = new Blob([scriptText], { type: 'application/javascript' })
      return URL.createObjectURL(blob)
    })().catch((err) => {
      workerBlobUrlPromise = null
      throw err
    })
  }
  return workerBlobUrlPromise
}

async function getDigitWorker(): Promise<Worker> {
  if (!digitWorkerPromise) {
    digitWorkerPromise = (async () => {
      const workerPath = await getWorkerBlobUrl()
      const worker = await createWorker('eng', 1, {
        ...BASE_OFFLINE_OPTIONS,
        workerPath
      })
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789/ Il|',
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
        user_defined_dpi: '300'
      })
      return worker
    })().catch((err) => {
      digitWorkerPromise = null
      throw err
    })
  }
  return digitWorkerPromise
}

async function getThaiWorker(): Promise<Worker> {
  if (!thaiWorkerPromise) {
    thaiWorkerPromise = (async () => {
      const workerPath = await getWorkerBlobUrl()
      const worker = await createWorker('tha', 1, {
        ...BASE_OFFLINE_OPTIONS,
        workerPath
      })
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK
      })
      return worker
    })().catch((err) => {
      thaiWorkerPromise = null
      throw err
    })
  }
  return thaiWorkerPromise
}

/**
 * Runs 2-pass local offline OCR on the two cropped ROI images:
 * - Pass 1: digits-only (`eng` + `0123456789` whitelist) for `เลขที่อ้างอิงใบรายงาน`
 * - Pass 2: Thai text (`tha`) for `ชื่อ-สกุลผู้รับเงิน`
 */
export async function recognizeRoiPair(
  reportRefImageUrl: string,
  payeeNameImageUrl: string
): Promise<OcrScanResult> {
  const started = performance.now()
  const [digitWorker, thaiWorker] = await Promise.all([getDigitWorker(), getThaiWorker()])

  const [digitRes, thaiRes] = await Promise.all([
    digitWorker.recognize(reportRefImageUrl),
    thaiWorker.recognize(payeeNameImageUrl)
  ])

  const rawReportRefText = digitRes.data.text.trim()
  const reportRefNo = extractReportRefNo(rawReportRefText)
  const payeeText = thaiRes.data.text.replace(/\s+/g, ' ').trim()

  return {
    reportRefNo,
    rawReportRefText,
    payeeText,
    durationMs: Math.round(performance.now() - started)
  }
}

/**
 * Extracts only the report reference digits before `/` (e.g. `1257 / 2569` -> `1257`),
 * or before a space-separated trailing BE year (`1257 2569` -> `1257`).
 */
export function extractReportRefNo(rawText: string): string {
  const beforeSlash = rawText.split('/')[0]?.trim() ?? ''
  const spaceBeforeYear = beforeSlash.match(/^([0-9Il|]+)\s+25\d{2}$/)
  const target = spaceBeforeYear ? spaceBeforeYear[1] : beforeSlash
  return target.replace(/[Il|]/g, '1').replace(/\D+/g, '')
}

/**
 * Terminates cached OCR workers to release WASM memory when needed.
 */
export async function terminateOcrWorkers(): Promise<void> {
  const workers = await Promise.allSettled([
    digitWorkerPromise ?? Promise.resolve(null),
    thaiWorkerPromise ?? Promise.resolve(null)
  ])
  digitWorkerPromise = null
  thaiWorkerPromise = null

  await Promise.allSettled(
    workers
      .filter((r): r is PromiseFulfilledResult<Worker | null> => r.status === 'fulfilled')
      .map((r) => r.value?.terminate())
  )
}
