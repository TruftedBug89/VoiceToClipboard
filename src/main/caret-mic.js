// src/main/caret-mic.js
// Experiment: a tiny non-focus-stealing mic pill floats above the focused text field.
// It fades out when the field loses focus, rises smoothly at the next field, and turns into
// centered stop + cancel controls with a live character counter while dictating.

const { app, BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const win32 = require('../../win32');
const windows = require('./windows');
const { loadConfig, getUiLanguage } = require('./config-store');
const { L } = require('./i18n');
const { createLiveTarget } = require('./live-target');
const { resolveCaretMicSettings } = require('./caret-mic-settings');
const { ownWindowAt } = require('./foreground-window');
const {
  WINDOW, shouldSkipTarget, pillWidthFor, computeWindowBounds, isCursorOverPill, pickPhysicalAnchor
} = require('./caret-mic-layout');
const { logger } = require('../../logger');

// The widget must confirm the session within this time, or the icon returns to idle.
const START_TIMEOUT_MS = 6000;
const DEBUG_CARET = process.env.VTC_DEBUG_CARET === '1';

/**
 * Starts the input mic icon.
 * @param {object} deps
 * @param {(action: 'start'|'stop'|'cancel') => void} deps.requestAction Asks the widget to act.
 */
function startCaretMic({ requestAction }) {
  const target = createLiveTarget({
    getForegroundWindow: win32.getForegroundWindow,
    windowAddress: win32.windowAddress,
    getFocusInfo: win32.getFocusInfo,
    isWindow: win32.isWindow,
    typeUnicodeText: win32.typeUnicodeText
  });
  const initialConfig = loadConfig();
  let options = resolveCaretMicSettings(initialConfig.caretMicSettings);
  let enabledFlag = initialConfig.caretMic === true;
  let pollIntervalMs = options.pollMs;
  let currentStyleKey = '';
  let pill = null;
  let timer = null;
  let shown = false;
  let pageReady = false;
  let fadeTimer = null;
  let autoHideTimer = null;
  let startTimer = null;
  let recordingFromPill = false;
  let sessionActive = false;
  let attached = null;
  let pendingAttach = null;
  let dismissedIdentity = null;
  let lastFgAddress = 0n;
  let idlePollToggle = false;
  let mouseIgnored = true;
  let currentState = { mode: 'hidden', chars: 0 };
  let lastDiag = '';

  function diag(line) {
    if (!DEBUG_CARET || line === lastDiag) return;
    lastDiag = line;
    logger.info(`[caret-mic] ${line}`);
  }

  function enabled() {
    return win32.available && enabledFlag;
  }

  function buildLabels() {
    const lang = getUiLanguage();
    return {
      group: L('caret.aria.group', null, lang),
      start: L('caret.aria.start', null, lang),
      startTitle: L('caret.tip.start', null, lang),
      stop: L('caret.aria.stop', null, lang),
      stopTitle: L('caret.tip.stop', null, lang),
      cancel: L('caret.aria.cancel', null, lang),
      cancelTitle: L('caret.tip.cancel', null, lang)
    };
  }

  function buildStyle() {
    const config = loadConfig();
    const widgetStyle = ['crimson', 'ocean', 'aurora', 'terminal'].includes(config.widgetStyle)
      ? config.widgetStyle : 'crimson';
    const palette = options.palette === 'match' ? widgetStyle : options.palette;
    return { ...options, palette, labels: buildLabels() };
  }

  function syncStyle(force = false) {
    const style = buildStyle();
    const key = JSON.stringify(style);
    if (!force && key === currentStyleKey) return;
    currentStyleKey = key;
    if (pill && !pill.isDestroyed() && pageReady) {
      pill.webContents.send('caret-mic-style', style);
    }
  }

  function clearAutoHide() {
    clearTimeout(autoHideTimer);
    autoHideTimer = null;
  }

  function armAutoHide() {
    clearAutoHide();
    if (!shown || fadeTimer || sessionActive || recordingFromPill || !options.autoHideMs) return;
    const expectedIdentity = attached ? attached.identity : null;
    if (!expectedIdentity) return;
    autoHideTimer = setTimeout(() => {
      autoHideTimer = null;
      if (!shown || fadeTimer || sessionActive || recordingFromPill) return;
      if (!attached || attached.identity !== expectedIdentity) return;
      if (pill && !pill.isDestroyed() && isCursorOverPill(
        screen.getCursorScreenPoint(),
        pill.getBounds(),
        pillWidthFor(false, options),
        options.scale
      )) {
        // Keep waiting while hovered so a brief enter/leave between ticks can never strand the pill.
        armAutoHide();
        return;
      }
      dismissedIdentity = expectedIdentity;
      pendingAttach = null;
      fadeOut();
    }, options.autoHideMs);
  }

  function refreshConfig() {
    const config = loadConfig();
    enabledFlag = config.caretMic === true;
    const prevAutoHideMs = options.autoHideMs;
    const next = resolveCaretMicSettings(config.caretMicSettings);
    if (JSON.stringify(next) !== JSON.stringify(options)) {
      options = next;
      if (attached && shown && !fadeTimer) place(attached.point);
      syncMouse();
      if (next.autoHideMs !== prevAutoHideMs && shown && !fadeTimer && !sessionActive && !recordingFromPill) {
        if (!next.autoHideMs) clearAutoHide();
        else if (mouseIgnored) armAutoHide();
      }
    }
    syncStyle();
    if (options.pollMs !== pollIntervalMs && timer) {
      clearInterval(timer);
      pollIntervalMs = options.pollMs;
      timer = setInterval(tick, pollIntervalMs);
    }
  }

  function sendState(mode, chars = 0) {
    currentState = { mode, chars };
    if (pill && !pill.isDestroyed() && pageReady) {
      pill.webContents.send('caret-mic-state', currentState);
    }
  }

  function setIgnored(ignore) {
    if (!pill || pill.isDestroyed() || mouseIgnored === ignore) return;
    mouseIgnored = ignore;
    pill.setIgnoreMouseEvents(ignore, { forward: true });
  }

  function ensurePill() {
    if (pill && !pill.isDestroyed()) return pill;
    pill = new BrowserWindow({
      width: WINDOW.width,
      height: WINDOW.height,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      transparent: true,
      hasShadow: false,
      skipTaskbar: true,
      // WS_EX_NOACTIVATE: clicking start/stop/cancel never steals keyboard focus from the input.
      focusable: false,
      alwaysOnTop: true,
      webPreferences: {
        preload: path.join(__dirname, '../../caret-mic-preload.js'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: false,
        backgroundThrottling: false
      }
    });
    pill.setAlwaysOnTop(true, 'screen-saver');
    pill.setIgnoreMouseEvents(true, { forward: true });
    mouseIgnored = true;
    pageReady = false;
    pill.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    pill.webContents.on('will-navigate', (event) => event.preventDefault());
    pill.webContents.once('did-finish-load', () => {
      pageReady = true;
      if (pill && !pill.isDestroyed()) {
        pill.webContents.send('caret-mic-state', currentState);
        syncStyle(true);
      }
    });
    pill.loadFile(path.join(__dirname, '../../caret-mic.html')).catch(() => {});
    pill.on('closed', () => {
      pill = null; shown = false; pageReady = false; mouseIgnored = true;
      fadeTimer = null; clearAutoHide(); pendingAttach = null;
    });
    return pill;
  }

  function place(point) {
    const win = ensurePill();
    const area = screen.getDisplayNearestPoint(point).workArea;
    win.setBounds(computeWindowBounds(point, options, area));
  }

  function syncMouse() {
    if (!pill || pill.isDestroyed()) return;
    const wasHovered = !mouseIgnored;
    const inside = shown && !fadeTimer && enabled() && isCursorOverPill(
      screen.getCursorScreenPoint(),
      pill.getBounds(),
      pillWidthFor(recordingFromPill, options),
      options.scale
    );
    setIgnored(!inside);
    if (inside) {
      clearAutoHide();
    } else if (wasHovered && shown && !fadeTimer && !sessionActive && !recordingFromPill) {
      armAutoHide();
    }
  }

  function showTarget(nextTarget, point, identity) {
    clearTimeout(fadeTimer);
    fadeTimer = null;
    clearAutoHide();
    pendingAttach = null;
    dismissedIdentity = null;
    attached = { target: nextTarget, point, identity };
    const win = ensurePill();
    place(point);
    if (!shown) {
      sendState('hidden');
      win.showInactive();
      shown = true;
    }
    sendState('idle');
    syncMouse();
    if (mouseIgnored) armAutoHide();
  }

  function fadeOut() {
    clearAutoHide();
    if (fadeTimer) return;
    if (!pill || pill.isDestroyed() || !shown) {
      shown = false;
      sendState('hidden');
      setIgnored(true);
      attached = null;
      return;
    }
    sendState('hidden');
    setIgnored(true);
    const fadeMs = options.animations ? options.fadeMs : 0;
    fadeTimer = setTimeout(() => {
      fadeTimer = null;
      if (pill && !pill.isDestroyed()) pill.hide();
      shown = false;
      attached = null;
      const pending = pendingAttach;
      pendingAttach = null;
      if (pending && pending.identity !== dismissedIdentity && !sessionActive && !recordingFromPill &&
          enabled() && win32.isWindow(pending.target.hwnd) && target.isFocused(pending.target)) {
        showTarget(pending.target, pending.point, pending.identity);
      }
    }, Math.max(0, fadeMs));
  }

  function anchorFor(captured) {
    const physical = pickPhysicalAnchor(captured, win32.getWindowRect(captured.hwnd), win32.getCursorPos());
    const dip = screen.screenToDipPoint(physical);
    return { x: Math.round(dip.x), y: Math.round(dip.y) };
  }

  function restoreForeground(hwnd) {
    try {
      return !!win32.isWindow(hwnd) && win32.setForegroundWindow(hwnd);
    } catch {
      return false;
    }
  }

  function tick() {
    if (!app.isReady()) return;
    if (!enabled()) {
      if (shown && !fadeTimer && !recordingFromPill) fadeOut();
      return;
    }
    syncMouse();
    if (sessionActive || recordingFromPill) {
      if (sessionActive && !recordingFromPill && shown && !fadeTimer) {
        pendingAttach = null;
        fadeOut();
      }
      return;
    }
    const fgHwnd = win32.getForegroundWindow();
    const fgAddress = win32.windowAddress(fgHwnd);
    const own = ownWindowAt(fgHwnd);
    if (own && own === pill) return;
    if (own) {
      diag('own-window-focused');
      lastFgAddress = fgAddress;
      dismissedIdentity = null;
      pendingAttach = null;
      if (shown && !fadeTimer) fadeOut();
      return;
    }
    // When the pill is hidden and the foreground window did not change, cut Win32 focus-info
    // polling in half so we make far fewer OS queries while idle.
    const fgChanged = fgAddress !== lastFgAddress;
    lastFgAddress = fgAddress;
    if (!shown && !fadeTimer && !fgChanged) {
      idlePollToggle = !idlePollToggle;
      if (idlePollToggle) return;
    } else {
      idlePollToggle = false;
    }
    const captured = target.capture({ useForeground: true });
    if (!captured || shouldSkipTarget(captured, options.strictFields)) {
      diag(`no-field | captured=${!!captured}`);
      dismissedIdentity = null;
      pendingAttach = null;
      if (shown && !fadeTimer) fadeOut();
      if (!shown) attached = null;
      return;
    }
    const identity = `${captured.address}:${captured.focusAddress}`;
    diag(`field | class=${captured.className} caret=${!!captured.caret}`);
    if (dismissedIdentity !== null) {
      if (dismissedIdentity === identity) return;
      dismissedIdentity = null;
    }
    if (fadeTimer) {
      if (attached && attached.identity === identity) {
        clearTimeout(fadeTimer);
        fadeTimer = null;
        pendingAttach = null;
        sendState('idle');
        syncMouse();
        if (mouseIgnored) armAutoHide();
      } else {
        pendingAttach = { target: captured, point: anchorFor(captured), identity };
      }
      return;
    }
    if (shown && attached && attached.identity === identity) return;
    const next = { target: captured, point: anchorFor(captured), identity };
    if (!shown) {
      showTarget(next.target, next.point, next.identity);
      return;
    }
    pendingAttach = next;
    fadeOut();
  }

  function revertToIdle() {
    recordingFromPill = false;
    clearTimeout(startTimer);
    startTimer = null;
    if (!attached || !win32.isWindow(attached.target.hwnd) || !target.isFocused(attached.target)) {
      pendingAttach = null;
      if (shown) fadeOut();
      else attached = null;
      return;
    }
    if (!shown) showTarget(attached.target, attached.point, attached.identity);
    else {
      sendState('idle', 0);
      syncMouse();
      if (mouseIgnored) armAutoHide();
    }
  }

  function startFromPill() {
    if (sessionActive || recordingFromPill || !attached || !win32.isWindow(attached.target.hwnd)) return;
    recordingFromPill = true;
    dismissedIdentity = null;
    pendingAttach = null;
    clearTimeout(fadeTimer);
    fadeTimer = null;
    clearAutoHide();
    sendState('recording', 0);
    syncMouse();
    clearTimeout(startTimer);
    startTimer = setTimeout(() => {
      if (recordingFromPill && !sessionActive) revertToIdle();
    }, START_TIMEOUT_MS);
    if (win32.windowAddress(win32.getForegroundWindow()) !== attached.target.address) {
      restoreForeground(attached.target.hwnd);
    }
    requestAction('start');
  }

  const onHover = (event) => {
    if (!pill || pill.isDestroyed() || event.sender !== pill.webContents) return;
    syncMouse();
  };
  const onAction = (event, action) => {
    if (!pill || pill.isDestroyed() || event.sender !== pill.webContents) return;
    if (action === 'start') startFromPill();
    else if (action === 'stop' || action === 'cancel') {
      if (action === 'stop' && attached &&
          win32.windowAddress(win32.getForegroundWindow()) !== attached.target.address) {
        restoreForeground(attached.target.hwnd);
      }
      requestAction(action);
      if (action === 'cancel' && !sessionActive && recordingFromPill) revertToIdle();
    }
  };
  const onStartFailedIpc = (event) => {
    if (!windows.mainWindow || windows.mainWindow.isDestroyed() ||
        event.sender !== windows.mainWindow.webContents) return;
    if (recordingFromPill && !sessionActive) revertToIdle();
  };

  ipcMain.on('caret-mic-hover', onHover);
  ipcMain.on('caret-mic-action', onAction);
  ipcMain.on('caret-mic-start-failed', onStartFailedIpc);

  function refresh() {
    refreshConfig();
    if (!enabled() && !sessionActive && !recordingFromPill) {
      pendingAttach = null;
      if (shown) fadeOut();
    }
  }

  timer = setInterval(tick, pollIntervalMs);

  return {
    takeTarget() {
      return attached && win32.isWindow(attached.target.hwnd) ? attached.target : null;
    },
    startFailed() {
      if (recordingFromPill && !sessionActive) revertToIdle();
    },
    setSession(active) {
      if (active) {
        sessionActive = true;
        clearAutoHide();
        clearTimeout(startTimer);
        startTimer = null;
        if (recordingFromPill) {
          sendState('recording', 0);
          syncMouse();
        } else {
          pendingAttach = null;
          if (shown && !fadeTimer) fadeOut();
        }
        return;
      }
      sessionActive = false;
      clearTimeout(startTimer);
      startTimer = null;
      if (!recordingFromPill) return;
      recordingFromPill = false;
      const keep = !!attached && win32.isWindow(attached.target.hwnd) && target.isFocused(attached.target);
      if (keep) {
        if (!shown) showTarget(attached.target, attached.point, attached.identity);
        else {
          sendState('idle', 0);
          syncMouse();
          if (mouseIgnored) armAutoHide();
        }
      } else {
        pendingAttach = null;
        if (shown) fadeOut();
        else attached = null;
      }
    },
    updateProgress(payload) {
      if (!recordingFromPill || !payload || typeof payload.chars !== 'number') return;
      sendState('recording', payload.chars);
    },
    setEnabled: refresh,
    refresh,
    stop() {
      clearInterval(timer);
      clearTimeout(startTimer);
      clearTimeout(fadeTimer);
      clearAutoHide();
      timer = null;
      startTimer = null;
      fadeTimer = null;
      ipcMain.removeListener('caret-mic-hover', onHover);
      ipcMain.removeListener('caret-mic-action', onAction);
      ipcMain.removeListener('caret-mic-start-failed', onStartFailedIpc);
      if (pill && !pill.isDestroyed()) pill.destroy();
      pill = null;
      shown = false;
      pageReady = false;
      attached = null;
      pendingAttach = null;
      dismissedIdentity = null;
    }
  };
}

module.exports = { startCaretMic };
