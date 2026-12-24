import type { CameraScanSettings, NormalizedRect } from '../../shared/types'

export interface PreprocessedRoi {
  /** Data URL of the preprocessed black-and-white/high-contrast crop for OCR & review. */
  previewDataUrl: string
  /** Data URL of the raw color crop for quick visual comparison. */
  rawDataUrl: string
  width: number
  height: number
}

export interface CapturedRoiPair {
  reportRef: PreprocessedRoi
  payeeName: PreprocessedRoi
}

/**
 * Captures the current `<video>` frame onto an offscreen canvas at native resolution.
 */
export function captureVideoFrame(video: HTMLVideoElement): HTMLCanvasElement {
  const width = video.videoWidth || 1280
  const height = video.videoHeight || 720
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('ไม่สามารถสร้าง Canvas 2D Context ได้')
  }
  ctx.drawImage(video, 0, 0, width, height)
  return canvas
}

/**
 * Captures a frame from `<video>` and crops + preprocesses both ROI regions.
 */
export function captureAndPreprocessRois(
  video: HTMLVideoElement,
  settings: CameraScanSettings
): CapturedRoiPair {
  const frameCanvas = captureVideoFrame(video)
  return {
    reportRef: cropAndPreprocessRect(frameCanvas, settings.reportRefRoi, settings.thresholdOffset, {
      dilate: true,
      trimWhitespace: true
    }),
    payeeName: cropAndPreprocessRect(frameCanvas, settings.payeeNameRoi, settings.thresholdOffset, {
      dilate: false,
      trimWhitespace: true
    })
  }
}

export interface PreprocessOptions {
  /** Thicken dark strokes by 1px to bridge gaps in thin handwritten pen strokes. */
  dilate?: boolean
  /** Trim excess blank white margins around ink and add clean 20px padding. */
  trimWhitespace?: boolean
}

/**
 * Crops a normalized rectangle from `sourceCanvas` and applies grayscale + contrast stretch
 * + adaptive thresholding so Thai/digit OCR is resilient to shadows and paper tint.
 */
export function cropAndPreprocessRect(
  sourceCanvas: HTMLCanvasElement,
  rect: NormalizedRect,
  thresholdOffset = 0,
  options: PreprocessOptions = {}
): PreprocessedRoi {
  const sx = Math.max(0, Math.round(rect.x * sourceCanvas.width))
  const sy = Math.max(0, Math.round(rect.y * sourceCanvas.height))
  const sw = Math.max(8, Math.min(sourceCanvas.width - sx, Math.round(rect.width * sourceCanvas.width)))
  const sh = Math.max(8, Math.min(sourceCanvas.height - sy, Math.round(rect.height * sourceCanvas.height)))

  // Upscale small crops (2x up to 1600px wide) to help Tesseract on small fonts/handwriting.
  const scale = sw < 800 ? 2 : 1
  const outW = sw * scale
  const outH = sh * scale

  const rawCanvas = document.createElement('canvas')
  rawCanvas.width = sw
  rawCanvas.height = sh
  const rawCtx = rawCanvas.getContext('2d')
  if (!rawCtx) throw new Error('ไม่สามารถสร้าง Canvas 2D Context ได้')
  rawCtx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh)
  const rawDataUrl = rawCanvas.toDataURL('image/png')

  const procCanvas = document.createElement('canvas')
  procCanvas.width = outW
  procCanvas.height = outH
  const procCtx = procCanvas.getContext('2d')
  if (!procCtx) throw new Error('ไม่สามารถสร้าง Canvas 2D Context ได้')
  procCtx.imageSmoothingEnabled = true
  procCtx.imageSmoothingQuality = 'high'
  procCtx.drawImage(rawCanvas, 0, 0, outW, outH)

  const imgData = procCtx.getImageData(0, 0, outW, outH)
  applyAdaptiveThreshold(imgData.data, outW, outH, thresholdOffset)
  if (options.dilate) {
    dilateDarkPixels(imgData.data, outW, outH)
  }
  procCtx.putImageData(imgData, 0, 0)

  const finalCanvas = options.trimWhitespace
    ? trimAndPadCanvas(procCanvas, imgData.data, outW, outH, 20)
    : procCanvas

  return {
    previewDataUrl: finalCanvas.toDataURL('image/png'),
    rawDataUrl,
    width: finalCanvas.width,
    height: finalCanvas.height
  }
}

/**
 * In-place grayscale + Otsu-guided global/local hybrid thresholding.
 * Dark text becomes pure black (0) and paper background becomes pure white (255).
 */
export function applyAdaptiveThreshold(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  thresholdOffset = 0
): void {
  const totalPixels = width * height
  const gray = new Uint8Array(totalPixels)
  const histogram = new Uint32Array(256)

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])
    gray[p] = lum
    histogram[lum]++
  }

  // Compute Otsu threshold as baseline.
  let sum = 0
  for (let t = 0; t < 256; t++) sum += t * histogram[t]

  let sumB = 0
  let wB = 0
  let maxVariance = -1
  let otsuThreshold = 128

  for (let t = 0; t < 256; t++) {
    wB += histogram[t]
    if (wB === 0) continue
    const wF = totalPixels - wB
    if (wF === 0) break

    sumB += t * histogram[t]
    const mB = sumB / wB
    const mF = (sum - sumB) / wF
    const variance = wB * wF * (mB - mF) * (mB - mF)
    if (variance > maxVariance) {
      maxVariance = variance
      otsuThreshold = t
    }
  }

  const cutoff = Math.max(20, Math.min(235, otsuThreshold + thresholdOffset))

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const val = gray[p] < cutoff ? 0 : 255
    data[i] = val
    data[i + 1] = val
    data[i + 2] = val
    data[i + 3] = 255
  }
}

/**
 * Expands dark (0) pixels by 1px (4-connected) to thicken thin handwritten strokes.
 */
function dilateDarkPixels(data: Uint8ClampedArray, width: number, height: number): void {
  const isDark = new Uint8Array(width * height)
  for (let p = 0, i = 0; p < isDark.length; p++, i += 4) {
    isDark[p] = data[i] < 128 ? 1 : 0
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x
      if (isDark[p]) continue
      const hasDarkNeighbor =
        (x > 0 && isDark[p - 1]) ||
        (x < width - 1 && isDark[p + 1]) ||
        (y > 0 && isDark[p - width]) ||
        (y < height - 1 && isDark[p + width])
      if (hasDarkNeighbor) {
        const i = p * 4
        data[i] = 0
        data[i + 1] = 0
        data[i + 2] = 0
      }
    }
  }
}

/**
 * Trims excess white margins around dark ink pixels and adds uniform white padding.
 */
function trimAndPadCanvas(
  source: HTMLCanvasElement,
  data: Uint8ClampedArray,
  width: number,
  height: number,
  padding: number
): HTMLCanvasElement {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (data[i] < 128) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return source
  }

  const inkW = maxX - minX + 1
  const inkH = maxY - minY + 1
  const padded = document.createElement('canvas')
  padded.width = inkW + padding * 2
  padded.height = inkH + padding * 2
  const ctx = padded.getContext('2d')
  if (!ctx) return source

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, padded.width, padded.height)
  ctx.drawImage(source, minX, minY, inkW, inkH, padding, padding, inkW, inkH)
  return padded
}
