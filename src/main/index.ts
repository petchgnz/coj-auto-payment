import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import {
  IPC_CHANNELS,
  type AppInfo,
  type AppSettings,
  type AutomationLogEntry,
  type BrowserConnectionStatus,
  type CimsSelectors,
  type ExcelDialogResult,
  type ExcelParseOptions,
  type PaymentRow,
  type RowRunStatus,
  type RunnerState
} from '../shared/types'
import { AutomationRunner } from './services/automationRunner'
import { BrowserService } from './services/browserService'
import { ConfigService } from './services/configService'
import {
  exportResults,
  generateTemplate,
  inspectWorkbook,
  parseWorkbook
} from './services/excelService'

/**
 * Root for bundled read-only resources (config/, templates/).
 * Packaged builds copy them to `resources/` via electron-builder `extraResources`.
 */
function getResourcesRoot(): string {
  return app.isPackaged ? process.resourcesPath : app.getAppPath()
}

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    title: 'CIMS Payment-List Automation',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  window.once('ready-to-show', () => window.show())

  // Open external links in the default browser instead of new Electron windows.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devServerUrl) {
    void window.loadURL(devServerUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

function broadcastToWindows(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }
}

function registerIpcHandlers(
  configService: ConfigService,
  browserService: BrowserService,
  automationRunner: AutomationRunner
): void {
  ipcMain.handle(IPC_CHANNELS.ping, () => 'pong')

  ipcMain.handle(
    IPC_CHANNELS.getAppInfo,
    (): AppInfo => ({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform,
      electronVersion: process.versions.electron,
      isPackaged: app.isPackaged
    })
  )

  ipcMain.handle(IPC_CHANNELS.getSettings, () => configService.getSettings())
  ipcMain.handle(IPC_CHANNELS.saveSettings, (_event, settings: AppSettings) =>
    configService.saveSettings(settings)
  )
  ipcMain.handle(IPC_CHANNELS.resetSettings, () => configService.resetSettings())

  ipcMain.handle(IPC_CHANNELS.getSelectors, () => configService.getSelectors())
  ipcMain.handle(IPC_CHANNELS.saveSelectors, (_event, selectors: CimsSelectors) =>
    configService.saveSelectors(selectors)
  )
  ipcMain.handle(IPC_CHANNELS.resetSelectors, () => configService.resetSelectors())

  ipcMain.handle(IPC_CHANNELS.excelPickFile, async (): Promise<ExcelDialogResult> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options: Electron.OpenDialogOptions = {
      title: 'เลือกไฟล์ Excel รายการสั่งจ่าย (.xlsx)',
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
      properties: ['openFile']
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true }
    }
    return { canceled: false, filePath: result.filePaths[0] }
  })

  ipcMain.handle(IPC_CHANNELS.excelInspect, (_event, filePath: string, sheetName?: string) =>
    inspectWorkbook(filePath, sheetName)
  )

  ipcMain.handle(
    IPC_CHANNELS.excelParse,
    (_event, filePath: string, options?: ExcelParseOptions) => parseWorkbook(filePath, options)
  )

  ipcMain.handle(IPC_CHANNELS.excelDownloadTemplate, async (): Promise<ExcelDialogResult> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options: Electron.SaveDialogOptions = {
      title: 'บันทึกไฟล์ตัวอย่าง (.xlsx)',
      defaultPath: 'payment-list-template.xlsx',
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }]
    }
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) {
      return { canceled: true }
    }
    await generateTemplate(result.filePath)
    return { canceled: false, filePath: result.filePath }
  })

  ipcMain.handle(
    IPC_CHANNELS.excelExportResults,
    async (_event, rows: PaymentRow[], results: RowRunStatus[]): Promise<ExcelDialogResult> => {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const options: Electron.SaveDialogOptions = {
        title: 'ส่งออกรายงานผลการทำรายการ (.xlsx)',
        defaultPath: 'payment-list-results.xlsx',
        filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }]
      }
      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) {
        return { canceled: true }
      }
      await exportResults(rows, results, result.filePath)
      return { canceled: false, filePath: result.filePath }
    }
  )

  // -- Browser --------------------------------------------------------------
  ipcMain.handle(IPC_CHANNELS.browserLaunch, async () => {
    const [settings, selectors] = await Promise.all([
      configService.getSettings(),
      configService.getSelectors()
    ])
    return browserService.launch(settings, {
      workPageUrlPattern: selectors.paymentPage.urlPattern
    })
  })
  ipcMain.handle(IPC_CHANNELS.browserClose, () => browserService.close())
  ipcMain.handle(IPC_CHANNELS.browserStatus, () => browserService.getStatus())

  // -- Automation -----------------------------------------------------------
  const getRunConfig = async () => {
    const [settings, selectors] = await Promise.all([
      configService.getSettings(),
      configService.getSelectors()
    ])
    // CIMS opens ffn0620 in a popup window from its menu, so find the right
    // window among all open pages instead of assuming the first tab.
    const page = await browserService.resolveWorkPage({
      urlPattern: selectors.paymentPage.urlPattern,
      readySelector: selectors.paymentPage.moneyTypeSelect,
      timeoutMs: settings.timeouts.elementMs
    })
    return { page, settings, selectors }
  }

  ipcMain.handle(IPC_CHANNELS.automationStart, async (_event, rows: PaymentRow[]) => {
    const config = await getRunConfig()
    void automationRunner.start(rows, config)
  })
  ipcMain.handle(IPC_CHANNELS.automationPause, () => automationRunner.pause())
  ipcMain.handle(IPC_CHANNELS.automationResume, () => automationRunner.resume())
  ipcMain.handle(IPC_CHANNELS.automationStop, () => automationRunner.stop())
  ipcMain.handle(IPC_CHANNELS.automationRetryFailed, async () => {
    const config = await getRunConfig()
    void automationRunner.retryFailed(config)
  })
  ipcMain.handle(IPC_CHANNELS.automationGetState, () => automationRunner.getState())
}

const browserService = new BrowserService()
const automationRunner = new AutomationRunner()

browserService.on('status-changed', (status: BrowserConnectionStatus) => {
  broadcastToWindows(IPC_CHANNELS.browserStatusChanged, status)
})
automationRunner.on('row-update', (status: RowRunStatus) => {
  broadcastToWindows(IPC_CHANNELS.automationRowUpdate, status)
})
automationRunner.on('state-changed', (state: RunnerState) => {
  broadcastToWindows(IPC_CHANNELS.automationStateChanged, state)
})
automationRunner.on('log', (entry: AutomationLogEntry) => {
  broadcastToWindows(IPC_CHANNELS.automationLog, entry)
})

app.whenReady().then(() => {
  const configService = new ConfigService({
    defaultSelectorsPath: join(getResourcesRoot(), 'config', 'selectors.default.json'),
    userDataDir: app.getPath('userData')
  })

  registerIpcHandlers(configService, browserService, automationRunner)
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('before-quit', () => {
  automationRunner.stop()
  void browserService.close()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
