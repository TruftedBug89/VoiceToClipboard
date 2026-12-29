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
const { ownWindowAt } = require('./foreground-window');
const { createLiveDictation, MAX_BLOCK_BYTES } = require('./live-dictation');
const { createRefiner, validateTwoPassSettings } = require('./refinement');
const { logger } = require('../../logger');
const { sanitizeErrorMessage } = require('../../stt/error-sanitizer');

const VALID_ENGINES = new Set(['local', 'gemini']);

/**
 * Registers the live dictation IPC handlers.
 * @param {object} context
 * @param {object} context.sttService
 * @param {Function} context.geminiTranscriber Cloud transcriber without delivery side effects.
 * @param {Function} [context.updateTray] Rebuilds the tray after the setting changes.
 * @param {object} [context.hooks] Input mic icon: `takeCaretTarget`, `onSessionStart`, `onSessionEnd`, `onUpdate`.
 * @returns {{ abortAll: () => void }} Handle used during shutdown.
 */
function startLiveDictation({ sttService, geminiTranscriber, updateTray = () => {}, hooks = {} }) {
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

  const refiner = createRefiner({
    sttService,
    geminiTranscriber,
    loadConfig,
    getApiKeys
  });

  const live = createLiveDictation({
    sttService,
    geminiTranscriber,
    refineSession: refiner.refine,
    typeInto: target.type,
    isTargetFocused: target.isFocused,
    focusTarget: (locked) => !!locked && win32.isWindow(locked.hwnd) && win32.setForegroundWindow(locked.hwnd),
    deliverFallback: delivery.deliverTranscriptionOutput,
    copyToClipboard: (text) => clipboard.writeText(text),
    loadConfig,
    onUpdate: (payload) => {
      hooks.onUpdate?.(payload);
      sendToWidget('live-update', payload);
    },
    // The widget stopped sending audio without ending the session: deliver what was said.
    onIdle: async (sessionId) => {
      const result = await endSession(sessionId, false);
      sendToWidget('live-update', { sessionId, kind: 'ended', result });
    },
    appendHistory: appendTranscriptionToHistory,
    saveRecording: saveRecordingAudio,
    pressEnter: () => win32.sendEnter()
  });

  const isWidget = (event) => !!windows.mainWindow && !windows.mainWindow.isDestroyed() &&
    event.sender === windows.mainWindow.webContents;
  let starting = false;
  let ending = null;

  ipcMain.handle('live-begin', async (event, options) => {
    if (!isWidget(event)) return { ok: false, code: 'FORBIDDEN' };
    const opts = options && typeof options === 'object' ? options : {};
    const fromCaret = opts.caretTarget === true;
    const fail = (code) => {
      if (fromCaret) hooks.onStartFailed?.();
      return { ok: false, code };
    };
    if (starting || ending || live.activeCount > 0) return fail('BUSY');
    starting = true;
    try {
      const config = loadConfig();
      const engine = VALID_ENGINES.has(opts.engine) ? opts.engine : config.sttEngine;
      if (engine === 'gemini' && getApiKeys().length === 0) return fail('NO_API_KEY');
      const modelKey = config.localModelKey;
      if (engine === 'local') {
        const status = await sttService.getStatus(modelKey).catch(() => null);
        if (!status?.available) return fail('MODEL_UNAVAILABLE');
        if (!status.installed) return fail('MODEL_NOT_DOWNLOADED');
      }
      if (live.activeCount > 0) return fail('BUSY');

      // With the hotkey the field itself is in front. When one of our windows has focus instead
      // (the mic was clicked), fall back to the last external window the user was working in.
      // Started from the input mic icon: type into the field that icon is attached to.
      const caretTarget = fromCaret ? hooks.takeCaretTarget?.() : null;
      const own = ownWindowAt(win32.getForegroundWindow());
      const captured = caretTarget || target.capture({
        useForeground: !own,
        fallbackHwnd: own ? delivery.lastExternalHwnd : null
      });
      if (captured) delivery.lastExternalHwnd = captured.hwnd;
      // Starting from the widget mic or caret icon leaves focus on our window. Give it back to
      // the field the user was working in so live typing can start immediately instead of waiting
      // for the session to end.
      if (!caretTarget && own && captured && !captured.password) {
        try { win32.setForegroundWindow(captured.hwnd); } catch (e) {}
      }

      const uiLanguage = typeof opts.uiLanguage === 'string' ? opts.uiLanguage : getUiLanguage();
      const refinement = await refiner.resolve({ engine, modelKey }).catch(() => ({ active: false }));
      const sessionId = live.begin({ engine, modelKey, uiLanguage, target: captured, hint: localHint(config, uiLanguage), refinement });
      hooks.onSessionStart?.(sessionId);
      const targetKind = captured ? (captured.password ? 'password' : 'field') : 'none';
      logger.info(`[main] live START | engine: ${engine} | model: ${modelKey} | target: ${targetKind} | twoPass: ${refinement.active ? (refinement.pass2Model || 'polish') : 'off'} | session: ${sessionId}`);
      return { ok: true, sessionId, target: targetKind };
    } finally {
      starting = false;
    }
  });

  ipcMain.on('live-audio', (event, sessionId, pcm, level) => {
    if (!isWidget(event) || !Number.isInteger(sessionId)) return;
    if (!(pcm instanceof ArrayBuffer) || pcm.byteLength === 0 || pcm.byteLength > MAX_BLOCK_BYTES || pcm.byteLength % 4 !== 0) return;
    if (typeof level !== 'number' || !Number.isFinite(level)) return;
    live.push(sessionId, new Float32Array(pcm), Math.max(0, Math.min(255, level)));
  });

  // Idle and a widget stop can overlap. Keep ownership through final delivery, even after
  // the audio session has left the manager, and never reset a newer pill for an unknown id.
  function endSession(sessionId, cancel) {
    if (ending?.sessionId === sessionId) {
      if (cancel && live.has(sessionId)) return live.end(sessionId, { cancel: true });
      return ending.result;
    }
    if (!live.has(sessionId)) return { success: false, code: 'NO_SESSION' };
    const started = Date.now();
    const result = live.end(sessionId, { cancel })
      .then((result) => {
        logger.info(`[main] live DONE | session: ${sessionId} | ok: ${!!result.success} | code: ${result.code || 'ok'} | phrases: ${result.phrases ?? 0} | rolls: ${result.rollCalls ?? 0} | previewMs: ${result.firstPreviewMs ?? '-'} | typed: ${result.typedChars ?? 0} | held: ${result.heldChars ?? 0} | ms: ${Date.now() - started}`);
        return result;
      })
      .catch((error) => {
        logger.error(`[main] live end failed | ${sanitizeErrorMessage(error)}`);
        return { success: false, code: 'TRANSCRIPTION_ERROR', error: sanitizeErrorMessage(error) };
      })
      .finally(() => {
        ending = null;
        hooks.onSessionEnd?.();
      });
    ending = { sessionId, result };
    return result;
  }

  ipcMain.handle('live-end', (event, sessionId, cancel) => {
    if (!isWidget(event) || !Number.isInteger(sessionId)) return { success: false, code: 'FORBIDDEN' };
    return endSession(sessionId, cancel === true);
  });

  ipcMain.handle('set-live-dictation', async (event, enabled) => {
    const sender = event.sender;
    const allowed = [windows.mainWindow, windows.settingsWindow]
      .some((window) => window && !window.isDestroyed() && window.webContents === sender);
    if (!allowed || typeof enabled !== 'boolean') return { success: false };
    if (!saveConfig({ liveDictation: enabled })) return { success: false };
    await windows.broadcastSettingsChanged(sttService, updateTray);
    return { success: true, liveDictation: loadConfig().liveDictation !== false };
  });

  ipcMain.handle('set-two-pass-settings', async (event, payload = {}) => {
    const allowed = [windows.mainWindow, windows.settingsWindow]
      .some((window) => window && !window.isDestroyed() && window.webContents === event.sender);
    if (!allowed) return { success: false };
    const existing = loadConfig();
    const next = validateTwoPassSettings(payload, existing);
    const saved = saveConfig(next);
    if (!saved) return { success: false };
    await windows.broadcastSettingsChanged(sttService, updateTray);
    const status = await refiner.getStatus().catch(() => ({ effectiveModelKey: null, installedKeys: [], hasGeminiKey: false }));
    return { success: true, ...next, ...status };
  });

  ipcMain.handle('get-refine-status', async (event) => {
    const allowed = [windows.mainWindow, windows.settingsWindow]
      .some((window) => window && !window.isDestroyed() && window.webContents === event.sender);
    if (!allowed) return null;
    return refiner.getStatus();
  });

  return { abortAll: live.abortAll, getRefineStatus: refiner.getStatus };
}

module.exports = { startLiveDictation };
