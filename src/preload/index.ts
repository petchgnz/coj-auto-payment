import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type AppSettings, type CimsSelectors, type CojApi } from '../shared/types'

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
  }
}

contextBridge.exposeInMainWorld('api', api)
