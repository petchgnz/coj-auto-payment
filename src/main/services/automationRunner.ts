import { EventEmitter } from 'node:events'
import type { Page } from 'playwright-core'
import {
  AUTOMATION_STEP_LABELS,
  type AppSettings,
  type AutomationLogEntry,
  type AutomationLogLevel,
  type CimsSelectors,
  type PaymentRow,
  type RowRunStatus,
  type RunnerState
} from '../../shared/types'

class RefMismatchError extends Error {
  constructor(
    public readonly expectedRefNo: string,
    public readonly actualRefNo: string
  ) {
    super(`เลขที่อ้างอิงไม่ตรงกัน (คาดหวัง "${expectedRefNo}" แต่ระบบรันได้ "${actualRefNo}")`)
    this.name = 'RefMismatchError'
  }
}

class StoppedByUserError extends Error {
  constructor() {
    super('หยุดการทำงานโดยผู้ใช้')
    this.name = 'StoppedByUserError'
  }
}

export interface AutomationRunConfig {
  page: Page
  settings: AppSettings
  selectors: CimsSelectors
}

/**
 * Executes the 13-step CIMS payment-list automation flow row-by-row.
 * Emits:
 *  - `state-changed`: (state: RunnerState)
 *  - `row-update`: (status: RowRunStatus)
 *  - `log`: (entry: AutomationLogEntry)
 */
export class AutomationRunner extends EventEmitter {
  private runnerState: RunnerState = 'idle'
  private paused = false
  private stopRequested = false
  private pauseResumeResolver: (() => void) | null = null
  private lastRows: PaymentRow[] = []
  private results = new Map<number, RowRunStatus>()
  private logCounter = 0

  getState(): { runnerState: RunnerState; results: RowRunStatus[] } {
    return {
      runnerState: this.runnerState,
      results: Array.from(this.results.values())
    }
  }

  private setRunnerState(next: RunnerState): void {
    this.runnerState = next
    this.emit('state-changed', next)
  }

  private updateRowStatus(status: RowRunStatus): void {
    this.results.set(status.rowNumber, { ...status })
    this.emit('row-update', { ...status })
  }

  private log(
    level: AutomationLogLevel,
    message: string,
    meta?: { rowNumber?: number; step?: number }
  ): void {
    const entry: AutomationLogEntry = {
      id: `log-${++this.logCounter}`,
      timestamp: new Date().toISOString(),
      level,
      rowNumber: meta?.rowNumber,
      step: meta?.step,
      message
    }
    this.emit('log', entry)
  }

  pause(): void {
    if (this.runnerState !== 'running') return
    this.paused = true
    this.setRunnerState('paused')
    this.log('warn', 'พักการทำงานชั่วคราว (จะหยุดรอหลังจบขั้นตอนปัจจุบัน)')
  }

  resume(): void {
    if (this.runnerState !== 'paused') return
    this.paused = false
    this.setRunnerState('running')
    this.log('info', 'ดำเนินการต่อ')
    const resolver = this.pauseResumeResolver
    this.pauseResumeResolver = null
    resolver?.()
  }

  stop(): void {
    if (this.runnerState !== 'running' && this.runnerState !== 'paused') return
    this.stopRequested = true
    this.paused = false
    this.setRunnerState('stopping')
    this.log('warn', 'กำลังหยุดการทำงาน...')
    const resolver = this.pauseResumeResolver
    this.pauseResumeResolver = null
    resolver?.()
  }

  async start(rows: PaymentRow[], config: AutomationRunConfig): Promise<RowRunStatus[]> {
    if (this.runnerState === 'running' || this.runnerState === 'paused') {
      throw new Error('ระบบกำลังทำงานอยู่ กรุณาหยุดก่อนเริ่มรอบใหม่')
    }

    this.lastRows = rows.map((r) => ({ ...r }))
    this.results.clear()
    for (const row of this.lastRows) {
      this.updateRowStatus({
        rowNumber: row.rowNumber,
        state: row.selected ? 'pending' : 'skipped',
        currentStep: 0
      })
    }

    const targets = this.lastRows.filter((r) => r.selected)
    return this.executeRows(targets, config)
  }

