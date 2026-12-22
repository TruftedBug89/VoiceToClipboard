// src/main/foreground-window.js
// Real Win32 foreground-window ownership check. Electron's BrowserWindow.getFocusedWindow()
// can stay stuck on an always-on-top widget that was opened from the background, so compare
// the native foreground handle against every BrowserWindow handle instead.

const electron = require('electron');
const BrowserWindow = electron && typeof electron === 'object' ? electron.BrowserWindow : null;
const win32 = require('../../win32');

/**
 * Stable address of an Electron BrowserWindow native handle.
 * @param {object} window
 * @returns {bigint}
 */
function windowAddressOf(window) {
  try {
    const buffer = window.getNativeWindowHandle();
    if (buffer.length >= 8) return buffer.readBigUInt64LE(0);
    if (buffer.length >= 4) return BigInt(buffer.readUInt32LE(0));
  } catch (e) { /* fall through */ }
  return 0n;
}

/**
 * Returns the BrowserWindow that owns a Win32 HWND, or null when the window is another app's.
 * @param {object|null} hwnd
 * @returns {object|null}
 */
function ownWindowAt(hwnd) {
  if (!hwnd) return null;
  if (!BrowserWindow || typeof BrowserWindow.getAllWindows !== 'function') return null;
  const address = win32.windowAddress(hwnd);
  if (!address) return null;
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && windowAddressOf(window) === address) return window;
  }
  return null;
}

module.exports = { windowAddressOf, ownWindowAt };
