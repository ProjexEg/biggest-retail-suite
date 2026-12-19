const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('branchConfig', Object.freeze({
  deviceId: process.env.BRANCH_DEVICE_ID || '',
  // Where this machine's own service answers. Pictures are loaded straight from it; nothing else is.
  apiBase: (() => { const arg = process.argv.find((value) => value.startsWith('--branch-api=')); return arg ? arg.slice('--branch-api='.length) : ''; })(),
  request: (path, options = {}) => ipcRenderer.invoke('branch:request', {
    path,
    method: String(options.method || 'GET').toUpperCase(),
    body: options.body ?? null,
  }),
  setSession: (token) => ipcRenderer.invoke('branch:session', token),
  openSettings: () => ipcRenderer.invoke('settings:open'),
  // Choose pictures for a product. The dialog and the reading of the files happen in the shell; the page only asks.
  uploadProductImages: (modelId) => ipcRenderer.invoke('catalog:images:pick', modelId),
  printDocument: (html, format) => ipcRenderer.invoke('print:document', { html, format }),
  printLabels: (payload) => ipcRenderer.invoke('print:labels', payload),
}));
