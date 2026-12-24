import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import {
  IPC_CHANNELS,
  type AppSettings,
  type AutomationLogEntry,
  type BrowserConnectionStatus,
  type CimsSelectors,
  type CojApi,
  type ExcelParseOptions,
  type MasterPayeeEntry,
  type PaymentRow,
  type RowRunStatus,
  type RunnerState,
  type UnsubscribeFn
} from '../shared/types'

function subscribe<T>(channel: string, listener: (payload: T) => void): UnsubscribeFn {
  const handler = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

const api: CojApi = {
  ping: () => ipcRenderer.invoke(IPC_CHANNELS.ping),
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.getAppInfo),
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.getSettings),
    save: (settings: AppSettings) => ipcRenderer.invoke(IPC_CHANNELS.saveSettings, settings),
    reset: () => ipcRenderer.invoke(IPC_CHANNELS.resetSettings)
  },
  selectors: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.getSelectors),
    save: (selectors: CimsSelectors) => ipcRenderer.invoke(IPC_CHANNELS.saveSelectors, selectors),
    reset: () => ipcRenderer.invoke(IPC_CHANNELS.resetSelectors)
  },
  excel: {
    getPathForFile: (file: File) => webUtils.getPathForFile(file),
    pickFile: () => ipcRenderer.invoke(IPC_CHANNELS.excelPickFile),
    inspect: (filePath: string, sheetName?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.excelInspect, filePath, sheetName),
    parse: (filePath: string, options?: ExcelParseOptions) =>
      ipcRenderer.invoke(IPC_CHANNELS.excelParse, filePath, options),
    downloadTemplate: () => ipcRenderer.invoke(IPC_CHANNELS.excelDownloadTemplate),
    exportResults: (rows: PaymentRow[], results: RowRunStatus[]) =>
      ipcRenderer.invoke(IPC_CHANNELS.excelExportResults, rows, results),
    exportPaymentList: (rows: PaymentRow[]) =>
      ipcRenderer.invoke(IPC_CHANNELS.excelExportPaymentList, rows)
  },
  masterList: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.masterListGet),
    save: (entries: MasterPayeeEntry[]) =>
      ipcRenderer.invoke(IPC_CHANNELS.masterListSave, entries),
    importFile: () => ipcRenderer.invoke(IPC_CHANNELS.masterListImportFile),
    addFromText: (rawText: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.masterListAddFromText, rawText)
  },
  browser: {
    launch: () => ipcRenderer.invoke(IPC_CHANNELS.browserLaunch),
    close: () => ipcRenderer.invoke(IPC_CHANNELS.browserClose),
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.browserStatus),
    onStatusChanged: (listener) =>
      subscribe<BrowserConnectionStatus>(IPC_CHANNELS.browserStatusChanged, listener)
  },
  automation: {
    start: (rows: PaymentRow[]) => ipcRenderer.invoke(IPC_CHANNELS.automationStart, rows),
    pause: () => ipcRenderer.invoke(IPC_CHANNELS.automationPause),
    resume: () => ipcRenderer.invoke(IPC_CHANNELS.automationResume),
    stop: () => ipcRenderer.invoke(IPC_CHANNELS.automationStop),
    retryFailed: () => ipcRenderer.invoke(IPC_CHANNELS.automationRetryFailed),
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.automationGetState),
    onRowUpdate: (listener) => subscribe<RowRunStatus>(IPC_CHANNELS.automationRowUpdate, listener),
    onStateChanged: (listener) =>
      subscribe<RunnerState>(IPC_CHANNELS.automationStateChanged, listener),
    onLog: (listener) => subscribe<AutomationLogEntry>(IPC_CHANNELS.automationLog, listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
