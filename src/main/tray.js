// src/main/tray.js
// System tray icon and dynamic context menu management.

const { Tray, Menu, nativeImage, app } = require('electron');
const path = require('path');
const fs = require('fs');
const { loadConfig, getUiLanguage } = require('./config-store');
const { L } = require('./i18n');

let tray = null;

function trayMenuForState({ alwaysOnTop, liveDictation, caretMic }, callbacks) {
    const lang = getUiLanguage();
    return Menu.buildFromTemplate([
        {
            label: L('tray.toggle', null, lang),
            click: () => callbacks.onToggleRecording?.()
        },
        {
            label: L('tray.resetPosition', null, lang),
            click: () => callbacks.onResetPosition?.()
        },
        {
            label: L('tray.settings', null, lang),
            click: () => callbacks.onShowSettings?.()
        },
        {
            label: L('tray.checkUpdates', null, lang),
            click: () => callbacks.onCheckUpdates?.()
        },
        { type: 'separator' },
        {
            label: L('tray.alwaysOnTop', null, lang),
            type: 'checkbox',
            checked: alwaysOnTop,
            click: item => callbacks.onAlwaysOnTopChange?.(item.checked)
        },
        {
            label: L('tray.liveDictation', null, lang),
            type: 'checkbox',
            checked: liveDictation,
            click: item => callbacks.onLiveDictationChange?.(item.checked)
        },
        {
            label: L('tray.caretMic', null, lang),
            type: 'checkbox',
            checked: caretMic,
            click: item => callbacks.onCaretMicChange?.(item.checked)
        },
        { type: 'separator' },
        {
            label: L('tray.quit', null, lang),
            click: () => callbacks.onQuit ? callbacks.onQuit() : app.quit()
        }
    ]);
}

function fallbackTrayIcon() {
    const iconBase64 = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAACYSURBVDhPzZExDsMgDEVf6tCld+m+U0+To0TkAhUjy5ZIVUq/xI/tf3ADcM49+oA7Y/5hF5i71oO5G+269wP4jPntA0Tkg1Kq/wNEpAFKqQ9O1wZ8YEqzT9cGTFA3+3RtwAR1s0/XBkxQN/t0bcAER6v26dqACeq2eBtw07X/B1y/G/A13QGk688BpOv/Ac492gE24D70BUt0i16n37dGAAAAAElFTkSuQmCC';
    return nativeImage.createFromDataURL('data:image/png;base64,' + iconBase64);
}

function createTray(callbacks = {}) {
    // Re-initialization must not leak the previous Tray or stack duplicate
    // click listeners onto it.
    if (tray && !tray.isDestroyed()) {
        tray.destroy();
        tray = null;
    }
    const iconPath = path.join(__dirname, '../../build/icon.ico');
    let icon = fallbackTrayIcon();
    if (fs.existsSync(iconPath)) {
        const fromDisk = nativeImage.createFromPath(iconPath);
        // A corrupt/unreadable .ico decodes to an empty image, which renders as
        // an invisible tray icon; keep the bundled fallback in that case.
        if (!fromDisk.isEmpty()) icon = fromDisk;
    }
    tray = new Tray(icon);
    const lang = getUiLanguage();
    tray.setToolTip(L('tray.tooltip', null, lang));

    tray.setContextMenu(trayMenuForState(trayState(), callbacks));

    const toggleWindow = () => callbacks.onToggleWindow?.();
    tray.on('click', toggleWindow);
    tray.on('double-click', toggleWindow);

    return tray;
}

function updateTrayMenu(callbacks = {}) {
    if (tray && !tray.isDestroyed()) {
        const lang = getUiLanguage();
        tray.setToolTip(L('tray.tooltip', null, lang));
        tray.setContextMenu(trayMenuForState(trayState(), callbacks));
        }
    }

function trayState() {
    const config = loadConfig();
    return {
        alwaysOnTop: config.alwaysOnTop !== false,
        liveDictation: config.liveDictation !== false,
        caretMic: config.caretMic === true
    };
}

function destroyTray() {
    if (tray && !tray.isDestroyed()) {
        tray.destroy();
    }
    tray = null;
}

module.exports = {
    createTray,
    updateTrayMenu,
    destroyTray,
    get tray() { return tray; }
};