  async retryFailed(config: AutomationRunConfig): Promise<RowRunStatus[]> {
    if (this.runnerState === 'running' || this.runnerState === 'paused') {
      throw new Error('ระบบกำลังทำงานอยู่ กรุณาหยุดก่อนสั่งรันใหม่')
    }

    const failedRows = this.lastRows.filter(
      (r) => this.results.get(r.rowNumber)?.state === 'failed'
    )
    if (failedRows.length === 0) {
      this.log('info', 'ไม่มีรายการที่ล้มเหลวสำหรับรันซ้ำ')
      return this.getState().results
    }

    for (const row of failedRows) {
      this.updateRowStatus({
        rowNumber: row.rowNumber,
        state: 'pending',
        currentStep: 0
      })
    }

    return this.executeRows(failedRows, config)
  }

  // -------------------------------------------------------------------------
  // Execution loop
  // -------------------------------------------------------------------------

  private async executeRows(
    targets: PaymentRow[],
    config: AutomationRunConfig
  ): Promise<RowRunStatus[]> {
    this.paused = false
    this.stopRequested = false
    this.setRunnerState('running')
    this.log('info', `เริ่มทำงานทั้งหมด ${targets.length} รายการ`)

    let haltedByMismatch = false

    for (const row of targets) {
      if (this.stopRequested || haltedByMismatch) {
        this.updateRowStatus({
          rowNumber: row.rowNumber,
          state: 'skipped',
          currentStep: 0,
          errorMessage: haltedByMismatch ? 'ข้ามเนื่องจากหยุดคิวหลังพบเลขที่อ้างอิงไม่ตรงกัน' : undefined
        })
        continue
      }

      const startedAt = Date.now()
      let currentStep = 0
      let actualRefNo: string | undefined

      const onStep = async (step: number): Promise<void> => {
        await this.checkpoint()
        currentStep = step
        this.updateRowStatus({
          rowNumber: row.rowNumber,
          state: 'running',
          currentStep,
          actualRefNo
        })
        this.log('info', `ขั้นที่ ${step}/13: ${AUTOMATION_STEP_LABELS[step]}`, {
          rowNumber: row.rowNumber,
          step
        })
      }

      try {
        actualRefNo = await this.processSingleRow(row, config, onStep, (ref) => {
          actualRefNo = ref
        })

        this.updateRowStatus({
          rowNumber: row.rowNumber,
          state: 'success',
          currentStep: 13,
          actualRefNo,
          durationMs: Date.now() - startedAt
        })
        this.log(
          'success',
          `สำเร็จ (ใบรายงาน ${row.reportRefNo}, เลขที่อ้างอิง ${actualRefNo ?? '-'}, ผู้รับเงิน ${row.payeeName})`,
          { rowNumber: row.rowNumber }
        )
      } catch (error) {
        if (error instanceof StoppedByUserError) {
          this.updateRowStatus({
            rowNumber: row.rowNumber,
            state: 'skipped',
            currentStep,
            actualRefNo,
            errorMessage: error.message,
            durationMs: Date.now() - startedAt
          })
          this.log('warn', error.message, { rowNumber: row.rowNumber, step: currentStep })
          continue
        }

        if (error instanceof RefMismatchError) {
          actualRefNo = error.actualRefNo
          if (config.settings.refMismatchPolicy === 'stop-queue') {
            haltedByMismatch = true
          }
        }

        const message = error instanceof Error ? error.message : String(error)
        this.updateRowStatus({
          rowNumber: row.rowNumber,
          state: 'failed',
          currentStep,
          actualRefNo,
          errorMessage: message,
          durationMs: Date.now() - startedAt
        })
        this.log('error', `ล้มเหลวที่ขั้นที่ ${currentStep}: ${message}`, {
          rowNumber: row.rowNumber,
          step: currentStep
        })
      }
    }

    this.setRunnerState('completed')
    this.log('info', 'สิ้นสุดการทำงานรอบนี้')
    return this.getState().results
  }

  private async checkpoint(): Promise<void> {
    if (this.stopRequested) {
      throw new StoppedByUserError()
    }
    if (this.paused) {
      await new Promise<void>((resolve) => {
        this.pauseResumeResolver = resolve
      })
      if (this.stopRequested) {
        throw new StoppedByUserError()
      }
    }
  }

  private async delayStep(ms: number): Promise<void> {
    if (ms > 0) {
      await new Promise((resolve) => setTimeout(resolve, ms))
    }
  }

  // -------------------------------------------------------------------------
  // 13-Step Flow for 1 Row
  // -------------------------------------------------------------------------

