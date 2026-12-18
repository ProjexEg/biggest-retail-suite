const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('adminSettings', Object.freeze({
  get: (pin) => ipcRenderer.invoke('settings:get', pin),
  save: (pin, values, newPin) => ipcRenderer.invoke('settings:save', { pin, values, newPin }),
  printStatus: () => ipcRenderer.invoke('settings:print-status'),
  testPrint: () => ipcRenderer.invoke('settings:test-print'),
  pickFolder: () => ipcRenderer.invoke('settings:pick-folder'),
  relaunch: () => ipcRenderer.invoke('settings:relaunch'),
  exportBackup: () => ipcRenderer.invoke('backup:export'),
  inspectBackup: () => ipcRenderer.invoke('backup:inspect'),
  applyBackup: (filePath) => ipcRenderer.invoke('backup:apply', filePath),
}));
