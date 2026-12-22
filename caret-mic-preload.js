// Preload for the small input mic icon. It can only report hover and ask for start, stop or cancel.
const { contextBridge, ipcRenderer } = require('electron');

let stateListener = null;
let styleListener = null;

contextBridge.exposeInMainWorld('micApi', {
  onState: (callback) => {
    if (stateListener) ipcRenderer.removeListener('caret-mic-state', stateListener);
    stateListener = (_event, payload) => callback(payload);
    ipcRenderer.on('caret-mic-state', stateListener);
  },
  onStyle: (callback) => {
    if (typeof callback !== 'function') return;
    if (styleListener) ipcRenderer.removeListener('caret-mic-style', styleListener);
    styleListener = (_event, payload) => callback(payload);
    ipcRenderer.on('caret-mic-style', styleListener);
  },
  hover: (inside) => ipcRenderer.send('caret-mic-hover', inside === true),
  action: (name) => ipcRenderer.send('caret-mic-action', String(name))
});
