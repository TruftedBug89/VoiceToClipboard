// Preload for the widget + settings windows (contextIsolation: true, nodeIntegration: false).
// Exposes a minimal, typed IPC surface as window.api - the renderer can no longer
// require('electron') or reach arbitrary Node/Electron internals.
const { contextBridge, ipcRenderer } = require('electron');
const en = require('./locales/en.json');
const es = require('./locales/es.json');
const zh = require('./locales/zh.json');

// Main-renderer push channels the frontend is allowed to subscribe to.
const LISTEN_CHANNELS = new Set([
 'settings-changed',
 'models-changed',
 'settings-layout-restored',
 'toggle-recording',
 'open-settings',
 'download-progress',
  'gemini-fallback',
  'widget-hover',
  'live-update',
  'caret-dictation',
  'update-status',
]);

const listenerMap = new Map();

function on(channel, callback) {
 if (!LISTEN_CHANNELS.has(channel) || typeof callback !== 'function') return () => {};
 let channelMap = listenerMap.get(channel);
 if (!channelMap) {
 channelMap = new Map();
 listenerMap.set(channel, channelMap);
 }
 if (channelMap.has(callback)) {
 ipcRenderer.removeListener(channel, channelMap.get(callback));
 }
 const listener = (_event, ...args) => callback(...args);
 channelMap.set(callback, listener);
 ipcRenderer.on(channel, listener);
 return () => removeListener(channel, callback);
}

function removeListener(channel, callback) {
 if (!LISTEN_CHANNELS.has(channel) || typeof callback !== 'function') return;
 const channelMap = listenerMap.get(channel);
 if (!channelMap) return;
 const listener = channelMap.get(callback);
 if (listener) {
 ipcRenderer.removeListener(channel, listener);
 channelMap.delete(callback);
 }
}

contextBridge.exposeInMainWorld('api', {
 appVersion: require('./package.json').version,
 locales: { en, es, zh },

 // invoke (request/response)
 getApiKeyStatus: () => ipcRenderer.invoke('get-api-key-status'),
 refreshEnvApiKey: () => ipcRenderer.invoke('refresh-env-api-key'),
 getGeminiCooldowns: () => ipcRenderer.invoke('get-gemini-cooldowns'),
 getSttConfig: () => ipcRenderer.invoke('get-stt-config'),
 markFirstRunDone: () => ipcRenderer.invoke('mark-first-run-done'),
 prepareLocalRecording: active => ipcRenderer.send('prepare-local-recording', active),
 getModelCatalog: () => ipcRenderer.invoke('get-model-catalog'),
 saveSttConfig: (settings) => ipcRenderer.invoke('save-stt-config', settings),
 getHotkey: () => ipcRenderer.invoke('get-hotkey'),
 startRecordingHotkey: () => ipcRenderer.invoke('start-recording-hotkey'),
 checkModelDownloaded: (modelKey) => ipcRenderer.invoke('check-model-downloaded', modelKey),
 downloadLocalModel: (modelKey) => ipcRenderer.invoke('download-local-model', modelKey),
 cancelLocalModelDownload: (modelKey) => ipcRenderer.invoke('cancel-local-model-download', modelKey),
 removeLocalModel: (modelKey) => ipcRenderer.invoke('remove-local-model', modelKey),
 saveApiKey: value => ipcRenderer.invoke('save-api-key', value),
 removeApiKey: () => ipcRenderer.invoke('remove-api-key'),
  transcribeAudio: (request) => ipcRenderer.invoke('transcribe-audio', request),
  // Live dictation: start a session, stream 16 kHz audio blocks, then end it.
  beginLiveDictation: (options) => ipcRenderer.invoke('live-begin', options),
  pushLiveAudio: (sessionId, pcm, level) => ipcRenderer.send('live-audio', sessionId, pcm, level),
  endLiveDictation: (sessionId, cancel) => ipcRenderer.invoke('live-end', sessionId, cancel),
  setLiveDictation: (enabled) => ipcRenderer.invoke('set-live-dictation', enabled),
  setTwoPassSettings: (payload) => ipcRenderer.invoke('set-two-pass-settings', payload),
  getRefineStatus: () => ipcRenderer.invoke('get-refine-status'),
  saveCaretMicSettings: (payload) => ipcRenderer.invoke('save-caret-mic-settings', payload),
  caretMicStartFailed: () => ipcRenderer.send('caret-mic-start-failed'),
  getUpdateState: () => ipcRenderer.invoke('get-update-state'),
  checkForUpdates: (manual = true) => ipcRenderer.invoke('check-for-updates', manual === true),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  cancelUpdateDownload: () => ipcRenderer.invoke('cancel-update-download'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  revertToPreviousUpdate: () => ipcRenderer.invoke('revert-to-previous-update'),
  skipUpdateVersion: (version) => ipcRenderer.invoke('skip-update-version', version),
  openUpdateRelease: () => ipcRenderer.invoke('open-update-release'),
  setAutoCheckUpdates: (enabled) => ipcRenderer.invoke('set-auto-check-updates', enabled !== false),
  copyDiagnostics: (extra) => ipcRenderer.invoke('copy-diagnostics', extra),
 openRecordingsFolder: () => ipcRenderer.invoke('open-recordings-folder'),

 // history API
 history: {
 list: (query) => ipcRenderer.invoke('history-list', query),
 delete: (id) => ipcRenderer.invoke('history-delete', id),
 clear: () => ipcRenderer.invoke('history-clear'),
 export: (format) => ipcRenderer.invoke('history-export', format),
 },
 pasteText: (text) => ipcRenderer.invoke('paste-text', text),

 // send (fire-and-forget)
 rendererLog: (msg) => ipcRenderer.send('renderer-log', msg),
 showSettingsWindow: () => ipcRenderer.send('show-settings-window'),
 closeSettingsWindow: () => ipcRenderer.send('close-settings-window'),
 dragStart: () => ipcRenderer.send('drag-start'),
 dragMove: () => ipcRenderer.send('drag-move'),
 dragEnd: () => ipcRenderer.send('drag-end'),
 setIgnoreMouse: (ignore) => ipcRenderer.send('set-ignore-mouse', ignore),
 widgetRaise: () => ipcRenderer.send('widget-raise'),

 // push subscriptions (channel validated against a whitelist)
 on,
 removeListener,
});
