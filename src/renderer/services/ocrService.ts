import { createWorker, PSM, type Worker } from 'tesseract.js'

export interface OcrScanResult {
  reportRefNo: string
  rawReportRefText: string
  payeeText: string
  durationMs: number
}

const OFFLINE_WORKER_OPTIONS = {
  workerPath: 'local-ocr://ocr/worker.min.js',
  corePath: 'local-ocr://ocr/',
  langPath: 'local-ocr://tessdata',
  gzip: false
} as const

let digitWorkerPromise: Promise<Worker> | null = null
let thaiWorkerPromise: Promise<Worker> | null = null

async function getDigitWorker(): Promise<Worker> {
  if (!digitWorkerPromise) {
    digitWorkerPromise = (async () => {
      const worker = await createWorker('eng', 1, OFFLINE_WORKER_OPTIONS)
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789',
        tessedit_pageseg_mode: PSM.SINGLE_LINE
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
      const worker = await createWorker('tha', 1, OFFLINE_WORKER_OPTIONS)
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
  const reportRefNo = rawReportRefText.replace(/\D+/g, '')
  const payeeText = thaiRes.data.text.replace(/\s+/g, ' ').trim()

  return {
    reportRefNo,
    rawReportRefText,
    payeeText,
    durationMs: Math.round(performance.now() - started)
  }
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
