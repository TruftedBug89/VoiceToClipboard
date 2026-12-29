// main.js
// Lean entry point orchestrating Electron lifecycle, subsystems, and window services.

const { app, BrowserWindow, screen, Menu, dialog } = require('electron');
const startupProbe = process.argv.includes('--smoke-startup');
if (startupProbe) require('./src/main/startup-probe').isolate(app);
const { SttService } = require('./stt');
const { logger } = require('./logger');
const { sanitizeErrorMessage } = require('./stt/error-sanitizer');
const {
 canonicalUserDataPath,
 configPath,
 modelsDir,
 loadConfig,
 saveConfig,
 flushConfigImmediately,
 migrateLegacyConfig,
 migrateLegacyUserData
} = require('./src/main/config-store');
const { createGeminiTranscriber } = require('./src/main/gemini');
const {
 deliverTranscriptionOutput,
 initForegroundPolling,
 stopForegroundPolling
} = require('./src/main/delivery');
const windows = require('./src/main/windows');
const {
 createMainWindow,
 showSettingsWindow,
 resetWidgetPosition,
 ensureWidgetOnScreen,
 initWidgetHoverPoll,
 stopWidgetHoverPoll,
 broadcastSettingsChanged
} = windows;
const { createTray, updateTrayMenu } = require('./src/main/tray');
const { initHotkeys, stopHotkeys } = require('./src/main/hotkeys');
const { cleanupJunk } = require('./src/main/hygiene');
const { registerIpcHandlers } = require('./src/main/ipc');
const { startLiveDictation } = require('./src/main/live-ipc');
const { startCaretMic } = require('./src/main/caret-mic');
const { createUpdater } = require('./src/main/updater');
const { evaluateBootGuard, markBootHealthy, consumeRollbackTarget, restoreConfigIfBroken } = require('./src/main/update-guard');
const { spawn } = require('child_process');

// Use Chromium hardware compositing with its built-in software fallback.
// The widget/settings are frameless and never show a menu bar, so drop the
// default application menu entirely - it trims a little main-process memory.
Menu.setApplicationMenu(null);
app.commandLine.appendSwitch('js-flags', '--expose-gc --max-old-space-size=256');
app.setAppUserModelId('com.voicetoclipboard.app');
app.setPath('userData', canonicalUserDataPath);
logger.init(canonicalUserDataPath);

