import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { AppSettings, CimsSelectors } from '../../shared/types'

export const DEFAULT_SETTINGS: AppSettings = {
  mode: 'mock',
  cimsUrl: 'http://tbmcserver/cims/ffn0620.php',
  mockPort: 4567,
  browserChannel: 'chrome',
  browserExecutablePath: '',
  fixedValues: {
    moneyType: 'เงินกลาง',
    refPrefix: 'ค',
    ordererId1: '00001',
    payerId: '00041',
    paymentMethod: 'โอนเงินเข้าบัญชี',
    bankAccountNo: 'nktb',
    bankCode: '5'
  },
  stepDelayMs: 300,
  timeouts: {
    navigationMs: 30_000,
    elementMs: 10_000,
    loadingMs: 30_000,
    popupMs: 15_000
  },
  refMismatchPolicy: 'stop-queue',
  cameraScan: {
    deviceId: '',
    outerGuide: { x: 0.05, y: 0.12, width: 0.9, height: 0.24 },
    reportRefRoi: { x: 0.08, y: 0.15, width: 0.28, height: 0.18 },
    payeeNameRoi: { x: 0.4, y: 0.15, width: 0.52, height: 0.18 },
    thresholdOffset: 0
  }
}

export interface ConfigServiceOptions {
  /** Path of the bundled read-only `selectors.default.json`. */
  defaultSelectorsPath: string
  /** Writable directory for user overrides (Electron `userData`). */
  userDataDir: string
}

/**
 * Loads and persists user settings and DOM selector overrides.
 * Defaults are never modified; user changes are stored under `userDataDir`.
 */
export class ConfigService {
  private readonly settingsPath: string
  private readonly selectorsPath: string

  constructor(private readonly options: ConfigServiceOptions) {
    this.settingsPath = join(options.userDataDir, 'settings.json')
    this.selectorsPath = join(options.userDataDir, 'selectors.json')
  }

  // -- Settings -------------------------------------------------------------

  async getSettings(): Promise<AppSettings> {
    const stored = await readJsonIfExists<Partial<AppSettings>>(this.settingsPath)
    return mergeSettings(stored ?? {})
  }

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    const merged = mergeSettings(settings)
    validateSettings(merged)
    await writeJson(this.settingsPath, merged)
    return merged
  }

  async resetSettings(): Promise<AppSettings> {
    await rm(this.settingsPath, { force: true })
    return structuredClone(DEFAULT_SETTINGS)
  }

  // -- Selectors ------------------------------------------------------------

  async getDefaultSelectors(): Promise<CimsSelectors> {
    const defaults = await readJsonIfExists<CimsSelectors>(this.options.defaultSelectorsPath)
    if (!defaults) {
      throw new Error(`ไม่พบไฟล์ Selector เริ่มต้น: ${this.options.defaultSelectorsPath}`)
    }
    validateSelectors(defaults, defaults)
    return defaults
  }

  async getSelectors(): Promise<CimsSelectors> {
    const defaults = await this.getDefaultSelectors()
    const stored = await readJsonIfExists<Partial<CimsSelectors>>(this.selectorsPath)
    return stored ? mergeSelectors(defaults, stored) : defaults
  }

  async saveSelectors(selectors: CimsSelectors): Promise<CimsSelectors> {
    const defaults = await this.getDefaultSelectors()
    const merged = mergeSelectors(defaults, selectors)
    validateSelectors(merged, defaults)
    await writeJson(this.selectorsPath, merged)
    return merged
  }

  async resetSelectors(): Promise<CimsSelectors> {
    await rm(this.selectorsPath, { force: true })
    return this.getDefaultSelectors()
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function readJsonIfExists<T>(filePath: string): Promise<T | null> {
  if (!existsSync(filePath)) return null
  const raw = await readFile(filePath, 'utf-8')
  try {
    return JSON.parse(raw) as T
  } catch (error) {
    throw new Error(`ไฟล์ JSON ไม่ถูกต้อง: ${filePath} (${(error as Error).message})`)
  }
}

async function writeJson(filePath: string, data: unknown): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf-8')
}

