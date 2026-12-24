import type { MasterPayeeEntry } from './types'

export interface PayeeMatchCandidate {
  entry: MasterPayeeEntry
  /** Confidence score from 0 to 100. */
  score: number
}

const THAI_PREFIX_RE = /^(?:นางสาว|น\.?\s*ส\.?|นาง|นาย|ดร\.?|ว่าที่\s*ร\.?\s*ต\.?)\s*/u

/**
 * Cleans OCR noise from a Thai payee name while preserving Thai characters and spaces.
 */
export function normalizeThaiPayeeName(raw: string): string {
  return raw
    .replace(/[|_=*~^[\]{}<>\\/"'`.,;:!?()@#$%&+\-0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Strips common Thai honorific prefixes so core first+last name matching stays resilient
 * even when OCR misreads `นางสาว` / `น.ส.` / `นาย`.
 */
export function stripThaiPrefix(normalizedName: string): string {
  return normalizedName.replace(THAI_PREFIX_RE, '').trim()
}

/**
 * Computes Levenshtein edit distance between two strings.
 */
export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length

  const prev = new Array<number>(b.length + 1)
  const curr = new Array<number>(b.length + 1)

  for (let j = 0; j <= b.length; j++) prev[j] = j

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i
    const ca = a[i - 1]
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b[j - 1] ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j]
  }

  return prev[b.length]
}

function normalizedLevenshteinSimilarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length)
  if (maxLen === 0) return 1
  return 1 - levenshteinDistance(a, b) / maxLen
}

/**
 * Computes Jaro-Winkler similarity in `[0, 1]`.
 */
export function jaroWinklerSimilarity(a: string, b: string): number {
  if (a === b) return 1
  if (a.length === 0 || b.length === 0) return 0

  const matchWindow = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1)
  const aMatched = new Array<boolean>(a.length).fill(false)
  const bMatched = new Array<boolean>(b.length).fill(false)

  let matches = 0
  for (let i = 0; i < a.length; i++) {
    const start = Math.max(0, i - matchWindow)
    const end = Math.min(b.length - 1, i + matchWindow)
    for (let j = start; j <= end; j++) {
      if (!bMatched[j] && a[i] === b[j]) {
        aMatched[i] = true
        bMatched[j] = true
        matches++
        break
      }
    }
  }

  if (matches === 0) return 0

  let transpositions = 0
  let k = 0
  for (let i = 0; i < a.length; i++) {
    if (!aMatched[i]) continue
    while (!bMatched[k]) k++
    if (a[i] !== b[k]) transpositions++
    k++
  }

  const jaro =
    (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3

  let prefix = 0
  const maxPrefix = Math.min(4, a.length, b.length)
  while (prefix < maxPrefix && a[prefix] === b[prefix]) {
    prefix++
  }

  return jaro + prefix * 0.1 * (1 - jaro)
}

/**
 * Scores `ocrText` against all entries in `masterList` and returns the top `topN` candidates.
 */
export function matchPayeeNames(
  ocrText: string,
  masterList: MasterPayeeEntry[],
  topN = 5
): PayeeMatchCandidate[] {
  const queryFull = normalizeThaiPayeeName(ocrText)
  if (!queryFull || masterList.length === 0) return []

  const queryCore = stripThaiPrefix(queryFull)
  const queryCompact = queryCore.replace(/\s+/g, '')

  const scored: PayeeMatchCandidate[] = masterList.map((entry) => {
    const targetFull = normalizeThaiPayeeName(entry.fullName)
    const targetCore = stripThaiPrefix(targetFull)
    const targetCompact = targetCore.replace(/\s+/g, '')

    const fullSim =
      0.5 * normalizedLevenshteinSimilarity(queryFull, targetFull) +
      0.5 * jaroWinklerSimilarity(queryFull, targetFull)

    const coreSim =
      queryCompact && targetCompact
        ? 0.55 * normalizedLevenshteinSimilarity(queryCompact, targetCompact) +
          0.45 * jaroWinklerSimilarity(queryCompact, targetCompact)
        : 0

    const combined = Math.max(fullSim, coreSim * 0.92 + fullSim * 0.08)
    return {
      entry,
      score: Math.round(Math.max(0, Math.min(1, combined)) * 100)
    }
  })

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, topN)
}