// Ensure single instance
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
 app.quit();
} else {
 app.on('second-instance', () => {
 // A second launch is an explicit request to find the running app.
 app.whenReady().then(() => {
 createMainWindow();
 ensureWidgetOnScreen();
 showSettingsWindow();
 });
 });

  const notifyGeminiFallback = (model) => {
  if (windows.mainWindow && !windows.mainWindow.isDestroyed()) {
  windows.mainWindow.webContents.send('gemini-fallback', model);
  }
  };
  const sttService = new SttService({
  modelsDir,
  copyText: text => deliverTranscriptionOutput(text),
  geminiTranscriber: createGeminiTranscriber({
  onFallback: notifyGeminiFallback,
  onDeliver: (text) => deliverTranscriptionOutput(text)
  })
  });

 // Single factory for tray callbacks: updateTrayMenu rebuilds the menu on
 // every toggle and createTray needs the same wiring, so share one source
 // of truth instead of two hand-copied callback objects.
 const makeTrayCallbacks = () => ({
 onToggleRecording: () => {
 if (windows.mainWindow && !windows.mainWindow.isDestroyed()) windows.mainWindow.webContents.send('toggle-recording');
 },
 onResetPosition: () => resetWidgetPosition(),
 onShowSettings: () => showSettingsWindow(),
 onCheckUpdates: () => {
 showSettingsWindow();
 updater.checkForUpdates({ manual: true }).catch(() => {});
 },
  onAlwaysOnTopChange: (checked) => {
  saveConfig({ alwaysOnTop: checked });
  if (windows.mainWindow && !windows.mainWindow.isDestroyed()) {
   if (checked) windows.mainWindow.setAlwaysOnTop(true, 'screen-saver');
   else windows.mainWindow.setAlwaysOnTop(false);
  }
  updateTray();
  broadcastSettingsChanged(sttService, updateTray);
  },
  onLiveDictationChange: (checked) => {
  if (!saveConfig({ liveDictation: checked })) return updateTray();
  broadcastSettingsChanged(sttService, updateTray).catch(() => logger.warn('[main] Live settings refresh failed'));
  },
  onCaretMicChange: (checked) => {
  saveConfig({ caretMic: checked });
  updateTray();
  caretMic.setEnabled();
  broadcastSettingsChanged(sttService, updateTray);
  },
 onQuit: () => app.quit(),
 onToggleWindow: () => {
 if (windows.mainWindow && !windows.mainWindow.isDestroyed()) {
 if (windows.mainWindow.isVisible()) windows.mainWindow.focus();
 else windows.mainWindow.show();
 }
 }
 });

 const updateTray = () => updateTrayMenu(makeTrayCallbacks());

  // Input mic icon (experiment): the widget runs the session, the icon only points at the field.
  const caretMic = startCaretMic({
  requestAction: (action) => {
  const window = windows.mainWindow;
  if (window && !window.isDestroyed()) window.webContents.send('caret-dictation', { action });
  }
  });
  const broadcastUpdateStatus = (state) => {
  for (const w of [windows.mainWindow, windows.settingsWindow]) {
  if (w && !w.isDestroyed()) w.webContents.send('update-status', state);
  }
  };
  const updater = createUpdater({ onStatus: broadcastUpdateStatus });
  registerIpcHandlers({ sttService, updateTray, caretMic, updater });
  // Live dictation delivers each phrase itself, so its cloud transcriber never routes output.
  const liveDictation = startLiveDictation({
  sttService,
  geminiTranscriber: createGeminiTranscriber({ onFallback: notifyGeminiFallback, onDeliver: () => ({}) }),
  updateTray,
  hooks: {
  takeCaretTarget: caretMic.takeTarget,
  onStartFailed: () => caretMic.startFailed(),
  onSessionStart: () => caretMic.setSession(true),
  onSessionEnd: () => caretMic.setSession(false),
  onUpdate: (payload) => caretMic.updateProgress(payload)
  }
  });

 app.whenReady().then(async () => {
 if (startupProbe) {
 await require('./src/main/startup-probe').check(app, windows, sttService);
 return;
 }
 // Resolve a legacy config before the first default write. This keeps
 // portable/older installs intact and makes first-run detection honest.
 try {
 await migrateLegacyConfig();
 } catch (error) {
 logger.error(`[main] config migration failed | ${sanitizeErrorMessage(error)}`);
 }
 if (process.argv.includes('--smooth-motion')) saveConfig({ smoothMotion: true });

 const cfg = loadConfig();
 const appVersion = require('./package.json').version;
 if (app.isPackaged && !startupProbe) {
 const guard = evaluateBootGuard(canonicalUserDataPath, appVersion);
 if (guard.action === 'rollback' && guard.state?.previousExe) {
 restoreConfigIfBroken(configPath);
 logger.error(`[main] update ${appVersion} failed to start twice - rolling back to ${guard.state.previousVersion}`);
 try {
 app.releaseSingleInstanceLock();
 const child = spawn(guard.state.previousExe, ['--rolled-back'], { detached: true, stdio: 'ignore' });
 child.unref();
 } catch {}
 app.exit(0);
 return;
 }
 if (guard.action === 'monitor') {
 const rollbackOnCrash = () => {
 const exe = consumeRollbackTarget(canonicalUserDataPath, appVersion);
 if (!exe) return;
 restoreConfigIfBroken(configPath);
 try {
 app.releaseSingleInstanceLock();
 const child = spawn(exe, ['--rolled-back'], { detached: true, stdio: 'ignore' });
 child.unref();
 } catch {}
 app.exit(1);
 };
 process.once('uncaughtException', rollbackOnCrash);
 setTimeout(() => {
 process.removeListener('uncaughtException', rollbackOnCrash);
 markBootHealthy(canonicalUserDataPath, appVersion);
 }, 8000).unref();
 }
 }
 logger.info(`[main] startup | version: ${appVersion} | engine: ${cfg.sttEngine} | localTier: ${cfg.localTier} | style: ${cfg.widgetStyle} | threshold: ${cfg.silenceThreshold} | autoStop: ${cfg.autoStopEnabled} (${cfg.autoStopSeconds}s) | outputMode: ${cfg.outputMode || 'clipboard'} | uiLang: ${cfg.uiLanguage}`);

 createMainWindow();
 createTray(makeTrayCallbacks());

 initHotkeys({
 onToggleRecording: () => {
 if (windows.mainWindow && !windows.mainWindow.isDestroyed()) windows.mainWindow.webContents.send('toggle-recording');
 }
 });

 initWidgetHoverPoll();
 initForegroundPolling(() => windows.mainWindow);

 screen.on('display-removed', () => ensureWidgetOnScreen());
 screen.on('display-metrics-changed', () => ensureWidgetOnScreen());

 app.on('activate', () => {
 if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
 });

 // Background preparation. Runs AFTER the widget is visible so startup
 // stays fast; each step degrades gracefully and can never block the UI.
 const backgroundPrepare = async () => {
 try {
 // Model-file migration can be substantial, so keep it off the
 // launch path after the config-only migration above.
 await migrateLegacyUserData();
 await sttService.prepare();
 await cleanupJunk(sttService);
 await updater.cleanupOldDownloads();
 } catch (error) {
 const message = sanitizeErrorMessage(error);
 logger.error(`[main] startup preparation failed | ${message}`);
 }
 await broadcastSettingsChanged(sttService, updateTray);
 };
 backgroundPrepare().catch(() => logger.warn('[main] Background preparation failed.'));
 if (cfg.autoCheckUpdates !== false) {
 setTimeout(() => {
 updater.checkForUpdates({ manual: false }).catch(() => {});
 }, 8000).unref();
 }
 }).catch(() => {
 if (startupProbe) return app.exit(1);
 if (app.isPackaged) {
 const appVersion = require('./package.json').version;
 const exe = consumeRollbackTarget(canonicalUserDataPath, appVersion);
 if (exe) {
 restoreConfigIfBroken(configPath);
 try {
 app.releaseSingleInstanceLock();
 const child = spawn(exe, ['--rolled-back'], { detached: true, stdio: 'ignore' });
 child.unref();
 } catch {}
 return app.exit(1);
 }
 }
 dialog.showErrorBox('VoiceToClipboard', 'Startup failed. Please reopen VoiceToClipboard. If the problem persists, reinstall the app.');
 app.quit();
 });

 let isQuitting = false;
 // Shutdown contract: before-quit preventDefaults exactly once, runs the
 // synchronous config flush FIRST, then best-effort async teardown with a
 // 1500ms watchdog. If the native sherpa unload hangs, app.exit(0) kills
 // every child process (GPU/renderers) immediately - no zombie lingering.
 // The isQuitting guard makes the app.quit() inside .finally() re-enter
 // before-quit and fall straight through without preventDefault, so quit
 // can never loop or race window-all-closed.
 app.on('before-quit', (event) => {
 if (isQuitting) return;
 event.preventDefault();
 isQuitting = true;
 flushConfigImmediately();
 stopForegroundPolling();
 stopWidgetHoverPoll();
    stopHotkeys();
    sttService.cancelAllDownloads();
    updater.cancelDownload();
    liveDictation.abortAll();
    caretMic.stop();
 const shutdownWatchdog = setTimeout(() => {
 logger.error('[main] graceful shutdown stalled for 1500ms - forcing exit (config already flushed)');
 app.exit(0);
 }, 1500);
 // Deferred through Promise.resolve so even a synchronous throw from
 // unloadAll lands in the catch/watchdog path instead of escaping
 // this handler and skipping the finally() quit.
 Promise.resolve()
 .then(() => sttService.unloadAll())
 .catch(error => logger.error(`[main] shutdown cleanup failed | ${sanitizeErrorMessage(error)}`))
 .finally(() => {
 clearTimeout(shutdownWatchdog);
 app.quit();
 });
 });

 app.on('window-all-closed', () => {
 if (process.platform !== 'darwin') app.quit();
 });

 process.on('uncaughtException', (err) => {
 const message = sanitizeErrorMessage(err);
 console.error('MAIN UNCAUGHT:', message);
 logger.error(`[main] uncaught exception | ${message}`);
 });
 process.on('unhandledRejection', (reason) => {
 const message = sanitizeErrorMessage(reason);
 console.error('MAIN UNHANDLED REJECTION:', message);
 logger.error(`[main] unhandled rejection | ${message}`);
 });
}
