import { EventEmitter } from 'node:events'
import type { Dialog, Page } from 'playwright-core'
import {
  AUTOMATION_STEP_LABELS,
  AUTOMATION_TOTAL_STEPS,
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
        this.log('info', `ขั้นที่ ${step}/${AUTOMATION_TOTAL_STEPS}: ${AUTOMATION_STEP_LABELS[step]}`, {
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
          currentStep: AUTOMATION_TOTAL_STEPS,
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

    const mainDialog = attachDialogTracker(page, (msg) =>
      this.log('info', `ข้อความแจ้งเตือนจากเบราว์เซอร์: ${msg}`, { rowNumber: row.rowNumber })
    )

    try {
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

      // Step 4: Fill orderer 1 (00001) + Tab -> wait name, and payer (00041) + Tab -> wait name
      await onStep(4)
      await fillCodeAndWaitName(
        page,
        paySel.ordererId1Input,
        paySel.ordererName1Input,
        fixedValues.ordererId1,
        timeouts.elementMs
      )
      await fillCodeAndWaitName(
        page,
        paySel.payerIdInput,
        paySel.payerNameInput,
        fixedValues.payerId,
        timeouts.elementMs
      )
      await this.delayStep(stepDelayMs)

      // Step 5: Fill report reference number
      await onStep(5)
      await page.locator(paySel.reportRefNoInput).fill(row.reportRefNo, {
        timeout: timeouts.elementMs
      })
      await this.delayStep(stepDelayMs)

      // Step 6: Click search -> wait for loading -> check modal/dialog error & row count
      await onStep(6)
      mainDialog.consumeLastMessage()
      await page.locator(paySel.reportSearchButton).click({ timeout: timeouts.elementMs })
      await waitForLoadingToFinish(page, common.loadingIndicator, timeouts.loadingMs)

      // Wait until result rows appear, an empty-result message renders, or a modal/dialog pops up
      await Promise.race([
        page.locator(paySel.resultTableRows).first().waitFor({ state: 'visible', timeout: timeouts.loadingMs }),
        page.locator('#subView:has-text("ไม่พบข้อมูล")').waitFor({ state: 'visible', timeout: timeouts.loadingMs }),
        page.locator(common.serverModal).waitFor({ state: 'visible', timeout: timeouts.loadingMs }),
        mainDialog.waitForMessage(timeouts.loadingMs)
      ]).catch(() => {})

      const searchDialogErr = mainDialog.consumeLastMessage()
      if (searchDialogErr) {
        throw new Error(`ระบบแจ้งข้อผิดพลาดขณะค้นหาใบรายงาน: ${searchDialogErr}`)
      }

      const searchError = await dismissModalIfVisible(page, common, 300)
      if (searchError) {
        throw new Error(`ระบบแจ้งข้อผิดพลาดขณะค้นหาใบรายงาน: ${searchError}`)
      }

      const rowCount = await page.locator(paySel.resultTableRows).count()
      if (rowCount === 0) {
        throw new Error(`ไม่พบข้อมูลใบรายงานเลขที่ "${row.reportRefNo}"`)
      }

      // Copy "รวมทั้งสิ้น" (#sum_fee) into "เงินสดรวม" (#sum_cash) below the save button.
      // Real CIMS computes #sum_fee asynchronously (~2.2s via calSum), so wait briefly for > 0.
      const totalLocator = page.locator(paySel.totalAmountInput).first()
      await totalLocator.waitFor({ state: 'visible', timeout: timeouts.elementMs })
      await page
        .waitForFunction(
          (sel: string) => {
            const el = document.querySelector<HTMLInputElement>(sel)
            if (!el) return false
            const num = Number.parseFloat(el.value.replace(/,/g, '').trim())
            return Number.isFinite(num) && num > 0
          },
          paySel.totalAmountInput,
          { timeout: Math.min(timeouts.elementMs, 4000) }
        )
        .catch(() => {})
      const totalAmountVal = (await totalLocator.inputValue()).trim()
      if (totalAmountVal) {
        const cashLocator = page.locator(paySel.cashAmountInput).first()
        await cashLocator.scrollIntoViewIfNeeded({ timeout: timeouts.elementMs }).catch(() => {})
        await cashLocator.fill(totalAmountVal, { timeout: timeouts.elementMs })
      }
      await this.delayStep(stepDelayMs)

      // Step 7: Click save -> handle server modal or native dialog -> wait for reload & payee button enabled
      await onStep(7)
      mainDialog.consumeLastMessage()
      await page.locator(paySel.saveButton).click({ timeout: timeouts.elementMs })
      const saveMsg = await waitForModalOrDialog(
        page,
        common,
        mainDialog,
        timeouts.elementMs
      )
      if (saveMsg && !saveMsg.includes('บันทึก')) {
        throw new Error(`บันทึกข้อมูลไม่สำเร็จ: ${saveMsg}`)
      }
      await waitForPayeeButtonReady(
        page,
        paySel.payeeButton,
        paySel.resultTableRows,
        common.loadingIndicator,
        timeouts.loadingMs
      )
      await this.delayStep(stepDelayMs)

      // Step 8: Click payee button -> wait for ffn0421 popup
      await onStep(8)
      const payeeBtn = page.locator(paySel.payeeButton).first()
      await payeeBtn.scrollIntoViewIfNeeded({ timeout: timeouts.elementMs }).catch(() => {})
      const [popup] = await Promise.all([
        page.waitForEvent('popup', { timeout: timeouts.popupMs }),
        payeeBtn.click({ timeout: timeouts.elementMs })
      ])
      await popup.waitForLoadState('domcontentloaded', { timeout: timeouts.navigationMs })
      await this.delayStep(stepDelayMs)

      const popupDialog = attachDialogTracker(popup, (msg) =>
        this.log('info', `ข้อความแจ้งเตือน (หน้าผู้รับเงิน): ${msg}`, { rowNumber: row.rowNumber })
      )

      try {
        // Step 9: Fill payee full name
        await onStep(9)
        await popup.locator(payeeSel.payeeNameInput).fill(row.payeeName, {
          timeout: timeouts.elementMs
        })
        await this.delayStep(stepDelayMs)

        // Step 10: Check receipt name checkbox
        await onStep(10)
        await popup.locator(payeeSel.payeeNameCheckbox).check({ timeout: timeouts.elementMs })
        const copiedName = (await popup.locator(payeeSel.receiptNameInput).inputValue()).trim()
        if (!copiedName) {
          await popup.locator(payeeSel.receiptNameInput).fill(row.payeeName, {
            timeout: timeouts.elementMs
          })
        }
        await this.delayStep(stepDelayMs)

        // Step 11: Select payment method (โอนเงินเข้าบัญชี) -> wait for bank fields
        await onStep(11)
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

        // Step 12: Fill bank account, bank code, and payment date
        await onStep(12)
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

        // Step 13: Save payee -> dismiss modal/dialog -> verify row added -> close popup
        await onStep(13)
        popupDialog.consumeLastMessage()
        await popup.locator(payeeSel.saveButton).click({ timeout: timeouts.elementMs })
        const payeeSaveMsg = await waitForModalOrDialog(
          popup,
          common,
          popupDialog,
          timeouts.elementMs
        )
        if (payeeSaveMsg && !payeeSaveMsg.includes('บันทึก') && !payeeSaveMsg.includes('จัดเก็บ')) {
          throw new Error(`บันทึกผู้รับเงินไม่สำเร็จ: ${payeeSaveMsg}`)
        }
        await popup.waitForLoadState('domcontentloaded', { timeout: timeouts.navigationMs }).catch(() => {})
        await popup.locator(payeeSel.resultTableRows).first().waitFor({
          state: 'visible',
          timeout: timeouts.elementMs
        })

        const closeBtn = popup.locator(payeeSel.closeButton).first()
        await closeBtn.scrollIntoViewIfNeeded({ timeout: timeouts.elementMs }).catch(() => {})
        const closePromise = popup
          .waitForEvent('close', { timeout: Math.min(timeouts.elementMs, 3000) })
          .catch(() => {})
        await closeBtn.click({ timeout: timeouts.elementMs }).catch(() => {})
        await closePromise
        if (!popup.isClosed()) {
          await popup.close().catch(() => {})
        }
      } catch (error) {
        if (!popup.isClosed()) {
          await popup.close().catch(() => {})
        }
        throw error
      } finally {
        popupDialog.detach()
      }

      // Step 14: Verify parent payee table updated -> click Add to reset for next row
      await onStep(14)
      await page.locator(paySel.payeeTableRows).first().waitFor({
        state: 'visible',
        timeout: timeouts.elementMs
      })
      await this.delayStep(stepDelayMs)
      await page.locator(paySel.addButton).click({ timeout: timeouts.elementMs })
      await this.delayStep(stepDelayMs)

      return actualRefNo
    } finally {
      mainDialog.detach()
    }
  }
}

// ---------------------------------------------------------------------------
// DOM Helpers
// ---------------------------------------------------------------------------

async function fillCodeAndWaitName(
  page: Page,
  idSelector: string,
  nameSelector: string,
  code: string,
  timeout: number
): Promise<void> {
  const idInput = page.locator(idSelector)
  await idInput.fill(code, { timeout })
  await idInput.press('Tab')
  await page.waitForFunction(
    (sel: string) => {
      const input = document.querySelector<HTMLInputElement>(sel)
      return Boolean(input && input.value.trim().length > 0)
    },
    nameSelector,
    { timeout }
  )
}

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

interface DialogTracker {
  consumeLastMessage(): string | null
  waitForMessage(timeout: number): Promise<string>
  detach(): void
}

function attachDialogTracker(page: Page, onDialog: (msg: string) => void): DialogTracker {
  let lastMessage: string | null = null
  let waiters: Array<(msg: string) => void> = []

  const handler = (dialog: Dialog): void => {
    const msg = dialog.message().trim()
    lastMessage = msg
    onDialog(msg)
    const pending = waiters
    waiters = []
    for (const resolve of pending) resolve(msg)
    void dialog.accept().catch(() => {})
  }

  page.on('dialog', handler)

  return {
    consumeLastMessage(): string | null {
      const msg = lastMessage
      lastMessage = null
      return msg
    },
    waitForMessage(timeout: number): Promise<string> {
      if (lastMessage !== null) {
        return Promise.resolve(lastMessage)
      }
      return new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters = waiters.filter((w) => w !== wrappedResolve)
          reject(new Error('Dialog wait timeout'))
        }, timeout)
        const wrappedResolve = (msg: string): void => {
          clearTimeout(timer)
          resolve(msg)
        }
        waiters.push(wrappedResolve)
      })
    },
    detach(): void {
      page.off('dialog', handler)
      waiters = []
    }
  }
}