  private async processSingleRow(
    row: PaymentRow,
    config: AutomationRunConfig,
    onStep: (step: number) => Promise<void>,
    onRefCaptured: (actualRefNo: string) => void
  ): Promise<string> {
    const { page, settings, selectors } = config
    const { paymentPage: paySel, payeePage: payeeSel, common } = selectors
    const { fixedValues, timeouts, stepDelayMs } = settings

    // Step 1: Select money type (เงินกลาง)
    await onStep(1)
    await selectOption(page, paySel.moneyTypeSelect, fixedValues.moneyType, timeouts.elementMs)
    await this.delayStep(stepDelayMs)

    // Step 2: Select ref prefix (ค) + Tab -> capture auto-running ref number & cross-check
    await onStep(2)
    await selectOption(page, paySel.refPrefixSelect, fixedValues.refPrefix, timeouts.elementMs)
    await page.locator(paySel.refPrefixSelect).press('Tab')
    await page.waitForFunction(
      (sel: string) => {
        const input = document.querySelector<HTMLInputElement>(sel)
        return Boolean(input && input.value.trim().length > 0)
      },
      paySel.refNoInput,
      { timeout: timeouts.elementMs }
    )
    const actualRefNo = (await page.locator(paySel.refNoInput).inputValue()).trim()
    onRefCaptured(actualRefNo)

    if (row.expectedRefNo && actualRefNo !== row.expectedRefNo) {
      throw new RefMismatchError(row.expectedRefNo, actualRefNo)
    }
    await this.delayStep(stepDelayMs)

    // Step 3: Fill transaction date
    await onStep(3)
    await page.locator(paySel.transactionDateInput).fill(row.transactionDate, {
      timeout: timeouts.elementMs
    })
    await this.delayStep(stepDelayMs)

    // Step 4: Fill report reference number
    await onStep(4)
    await page.locator(paySel.reportRefNoInput).fill(row.reportRefNo, {
      timeout: timeouts.elementMs
    })
    await this.delayStep(stepDelayMs)

    // Step 5: Click search -> wait for loading -> check modal error & row count
    await onStep(5)
    await page.locator(paySel.reportSearchButton).click({ timeout: timeouts.elementMs })
    await waitForLoadingToFinish(page, common.loadingIndicator, timeouts.loadingMs)

    const searchError = await dismissModalIfVisible(page, common, 300)
    if (searchError) {
      throw new Error(`ระบบแจ้งข้อผิดพลาดขณะค้นหาใบรายงาน: ${searchError}`)
    }

    const rowCount = await page.locator(paySel.resultTableRows).count()
    if (rowCount === 0) {
      throw new Error(`ไม่พบข้อมูลใบรายงานเลขที่ "${row.reportRefNo}"`)
    }
    await this.delayStep(stepDelayMs)

    // Step 6: Click save -> handle server modal -> wait for reload & payee button enabled
    await onStep(6)
    await page.locator(paySel.saveButton).click({ timeout: timeouts.elementMs })
    const saveMsg = await waitForAndDismissModal(page, common, timeouts.elementMs)
    if (saveMsg && !saveMsg.includes('บันทึก')) {
      throw new Error(`บันทึกข้อมูลไม่สำเร็จ: ${saveMsg}`)
    }
    await waitForLoadingToFinish(page, common.loadingIndicator, timeouts.loadingMs)
    await page.waitForFunction(
      (sel: string) => {
        const btn = document.querySelector<HTMLButtonElement>(sel)
        return Boolean(btn && !btn.disabled)
      },
      paySel.payeeButton,
      { timeout: timeouts.loadingMs }
    )
    await this.delayStep(stepDelayMs)

    // Step 7: Click payee button -> wait for ffn0421 popup
    await onStep(7)
    const [popup] = await Promise.all([
      page.waitForEvent('popup', { timeout: timeouts.popupMs }),
      page.locator(paySel.payeeButton).click({ timeout: timeouts.elementMs })
    ])
    await popup.waitForLoadState('domcontentloaded', { timeout: timeouts.navigationMs })
    await this.delayStep(stepDelayMs)

    try {
      // Step 8: Fill payee full name
      await onStep(8)
      await popup.locator(payeeSel.payeeNameInput).fill(row.payeeName, {
        timeout: timeouts.elementMs
      })
      await this.delayStep(stepDelayMs)

      // Step 9: Check receipt name checkbox
      await onStep(9)
      await popup.locator(payeeSel.payeeNameCheckbox).check({ timeout: timeouts.elementMs })
      const copiedName = (await popup.locator(payeeSel.receiptNameInput).inputValue()).trim()
      if (!copiedName) {
        await popup.locator(payeeSel.receiptNameInput).fill(row.payeeName, {
          timeout: timeouts.elementMs
        })
      }
      await this.delayStep(stepDelayMs)

      // Step 10: Select payment method (โอนเงินเข้าบัญชี) -> wait for bank fields
      await onStep(10)
      await selectOption(
        popup,
        payeeSel.paymentMethodSelect,
        fixedValues.paymentMethod,
        timeouts.elementMs
      )
      await popup.locator(payeeSel.bankAccountInput).waitFor({
        state: 'visible',
        timeout: timeouts.elementMs
      })
      await this.delayStep(stepDelayMs)

      // Step 11: Fill bank account, bank code, and payment date
      await onStep(11)
      await popup.locator(payeeSel.bankAccountInput).fill(fixedValues.bankAccountNo, {
        timeout: timeouts.elementMs
      })
      await popup.locator(payeeSel.bankCodeInput).fill(fixedValues.bankCode, {
        timeout: timeouts.elementMs
      })
      await popup.locator(payeeSel.paymentDateInput).fill(row.transactionDate, {
        timeout: timeouts.elementMs
      })
      await this.delayStep(stepDelayMs)

      // Step 12: Save payee -> dismiss modal -> verify row added -> close popup
      await onStep(12)
      await popup.locator(payeeSel.saveButton).click({ timeout: timeouts.elementMs })
      const payeeSaveMsg = await waitForAndDismissModal(popup, common, timeouts.elementMs)
      if (payeeSaveMsg && !payeeSaveMsg.includes('บันทึก')) {
        throw new Error(`บันทึกผู้รับเงินไม่สำเร็จ: ${payeeSaveMsg}`)
      }
      await popup.locator(payeeSel.resultTableRows).first().waitFor({
        state: 'visible',
        timeout: timeouts.elementMs
      })

      const closePromise = popup.waitForEvent('close', { timeout: timeouts.elementMs }).catch(() => {})
      await popup.locator(payeeSel.closeButton).click({ timeout: timeouts.elementMs })
      await closePromise
    } catch (error) {
      if (!popup.isClosed()) {
        await popup.close().catch(() => {})
      }
      throw error
    }

    // Step 13: Verify parent payee table updated -> click Add to reset for next row
    await onStep(13)
    await page.locator(paySel.payeeTableRows).first().waitFor({
      state: 'visible',
      timeout: timeouts.elementMs
    })
    await this.delayStep(stepDelayMs)
    await page.locator(paySel.addButton).click({ timeout: timeouts.elementMs })
    await this.delayStep(stepDelayMs)

    return actualRefNo
  }
}

