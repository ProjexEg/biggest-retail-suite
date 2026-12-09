const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('branchConfig', Object.freeze({
  deviceId: process.env.BRANCH_DEVICE_ID || '',
  request: (path, options = {}) => ipcRenderer.invoke('branch:request', {
    path,
    method: options.method === 'POST' ? 'POST' : 'GET',
    body: options.body ?? null,
  }),
}));
