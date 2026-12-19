// src/main/live-ipc.js
// IPC surface for live dictation: session start, streamed audio, session end and the setting toggle.
// Only the widget window may run a session; the audio payload is validated before it reaches a session.

const { ipcMain, BrowserWindow, clipboard } = require('electron');
const win32 = require('../../win32');
const { localHint } = require('../../stt/config');
const { loadConfig, saveConfig, getApiKeys, getUiLanguage } = require('./config-store');
const { appendTranscriptionToHistory } = require('./history-store');
const { saveRecordingAudio } = require('./recordings-store');
const delivery = require('./delivery');
const windows = require('./windows');
const { createLiveTarget } = require('./live-target');
const { createLiveDictation, MAX_BLOCK_BYTES } = require('./live-dictation');
const { logger } = require('../../logger');
const { sanitizeErrorMessage } = require('../../stt/error-sanitizer');

const VALID_ENGINES = new Set(['local', 'gemini']);

/**
 * Registers the live dictation IPC handlers.
 * @param {object} context
 * @param {object} context.sttService
 * @param {Function} context.geminiTranscriber Cloud transcriber without delivery side effects.
 * @param {Function} [context.updateTray] Rebuilds the tray after the setting changes.
 * @returns {{ abortAll: () => void }} Handle used during shutdown.
 */
function startLiveDictation({ sttService, geminiTranscriber, updateTray = () => {} }) {
  const target = createLiveTarget({
    getForegroundWindow: win32.getForegroundWindow,
    windowAddress: win32.windowAddress,
    getFocusInfo: win32.getFocusInfo,
    isWindow: win32.isWindow,
    typeUnicodeText: win32.typeUnicodeText
  });

  const sendToWidget = (channel, payload) => {
    const window = windows.mainWindow;
    if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
  };

  const live = createLiveDictation({
    sttService,
    geminiTranscriber,
    typeInto: target.type,
    isTargetFocused: target.isFocused,
    deliverFallback: delivery.deliverTranscriptionOutput,
    copyToClipboard: (text) => clipboard.writeText(text),
    loadConfig,
    onUpdate: (payload) => sendToWidget('live-update', payload),
    // The widget stopped sending audio without ending the session: deliver what was said.
    onIdle: async (sessionId) => {
      const result = await live.end(sessionId);
      sendToWidget('live-update', { sessionId, kind: 'ended', result });
    },
    appendHistory: appendTranscriptionToHistory,
    saveRecording: saveRecordingAudio,
    pressEnter: () => win32.sendEnter()
  });

  const isWidget = (event) => !!windows.mainWindow && !windows.mainWindow.isDestroyed() &&
    event.sender === windows.mainWindow.webContents;

  ipcMain.handle('live-begin', async (event, options) => {
    if (!isWidget(event)) return { ok: false, code: 'FORBIDDEN' };
    if (live.activeCount > 0) return { ok: false, code: 'BUSY' };
    const opts = options && typeof options === 'object' ? options : {};
    const config = loadConfig();
    const engine = VALID_ENGINES.has(opts.engine) ? opts.engine : config.sttEngine;
    if (engine === 'gemini' && getApiKeys().length === 0) return { ok: false, code: 'NO_API_KEY' };
    const modelKey = config.localModelKey;
    if (engine === 'local') {
      const status = await sttService.getStatus(modelKey).catch(() => null);
      if (!status?.available) return { ok: false, code: 'MODEL_UNAVAILABLE' };
      if (!status.installed) return { ok: false, code: 'MODEL_NOT_DOWNLOADED' };
    }

    // With the hotkey the field itself is in front. When one of our windows has focus instead
    // (the mic was clicked), fall back to the last external window the user was working in.
    const own = BrowserWindow.getFocusedWindow();
    const captured = target.capture({
      useForeground: !own,
      fallbackHwnd: own ? delivery.lastExternalHwnd : null
    });
    if (captured) delivery.lastExternalHwnd = captured.hwnd;

    const uiLanguage = typeof opts.uiLanguage === 'string' ? opts.uiLanguage : getUiLanguage();
    const sessionId = live.begin({ engine, modelKey, uiLanguage, target: captured, hint: localHint(config, uiLanguage) });
    const targetKind = captured ? (captured.password ? 'password' : 'field') : 'none';
    logger.info(`[main] live START | engine: ${engine} | model: ${modelKey} | target: ${targetKind} | session: ${sessionId}`);
    return { ok: true, sessionId, target: targetKind };
  });

  ipcMain.on('live-audio', (event, sessionId, pcm, level) => {
    if (!isWidget(event) || !Number.isInteger(sessionId)) return;
    if (!(pcm instanceof ArrayBuffer) || pcm.byteLength === 0 || pcm.byteLength > MAX_BLOCK_BYTES || pcm.byteLength % 4 !== 0) return;
    if (typeof level !== 'number' || !Number.isFinite(level)) return;
    live.push(sessionId, new Float32Array(pcm), Math.max(0, Math.min(255, level)));
  });

  ipcMain.handle('live-end', (event, sessionId, cancel) => {
    if (!isWidget(event) || !Number.isInteger(sessionId)) return { success: false, code: 'FORBIDDEN' };
    const started = Date.now();
    return live.end(sessionId, { cancel: cancel === true })
      .then((result) => {
        logger.info(`[main] live DONE | session: ${sessionId} | ok: ${!!result.success} | code: ${result.code || 'ok'} | phrases: ${result.phrases ?? 0} | rolls: ${result.rollCalls ?? 0} | previewMs: ${result.firstPreviewMs ?? '-'} | typed: ${result.typedChars ?? 0} | held: ${result.heldChars ?? 0} | ms: ${Date.now() - started}`);
        return result;
      })
      .catch((error) => {
        logger.error(`[main] live end failed | ${sanitizeErrorMessage(error)}`);
        return { success: false, code: 'TRANSCRIPTION_ERROR', error: sanitizeErrorMessage(error) };
      });
  });

  ipcMain.handle('set-live-dictation', async (event, enabled) => {
    const sender = event.sender;
    const allowed = [windows.mainWindow, windows.settingsWindow]
      .some((window) => window && !window.isDestroyed() && window.webContents === sender);
    if (!allowed) return { success: false };
    saveConfig({ liveDictation: enabled !== false });
    await windows.broadcastSettingsChanged(sttService, updateTray);
    return { success: true };
  });

  return { abortAll: live.abortAll };
}

module.exports = { startLiveDictation };