// ---------------------------------------------------------------------------
// DOM Helpers
// ---------------------------------------------------------------------------

async function selectOption(
  page: Page,
  selector: string,
  labelOrValue: string,
  timeout: number
): Promise<void> {
  const locator = page.locator(selector)
  await locator.waitFor({ state: 'visible', timeout })
  try {
    await locator.selectOption({ label: labelOrValue }, { timeout })
  } catch {
    await locator.selectOption({ value: labelOrValue }, { timeout })
  }
}

async function waitForLoadingToFinish(
  page: Page,
  loadingSelector: string,
  timeout: number
): Promise<void> {
  const indicator = page.locator(loadingSelector)
  // Give the page a brief tick to show the loading indicator if it is async
  await indicator.waitFor({ state: 'visible', timeout: 250 }).catch(() => {})
  await indicator.waitFor({ state: 'hidden', timeout })
}

async function waitForAndDismissModal(
  page: Page,
  common: CimsSelectors['common'],
  timeout: number
): Promise<string> {
  const modal = page.locator(common.serverModal)
  await modal.waitFor({ state: 'visible', timeout })
  const message = ((await page.locator(common.serverModalMessage).textContent()) ?? '').trim()
  await page.locator(common.serverModalOkButton).click({ timeout })
  await modal.waitFor({ state: 'hidden', timeout })
  return message
}

async function dismissModalIfVisible(
  page: Page,
  common: CimsSelectors['common'],
  probeTimeoutMs: number
): Promise<string | null> {
  const modal = page.locator(common.serverModal)
  try {
    await modal.waitFor({ state: 'visible', timeout: probeTimeoutMs })
  } catch {
    return null
  }
  const message = ((await page.locator(common.serverModalMessage).textContent()) ?? '').trim()
  await page.locator(common.serverModalOkButton).click({ timeout: 3000 })
  await modal.waitFor({ state: 'hidden', timeout: 3000 })
  return message || 'เกิดข้อผิดพลาดจากเซิร์ฟเวอร์'
}