function mergeSettings(partial: Partial<AppSettings>): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...partial,
    fixedValues: { ...DEFAULT_SETTINGS.fixedValues, ...partial.fixedValues },
    timeouts: { ...DEFAULT_SETTINGS.timeouts, ...partial.timeouts },
    cameraScan: {
      ...DEFAULT_SETTINGS.cameraScan,
      ...partial.cameraScan,
      outerGuide: {
        ...DEFAULT_SETTINGS.cameraScan.outerGuide,
        ...partial.cameraScan?.outerGuide
      },
      reportRefRoi: {
        ...DEFAULT_SETTINGS.cameraScan.reportRefRoi,
        ...partial.cameraScan?.reportRefRoi
      },
      payeeNameRoi: {
        ...DEFAULT_SETTINGS.cameraScan.payeeNameRoi,
        ...partial.cameraScan?.payeeNameRoi
      }
    }
  }
}

function mergeSelectors(defaults: CimsSelectors, partial: Partial<CimsSelectors>): CimsSelectors {
  return {
    version: partial.version ?? defaults.version,
    common: { ...defaults.common, ...partial.common },
    paymentPage: { ...defaults.paymentPage, ...partial.paymentPage },
    payeePage: { ...defaults.payeePage, ...partial.payeePage }
  }
}

function validateSettings(settings: AppSettings): void {
  const errors: string[] = []
  if (settings.mode !== 'cims' && settings.mode !== 'mock') errors.push('mode ต้องเป็น cims หรือ mock')
  if (settings.browserChannel !== 'chrome' && settings.browserChannel !== 'msedge') {
    errors.push('browserChannel ต้องเป็น chrome หรือ msedge')
  }
  if (settings.refMismatchPolicy !== 'stop-queue' && settings.refMismatchPolicy !== 'fail-row') {
    errors.push('refMismatchPolicy ต้องเป็น stop-queue หรือ fail-row')
  }
  if (settings.mode === 'cims' && !isHttpUrl(settings.cimsUrl)) errors.push('cimsUrl ต้องเป็น URL http(s) ที่ถูกต้อง')
  if (!Number.isInteger(settings.mockPort) || settings.mockPort < 1 || settings.mockPort > 65535) {
    errors.push('mockPort ต้องอยู่ระหว่าง 1-65535')
  }
  if (!isNonNegativeNumber(settings.stepDelayMs)) errors.push('stepDelayMs ต้องเป็นตัวเลขไม่ติดลบ')
  for (const [key, value] of Object.entries(settings.timeouts)) {
    if (!isNonNegativeNumber(value) || value === 0) errors.push(`timeouts.${key} ต้องเป็นตัวเลขมากกว่า 0`)
  }
  for (const [key, value] of Object.entries(settings.fixedValues)) {
    if (typeof value !== 'string' || value.trim() === '') errors.push(`fixedValues.${key} ต้องไม่ว่าง`)
  }
  const { cameraScan } = settings
  for (const rectKey of ['outerGuide', 'reportRefRoi', 'payeeNameRoi'] as const) {
    const rect = cameraScan[rectKey]
    if (
      !isUnitNumber(rect.x) ||
      !isUnitNumber(rect.y) ||
      !isUnitNumber(rect.width) ||
      !isUnitNumber(rect.height) ||
      rect.width <= 0 ||
      rect.height <= 0
    ) {
      errors.push(`cameraScan.${rectKey} ต้องมีพิกัดอยู่ในช่วง 0..1`)
    }
  }
  if (
    typeof cameraScan.thresholdOffset !== 'number' ||
    !Number.isFinite(cameraScan.thresholdOffset) ||
    cameraScan.thresholdOffset < -100 ||
    cameraScan.thresholdOffset > 100
  ) {
    errors.push('cameraScan.thresholdOffset ต้องอยู่ระหว่าง -100 ถึง 100')
  }
  if (errors.length > 0) throw new Error(`การตั้งค่าไม่ถูกต้อง: ${errors.join(', ')}`)
}

function validateSelectors(selectors: CimsSelectors, reference: CimsSelectors): void {
  const errors: string[] = []
  for (const group of ['common', 'paymentPage', 'payeePage'] as const) {
    const refGroup = reference[group] as unknown as Record<string, unknown>
    const target = (selectors[group] ?? {}) as unknown as Record<string, unknown>
    for (const key of Object.keys(refGroup)) {
      const value = target[key]
      if (typeof value !== 'string' || value.trim() === '') errors.push(`${group}.${key}`)
    }
  }
  if (errors.length > 0) throw new Error(`Selector ต้องไม่ว่าง: ${errors.join(', ')}`)
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isUnitNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}
