const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('adminSettings', Object.freeze({
  get: (pin) => ipcRenderer.invoke('settings:get', pin),
  save: (pin, values, newPin) => ipcRenderer.invoke('settings:save', { pin, values, newPin }),
  pickFolder: () => ipcRenderer.invoke('settings:pick-folder'),
  relaunch: () => ipcRenderer.invoke('settings:relaunch'),
}));
