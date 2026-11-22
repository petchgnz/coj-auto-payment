import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import { IPC_CHANNELS, type AppInfo, type AppSettings, type CimsSelectors } from '../shared/types'
import { ConfigService } from './services/configService'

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

function registerIpcHandlers(configService: ConfigService): void {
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
}

app.whenReady().then(() => {
  const configService = new ConfigService({
    defaultSelectorsPath: join(getResourcesRoot(), 'config', 'selectors.default.json'),
    userDataDir: app.getPath('userData')
  })

  registerIpcHandlers(configService)
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
