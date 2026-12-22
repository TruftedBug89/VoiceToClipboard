// src/main/live-target.js
// Focus-locked typing target for live dictation. The target is captured once, when the session
// starts, and text is only injected while that same window and control still hold keyboard focus.
// If the user clicks elsewhere the text waits, so dictation never lands in an unexpected field.

/**
 * @typedef {object} LiveTarget
 * @property {object} hwnd Handle of the top-level window that had focus.
 * @property {bigint} address Stable identity of `hwnd`.
 * @property {bigint|null} focusAddress Identity of the focused control, null when unknown.
 * @property {boolean} password The focused control masks its input, so it must never receive text.
 * @property {{x: number, y: number, width: number, height: number}|null} caret Caret rectangle in screen pixels.
 * @property {string} className Win32 class name of the focused control.
 */

/**
 * Creates target helpers around a platform adapter.
 * @param {object} platform
 * @param {() => object|null} platform.getForegroundWindow
 * @param {(hwnd: object|null) => bigint} platform.windowAddress
 * @param {(hwnd: object) => {focusHwnd: object|null, password: boolean, caret?: object|null, className?: string}|null} platform.getFocusInfo
 * @param {(hwnd: object) => boolean} platform.isWindow
 * @param {(text: string) => boolean} platform.typeUnicodeText
 */
function createLiveTarget(platform) {
  /**
   * Captures the window to type into.
   * @param {object} [options]
   * @param {boolean} [options.useForeground] False when one of our own windows has focus.
   * @param {object|null} [options.fallbackHwnd] Last external window, used when focus is ours.
   * @returns {LiveTarget|null} Null when there is no window to type into.
   */
  function capture({ useForeground = true, fallbackHwnd = null } = {}) {
    let hwnd = useForeground ? platform.getForegroundWindow() : null;
    let focus = null;
    if (hwnd && platform.isWindow(hwnd)) {
      focus = platform.getFocusInfo(hwnd);
      if (!focus) hwnd = null;
    } else {
      hwnd = null;
    }
    if (!hwnd) {
      hwnd = fallbackHwnd;
      if (!hwnd || !platform.isWindow(hwnd)) return null;
      focus = null;
    }
    // A window without a focused control has no text field to receive keystrokes.
    if (useForeground && focus && !focus.focusHwnd) return null;
    return {
      hwnd,
      address: platform.windowAddress(hwnd),
      focusAddress: focus && focus.focusHwnd ? platform.windowAddress(focus.focusHwnd) : null,
      password: !!(focus && focus.password),
      caret: (focus && focus.caret) || null,
      className: (focus && focus.className) || ''
    };
  }

  /**
   * Whether the captured window and control still hold keyboard focus.
   * @param {LiveTarget} target
   * @returns {boolean}
   */
  function isFocused(target) {
    if (!target || target.password) return false;
    const foreground = platform.getForegroundWindow();
    if (!foreground || platform.windowAddress(foreground) !== target.address) return false;
    const focus = platform.getFocusInfo(foreground);
    if (!focus || focus.password) return false;
    if (target.focusAddress === null) return true;
    return !!focus.focusHwnd && platform.windowAddress(focus.focusHwnd) === target.focusAddress;
  }

  /**
   * Types text into the target. Returns false, typing nothing, when focus moved elsewhere.
   * @param {LiveTarget} target
   * @param {string} text
   * @returns {boolean}
   */
  function type(target, text) {
    if (!text || !isFocused(target)) return false;
    return platform.typeUnicodeText(text) === true;
  }

  return { capture, isFocused, type };
}

module.exports = { createLiveTarget };
