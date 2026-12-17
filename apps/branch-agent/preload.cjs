const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('branchConfig', Object.freeze({
  deviceId: process.env.BRANCH_DEVICE_ID || '',
  request: (path, options = {}) => ipcRenderer.invoke('branch:request', {
    path,
    method: options.method === 'POST' ? 'POST' : 'GET',
    body: options.body ?? null,
  }),
  setSession: (token) => ipcRenderer.invoke('branch:session', token),
  openSettings: () => ipcRenderer.invoke('settings:open'),
  printDocument: (html, format) => ipcRenderer.invoke('print:document', { html, format }),
  printLabels: (payload) => ipcRenderer.invoke('print:labels', payload),
}));