async function waitForPayeeButtonReady(
  page: Page,
  payeeButtonSelector: string,
  resultTableRowsSelector: string,
  loadingSelector: string,
  timeoutMs: number
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      await page.waitForLoadState('domcontentloaded', {
        timeout: Math.max(500, deadline - Date.now())
      })
      await waitForLoadingToFinish(page, loadingSelector, Math.max(500, deadline - Date.now()))

      const btn = page.locator(payeeButtonSelector).first()
      // Real CIMS loads #subView (which contains #run_id[0] needed by payeeButton's onclick)
      // asynchronously via setTimeout("loadSub()", 1000) after page reload.
      const subRowsReady = await page.locator(resultTableRowsSelector).first().isVisible()
      if (subRowsReady && (await btn.isVisible()) && (await btn.isEnabled())) {
        const runningLocator = page.locator('#payback_running').first()
        const hasRunningField = (await runningLocator.count()) > 0
        const runningVal = hasRunningField ? (await runningLocator.inputValue()).trim() : 'ok'
        if (runningVal.length > 0) return
      }
    } catch {
      // Ignore transient navigation/context-destroyed errors while the page refreshes
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(
    `ไม่พบปุ่มผู้รับเงิน (${payeeButtonSelector}) หรือปุ่มยังไม่พร้อมใช้งานหลังบันทึกข้อมูล`
  )
}

async function waitForLoadingToFinish(
  page: Page,
  loadingSelector: string,
  timeout: number
): Promise<void> {
  const indicator = page.locator(loadingSelector)
  // Give the page a brief tick to show the loading indicator if it is async
  await indicator.waitFor({ state: 'visible', timeout: 500 }).catch(() => {})
  await indicator.waitFor({ state: 'hidden', timeout })
}

async function waitForModalOrDialog(
  page: Page,
  common: CimsSelectors['common'],
  dialogTracker: DialogTracker,
  timeout: number
): Promise<string> {
  const existingDialog = dialogTracker.consumeLastMessage()
  if (existingDialog) return existingDialog

  const winner = await Promise.race([
    waitForAndDismissModal(page, common, timeout).then((msg) => ({ kind: 'modal' as const, msg })),
    dialogTracker.waitForMessage(timeout).then((msg) => ({ kind: 'dialog' as const, msg }))
  ])

  if (winner.kind === 'dialog') {
    dialogTracker.consumeLastMessage()
  }
  return winner.msg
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
