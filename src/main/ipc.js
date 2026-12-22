// src/main/ipc.js
// Typed IPC handler registration connecting renderer requests to backend subsystems.

const { localHint } = require('../../stt/config');
const { sourceStatus, protectOverride } = require('./gemini-access');
const { ipcMain, safeStorage, BrowserWindow, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const {
 loadConfig,
 saveConfig,
 getSettingsSnapshot,
 getUiLanguage,
 canonicalUserDataPath
} = require('./config-store');
const {
 listHistory,
 deleteHistory,
 clearHistory,
 exportHistory,
 appendTranscriptionToHistory
} = require('./history-store');
const {
 audioPayloadBytes,
 saveRecordingAudio,
 openRecordingsFolder
} = require('./recordings-store');
const delivery = require('./delivery');
const {
 handleBubblePaste,
 closePasteBubble
} = delivery;
const windows = require('./windows');
const {
 showSettingsWindow,
 closeSettingsWindow,
 handleDragStart,
 handleDragMove,
 handleDragEnd,
 broadcastSettingsChanged,
 broadcastModelsChanged
} = windows;
const hotkeys = require('./hotkeys');
const {
 formatHotkey,
 startRecordingHotkey,
 settleHotkeyCapture
} = hotkeys;
const { validateSttConfig, WIDGET_STYLES } = require('../../stt/config');
const { sanitizeErrorMessage } = require('../../stt/error-sanitizer');
const { mapUiLanguage, LOCALES, L } = require('./i18n');
const { resolveCaretMicSettings } = require('./caret-mic-settings');
const { cooldownSummary } = require('./gemini');
const { refreshGeminiApiKeyFromEnvironment } = require('./env-refresh');
const { logger } = require('../../logger');

let lastErrorText = '';

/**
 * Registers all Electron IPC handlers for the main process.
 * @param {object} context
 * @param {import('../../stt').SttService} context.sttService
 * @param {Function} context.updateTray
 */
function registerIpcHandlers({ sttService, updateTray = () => {}, caretMic = null, updater = null }) {
 const isWidget = (event) => !!windows.mainWindow && !windows.mainWindow.isDestroyed() &&
 event.sender === windows.mainWindow.webContents;
 const isAppWindow = (event) => [windows.mainWindow, windows.settingsWindow]
 .some((w) => w && !w.isDestroyed() && w.webContents === event.sender);
 const isBubble = (event) => !!delivery.bubbleWindow && !delivery.bubbleWindow.isDestroyed() &&
 event.sender === delivery.bubbleWindow.webContents;
 // ─── API Key & STT Config ───────────────────────────────────────────────
 ipcMain.handle('get-api-key-status', () =>
 sourceStatus(loadConfig(), process.env.GEMINI_API_KEY?.trim()));

 // Cooldown state for the Gemini failover UI - counts and retry timing
 // only, never key material.
 ipcMain.handle('get-gemini-cooldowns', () => {
 const config = loadConfig();
 const summary = cooldownSummary({ keyCooldowns: config.keyCooldowns, modelCooldowns: config.modelCooldowns });
 return {
 keysActive: summary.keysActive,
 modelsActive: summary.modelsActive,
 nextRetryInSec: Math.ceil(summary.nextRetryInMs / 1000),
 retryInSec: Math.ceil(summary.retryInMs / 1000)
 };
 });

 ipcMain.handle('get-stt-config', () => getSettingsSnapshot(sttService));

 ipcMain.handle('mark-first-run-done', () => {
 saveConfig({ firstRunDone: true });
 return { ok: true };
 });

 // Experimental input mic pill: enable toggle and all appearance/behavior options in one save.
 ipcMain.handle('save-caret-mic-settings', async (event, payload = {}) => {
 const sender = event.sender;
 const allowed = [windows.mainWindow, windows.settingsWindow]
 .some(window => window && !window.isDestroyed() && window.webContents === sender);
 if (!allowed) return { success: false };
 const existing = loadConfig();
 const body = payload && typeof payload === 'object' ? payload : {};
 const enabled = body.enabled !== undefined ? body.enabled !== false : existing.caretMic === true;
 const incoming = body.settings && typeof body.settings === 'object' ? body.settings : body;
 const settings = resolveCaretMicSettings({
 ...resolveCaretMicSettings(existing.caretMicSettings),
 ...incoming
 });
 const success = saveConfig({ caretMic: enabled, caretMicSettings: settings });
 if (!success) return { success: false };
 caretMic?.refresh?.();
 await broadcastSettingsChanged(sttService, updateTray);
 return { success: true, enabled, settings };
 });

 // ─── Opt-in GitHub Releases Updater ─────────────────────────────────────
 const isAppWindow = (event) => [windows.mainWindow, windows.settingsWindow]
   .some(w => w && !w.isDestroyed() && w.webContents === event.sender);
 const isSettingsWindow = (event) => !!windows.settingsWindow && !windows.settingsWindow.isDestroyed() &&
   windows.settingsWindow.webContents === event.sender;

 ipcMain.handle('get-update-state', (event) => {
   if (!isAppWindow(event) || !updater) return null;
   return updater.getState();
 });
 ipcMain.handle('check-for-updates', (event, manual = true) => {
   if (!isAppWindow(event) || !updater) return null;
   return updater.checkForUpdates({ manual: manual !== false });
 });
 ipcMain.handle('download-update', (event) => {
   if (!isSettingsWindow(event) || !updater) return { success: false, code: 'FORBIDDEN' };
   return updater.downloadUpdate();
 });
 ipcMain.handle('cancel-update-download', (event) => {
   if (!isSettingsWindow(event) || !updater) return null;
   return updater.cancelDownload();
 });
 ipcMain.handle('install-update', (event) => {
   if (!isSettingsWindow(event) || !updater) return { success: false, code: 'FORBIDDEN' };
   return updater.installUpdate();
 });
 ipcMain.handle('revert-to-previous-update', (event) => {
   if (!isSettingsWindow(event) || !updater) return { success: false, code: 'FORBIDDEN' };
   return updater.revertToPrevious();
 });
 ipcMain.handle('skip-update-version', (event, version) => {
   if (!isSettingsWindow(event) || !updater) return null;
   return updater.skipVersion(typeof version === 'string' ? version : '');
 });
 ipcMain.handle('open-update-release', (event) => {
   if (!isSettingsWindow(event) || !updater) return false;
   return updater.openReleasePage();
 });
 ipcMain.handle('set-auto-check-updates', async (event, enabled) => {
   if (!isSettingsWindow(event) || !updater) return null;
   const next = updater.setAutoCheck(enabled !== false);
   await broadcastSettingsChanged(sttService, updateTray);
   return next;
 });

 ipcMain.on('prepare-local-recording', (event, active) => {
 if (event.sender !== windows.mainWindow?.webContents) return;
 const config = loadConfig();
 if (config.sttEngine !== 'local') return;
 if (active === true) sttService.prepareRecording(config.localModelKey, localHint(config, getUiLanguage())).catch(() => {});
 else if (active === false) sttService.unloadAll().catch(() => {});
 });

 ipcMain.handle('get-model-catalog', () => sttService.getCatalog());

 ipcMain.handle('save-stt-config', async (event, settings = {}) => {
 const existing = loadConfig();
 const mergedSettings = { ...existing, ...settings };
 const stt = validateSttConfig(mergedSettings);
 const effectiveEcoMode = settings.ecoMode !== undefined ? settings.ecoMode !== false : existing.ecoMode !== false;
 const autoStopSeconds = Math.max(1.5, Math.min(5, Number(settings.autoStopSeconds ?? existing.autoStopSeconds) || 3.5));
 const silenceThreshold = Math.max(2, Math.min(100, Number(settings.silenceThreshold ?? existing.silenceThreshold) || 12));
 const idleOpacity = Math.max(0.1, Math.min(0.9, Number(settings.idleOpacity ?? existing.idleOpacity) || 0.65));
 const alwaysOnTop = settings.alwaysOnTop !== undefined ? settings.alwaysOnTop !== false : existing.alwaysOnTop !== false;
 const success = saveConfig({
 ...stt,
 outputMode: stt.outputMode || existing.outputMode || 'clipboard',
 autotypeMethod: stt.autotypeMethod || existing.autotypeMethod || 'unicode',
 pressEnter: settings.pressEnter !== undefined ? !!settings.pressEnter : (existing.pressEnter === true),
 alwaysCopyToClipboard: settings.alwaysCopyToClipboard !== undefined ? settings.alwaysCopyToClipboard !== false : (existing.alwaysCopyToClipboard !== false),
 autoStopEnabled: settings.autoStopEnabled !== undefined ? !!settings.autoStopEnabled : !!existing.autoStopEnabled,
 autoStopSeconds,
 silenceThreshold,
 ecoMode: effectiveEcoMode,
 alwaysOnTop,
 smoothMotion: typeof settings.smoothMotion === 'boolean' ? settings.smoothMotion : existing.smoothMotion === true,
 idleFadeEnabled: settings.idleFadeEnabled !== undefined ? settings.idleFadeEnabled !== false : existing.idleFadeEnabled !== false,
 idleOpacity,
 spacePaste: settings.spacePaste !== undefined ? !!settings.spacePaste : !!existing.spacePaste,
 pasteStyle: settings.pasteStyle === 'toast' ? 'toast' : (settings.pasteStyle !== undefined ? 'bubble' : (existing.pasteStyle === 'toast' ? 'toast' : 'bubble')),
 pasteKey: typeof settings.pasteKey === 'string' && settings.pasteKey.length > 0 && settings.pasteKey.length <= 12
 ? settings.pasteKey
 : (typeof existing.pasteKey === 'string' && existing.pasteKey.length <= 12 ? existing.pasteKey : ' '),
 playFinishSound: settings.playFinishSound !== undefined ? !!settings.playFinishSound : existing.playFinishSound !== false,
 saveRecordings: settings.saveRecordings !== undefined ? !!settings.saveRecordings : existing.saveRecordings === true,
 micDeviceId: typeof settings.micDeviceId === 'string' ? settings.micDeviceId : existing.micDeviceId || '',
 micDeviceLabel: typeof settings.micDeviceLabel === 'string' ? settings.micDeviceLabel : existing.micDeviceLabel || '',
 // History is opt-in. An unrelated settings save must never turn it
 // on merely because an older config omitted the field.
 historyEnabled: settings.historyEnabled !== undefined ? !!settings.historyEnabled : existing.historyEnabled === true,
 historyLimit: typeof settings.historyLimit === 'number' && settings.historyLimit > 0 ? settings.historyLimit : (existing.historyLimit || 50),
 uiLanguage: typeof settings.uiLanguage === 'string' && LOCALES[settings.uiLanguage] ? settings.uiLanguage : (existing.uiLanguage || mapUiLanguage(getUiLanguage())),
 widgetStyle: WIDGET_STYLES.includes(settings.widgetStyle) ? settings.widgetStyle : (WIDGET_STYLES.includes(existing.widgetStyle) ? existing.widgetStyle : 'crimson')
 });

 if (!success) return { success: false };
 if (windows.mainWindow && !windows.mainWindow.isDestroyed()) {
 // 'screen-saver' band matches ensureWidgetAlwaysOnTop(); the plain
 // level here used to silently downgrade the widget after every
 // save, letting fullscreen games cover/minimize it.
 if (alwaysOnTop) windows.mainWindow.setAlwaysOnTop(true, 'screen-saver');
 else windows.mainWindow.setAlwaysOnTop(false);
 }
 if (stt.sttEngine !== existing.sttEngine || stt.localTier !== existing.localTier || stt.localLanguage !== existing.localLanguage ||
 (effectiveEcoMode && existing.ecoMode === false)) await sttService.unloadAll();
 caretMic?.refresh?.();
 await broadcastSettingsChanged(sttService, updateTray);
 return { success: true };
 });

 // ─── Hotkey Handlers ───────────────────────────────────────────────────
 ipcMain.handle('get-hotkey', () => {
 const config = loadConfig();
 return formatHotkey(config.customHotkey || hotkeys.currentHotkeyConfig);
 });

 ipcMain.handle('start-recording-hotkey', async () => {
 return startRecordingHotkey();
 });

 // ─── Local Model Management ─────────────────────────────────────────────
 ipcMain.handle('check-model-downloaded', async (event, modelKey) => {
 // getStatus throws on unknown keys - report a safe negative instead of
 // rejecting into the renderer (same guard style as download/remove).
 if (typeof modelKey !== 'string' || !/^[a-z0-9-]{1,64}$/.test(modelKey)) {
 return { downloaded: false, available: false, reason: 'Invalid model key.', cachePath: null };
 }
 try {
 const status = await sttService.getStatus(modelKey);
 return { downloaded: status.installed, available: status.available, reason: status.reason, cachePath: status.cachePath };
 } catch (e) {
 return { downloaded: false, available: false, reason: sanitizeErrorMessage(e), cachePath: null };
 }
 });

 ipcMain.handle('download-local-model', async (event, modelKey) => {
 if (typeof modelKey !== 'string' || !/^[a-z0-9-]{1,64}$/.test(modelKey)) return { success: false, code: 'BAD_MODEL', error: 'Invalid model key.' };
 const result = await sttService.download(modelKey, data => {
 if (event.sender && !event.sender.isDestroyed()) event.sender.send('download-progress', data);
 });
 if (result.success) await broadcastModelsChanged(sttService, updateTray);
 return result;
 });

 ipcMain.handle('remove-local-model', async (event, modelKey) => {
 if (typeof modelKey !== 'string' || !/^[a-z0-9-]{1,64}$/.test(modelKey)) return { success: false, code: 'BAD_MODEL', error: 'Invalid model key.' };
 try {
 return await sttService.remove(modelKey);
 } catch (e) {
 // Disk-level failures (e.g. EPERM on locked files) must not reject
 // into the renderer and strand the catalog UI.
 return { success: false, code: 'REMOVE_FAILED', error: sanitizeErrorMessage(e) };
 } finally {
 await broadcastModelsChanged(sttService, updateTray);
 }
 });

 ipcMain.handle('cancel-local-model-download', async (event, modelKey) => {
 if (typeof modelKey === 'string' && modelKey) {
 sttService.cancelDownload(modelKey);
 } else {
 sttService.cancelAllDownloads();
 }
 return { success: true };
 });

 // ─── API Key Persistence ────────────────────────────────────────────────
 // Re-reads GEMINI_API_KEY from the live Windows environment (registry)
 // and refreshes process.env, so a key changed in System Properties while
 // the app runs is picked up the next time settings opens. The renderer
 // calls this when opening settings. Returns booleans only.
 ipcMain.handle('refresh-env-api-key', () => {
 const result = refreshGeminiApiKeyFromEnvironment();
 if (result.changed) {
 // No key material is logged - just the fact that the source moved.
 logger.info(`[main] env GEMINI_API_KEY refreshed | found: ${result.found}`);
 }
 return result;
 });

 async function changeOverride(event, encryptedApiKeys) {
 if (event.sender !== windows.settingsWindow?.webContents) return { success: false };
 const success = saveConfig({
 encryptedApiKeys, apiKey: undefined, apiKeys: undefined,
 modelCooldowns: {}, keyCooldowns: {}
 }, { immediate: true });
 if (success) await broadcastSettingsChanged(sttService, updateTray);
 return { success };
 }

 ipcMain.handle('save-api-key', (event, value) => {
 if (event.sender !== windows.settingsWindow?.webContents) return { success: false };
 const encrypted = protectOverride(value, safeStorage);
 return encrypted ? changeOverride(event, encrypted) : { success: false };
 });

 ipcMain.handle('remove-api-key', event => changeOverride(event, undefined));

 // ─── Audio Transcription ────────────────────────────────────────────────
 ipcMain.handle('transcribe-audio', async (event, request) => {
 if (!request || typeof request !== 'object') return { success: false, code: 'BAD_REQUEST', error: 'Invalid transcription request.' };
 const audioBytes = audioPayloadBytes(request);
 if (audioBytes > 62914560) return { success: false, code: 'AUDIO_TOO_LARGE', error: 'Audio payload exceeds size limit.' };
 const savedRecordingPath = await saveRecordingAudio(request);
 const config = loadConfig();
 const started = Date.now();
 const uiLang = request.uiLanguage || getUiLanguage();

 if (request?.engine === 'local') {
 logger.info(`[main] transcribe START | engine: local | model: ${request.modelKey || config.localModelKey} | pcmBytes: ${request.pcm ? request.pcm.byteLength : '?'}`);
 try {
 const r = await sttService.transcribe({
 engine: 'local',
 modelKey: request.modelKey || config.localModelKey,
 pcm: request.pcm,
 sampleRate: request.sampleRate || 16000,
 ecoMode: config.ecoMode !== false,
 uiLanguage: localHint(config, uiLang, request.modelKey)
 });
 if (!r.success) lastErrorText = `${r.code || 'ERR'}: ${r.error || ''}`;
 else {
 r.typed = delivery.lastDeliveryTyped;
 await appendTranscriptionToHistory(r, request, started, savedRecordingPath);
 }
 logger.info(`[main] transcribe DONE | engine: local | ok: ${!!r.success} | code: ${r.code || '?'} | ms: ${Date.now() - started}`);
 return r;
 } catch (e) {
 const message = sanitizeErrorMessage(e);
 lastErrorText = message;
 logger.error(`[main] transcribe THREW | engine: local | ${message.slice(0, 400)}`);
 return { success: false, code: 'TRANSCRIPTION_ERROR', error: message };
 }
 }

 logger.info(`[main] transcribe START | engine: gemini | mime: ${request?.mimeType || '?'}`);
 if (!request?.arrayBuffer) {
 return { success: false, code: 'BAD_REQUEST', error: 'Missing audio payload.' };
 }
 try {
 const r = await sttService.transcribe({
 engine: 'gemini',
 arrayBuffer: request.arrayBuffer,
 mimeType: request?.mimeType || 'audio/webm',
 uiLanguage: uiLang
 });
 if (!r.success) lastErrorText = `${r.code || 'ERR'}: ${r.error || ''}`;
 else {
 r.typed = delivery.lastDeliveryTyped;
 await appendTranscriptionToHistory(r, request, started, savedRecordingPath);
 }
 logger.info(`[main] transcribe DONE | engine: gemini | ok: ${!!r.success} | code: ${r.code || '?'} | ms: ${Date.now() - started}`);
 return r;
 } catch (e) {
 const message = sanitizeErrorMessage(e);
 lastErrorText = message;
 logger.error(`[main] transcribe THREW | engine: gemini | ${message.slice(0, 400)}`);
 return { success: false, code: 'TRANSCRIPTION_ERROR', error: message };
 }
 });

 // ─── Diagnostics, Recordings & History ──────────────────────────────────
 ipcMain.handle('copy-diagnostics', async () => {
 try {
 const cfg = loadConfig();
 const safe = { ...cfg };
 delete safe.apiKey; delete safe.apiKeys; delete safe.encryptedApiKeys;
 const NON_SECRET_KEYS = new Set(['localModelKey', 'pasteKey']);
 for (const k of Object.keys(safe)) if (!NON_SECRET_KEYS.has(k) && /key|token|secret/i.test(k)) safe[k] = '[REDACTED]';
 let tail = '';
 try {
 const logPath = path.join(canonicalUserDataPath, 'app.log');
 if (fs.existsSync(logPath)) {
 const txt = fs.readFileSync(logPath, 'utf8');
 tail = txt.split('\n').slice(-40).join('\n');
 }
 } catch (e) {}
 const report = [
 'VoiceToClipboard diagnostics (sanitized)',
 `version: ${require('../../package.json').version}`,
 `platform: ${process.platform} ${process.arch}`,
 `electron: ${process.versions.electron}`,
 `config: ${JSON.stringify(safe, null, 2)}`,
 `lastError: ${sanitizeErrorMessage(lastErrorText || 'none')}`,
 '--- recent app.log tail ---',
 sanitizeErrorMessage(tail),
 ].join('\n');
 clipboard.writeText(sanitizeErrorMessage(report));
 return { success: true };
 } catch (e) {
 return { success: false, code: 'DIAG_FAIL', error: sanitizeErrorMessage(e) };
 }
 });

 ipcMain.handle('open-recordings-folder', async () => {
 try {
 return await openRecordingsFolder();
 } catch (e) {
 return { success: false, error: sanitizeErrorMessage(e) };
 }
 });

 ipcMain.handle('history-list', (_e, query = '') => listHistory(query));
 ipcMain.handle('history-delete', (_e, id) => deleteHistory(id));
 ipcMain.handle('history-clear', () => clearHistory());
 ipcMain.handle('history-export', (event, format = 'json') => {
 const win = BrowserWindow.fromWebContents(event.sender) || windows.settingsWindow || windows.mainWindow;
 return exportHistory(win, format, (k) => L(k, null, getUiLanguage()));
 });

 ipcMain.handle('paste-text', async (event, text) => {
 if (!isAppWindow(event)) return { success: false };
 if (typeof text === 'string' && text) {
 const config = loadConfig();
 if (clipboard && typeof clipboard.writeText === 'function') {
 clipboard.writeText(text);
 }
 if (delivery.lastExternalHwnd) {
 delivery.pasteToTarget(delivery.lastExternalHwnd, text, !!config.pressEnter);
 }
 }
 return { success: true };
 });

 // ─── Fire-and-forget message channels ──────────────────────────────────
 ipcMain.on('bubble-paste', (event) => { if (isBubble(event)) handleBubblePaste(); });
 ipcMain.on('bubble-dismiss', (event) => { if (isBubble(event)) closePasteBubble(); });
 ipcMain.on('renderer-log', (_e, msg) => { logger.info(String(msg).slice(0, 4000)); });
 ipcMain.on('show-settings-window', () => {
 showSettingsWindow();
 });
 ipcMain.on('close-settings-window', () => {
 closeSettingsWindow(() => {
 sttService.cancelAllDownloads();
 settleHotkeyCapture();
 });
 });
 ipcMain.on('drag-start', (event) => { if (isWidget(event)) handleDragStart(); });
 ipcMain.on('drag-move', (event) => { if (isWidget(event)) handleDragMove(); });
 ipcMain.on('drag-end', (event) => { if (isWidget(event)) handleDragEnd(); });
 ipcMain.on('set-ignore-mouse', (event, ignore) => {
 if (!isWidget(event)) return;
 windows.mainWindow.setIgnoreMouseEvents(!!ignore, { forward: true });
 });
 ipcMain.on('widget-raise', (event) => {
 if (!isWidget(event)) return;
 if (loadConfig().alwaysOnTop !== false) {
 windows.mainWindow.setAlwaysOnTop(true, 'screen-saver');
 windows.mainWindow.moveTop();
 }
 });
}

module.exports = { registerIpcHandlers };
