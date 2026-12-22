// src/main/caret-mic-layout.js
// Pure geometry, class-filtering, and hit-test helpers for the experimental input mic pill.
// No Electron or Win32 dependency so layout math stays directly unit-testable.

// Fixed window width leaves room for the 1.32x entrance ripple at 120% scale (120 * 1.2 * 1.32 = 190px).
const WINDOW = Object.freeze({ width: 200, height: 84 });
const PILL_HEIGHT = 42;
// Base widths inside the pill: 32px mic button, 40px count + 6px gap, 24px cancel + 6px gap.
const PILL_WIDTH = Object.freeze({ idle: 44, recording: 120, count: 46, cancel: 30 });
const GAP_ABOVE = 8;
const GAP_BELOW = 8;

// Shell and Explorer folder surfaces never represent an editable target without a real caret.
const SHELL_CLASSES = new Set([
  'Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd',
  'MSTaskListWClass', 'TrayNotifyWnd', '#32768', 'tooltips_class32',
  'ReBarWindow32', 'ToolbarWindow32',
  'DirectUIHWND', 'CabinetWClass', 'ExploreWClass', 'SHELLDLL_DefView',
  'SysListView32', 'SysTreeView32', 'FolderView'
]);

// Known Win32 text-input controls accepted in strict mode even when caret coordinates are unavailable.
const TEXT_INPUT_CLASSES = new Set([
  'Edit', 'RichEdit', 'RichEdit20A', 'RichEdit20W', 'RichEdit50W', 'RichEditD2DPT', 'Scintilla'
]);

/**
 * Returns true when the captured control should not display the input mic pill.
 * Strict mode requires either a real blinking caret or a known Win32 text-input class.
 * @param {object|null} captured
 * @param {boolean} strictFields
 * @returns {boolean}
 */
function shouldSkipTarget(captured, strictFields) {
  if (!captured || captured.password) return true;
  if (captured.caret) return false;
  const className = captured.className || '';
  if (SHELL_CLASSES.has(className)) return true;
  if (!strictFields) return false;
  return !TEXT_INPUT_CLASSES.has(className);
}

/**
 * Unscaled pill width matching the CSS states in caret-mic.html.
 * @param {boolean} recording
 * @param {{showCount?: boolean, showCancel?: boolean}} options
 * @returns {number}
 */
function pillWidthFor(recording, options = {}) {
  if (!recording) return PILL_WIDTH.idle;
  return PILL_WIDTH.idle +
    (options.showCount ? PILL_WIDTH.count : 0) +
    (options.showCancel ? PILL_WIDTH.cancel : 0);
}

/**
 * Computes clamped screen DIP bounds for the pill window anchored at `point`.
 * @param {{x: number, y: number}} point
 * @param {{scale: number, offsetX: number, offsetY: number, placement: string}} options
 * @param {{x: number, y: number, width: number, height: number}} area Work area of nearest display.
 * @returns {{x: number, y: number, width: number, height: number}}
 */
function computeWindowBounds(point, options, area) {
  const scale = options.scale;
  const bottomLocal = (WINDOW.height + PILL_HEIGHT) / 2;
  const topLocal = bottomLocal - PILL_HEIGHT * scale;
  let x = Math.round(point.x + options.offsetX - WINDOW.width / 2);
  const aboveY = Math.round(point.y + options.offsetY - GAP_ABOVE - bottomLocal);
  const belowY = Math.round(point.y + options.offsetY + GAP_BELOW - topLocal);
  let y = options.placement === 'below' ? belowY : aboveY;
  if (options.placement === 'auto' && y < area.y) y = belowY;
  x = Math.max(area.x, Math.min(x, area.x + area.width - WINDOW.width));
  y = Math.max(area.y, Math.min(y, area.y + area.height - WINDOW.height));
  return { x, y, width: WINDOW.width, height: WINDOW.height };
}

/**
 * Tests whether a screen cursor point lands inside the visible scaled pill body.
 * @param {{x: number, y: number}} cursor
 * @param {{x: number, y: number, width: number, height: number}} bounds
 * @param {number} pillWidth Unscaled width from `pillWidthFor`.
 * @param {number} scale
 * @returns {boolean}
 */
function isCursorOverPill(cursor, bounds, pillWidth, scale) {
  const width = pillWidth * scale;
  const height = PILL_HEIGHT * scale;
  const centerX = bounds.x + bounds.width / 2;
  const bottom = bounds.y + (bounds.height + PILL_HEIGHT) / 2;
  const left = centerX - width / 2;
  const top = bottom - height;
  return cursor.x >= left && cursor.x <= left + width &&
    cursor.y >= top && cursor.y <= bottom;
}

/**
 * Picks the physical screen point to attach to: caret when plausible inside the window rect, else cursor.
 * @param {object} captured
 * @param {{left: number, top: number, right: number, bottom: number}|null} rect
 * @param {{x: number, y: number}|null} cursorPos
 * @returns {{x: number, y: number}}
 */
function pickPhysicalAnchor(captured, rect, cursorPos) {
  const caret = captured && captured.caret;
  const plausible = caret && rect && caret.x >= rect.left - 8 && caret.x <= rect.right + 8 &&
    caret.y >= rect.top - 8 && caret.y <= rect.bottom + 8;
  if (plausible) return { x: caret.x, y: caret.y };
  return cursorPos || { x: rect ? rect.left : 0, y: rect ? rect.top : 0 };
}

module.exports = {
  WINDOW,
  PILL_HEIGHT,
  PILL_WIDTH,
  SHELL_CLASSES,
  TEXT_INPUT_CLASSES,
  shouldSkipTarget,
  pillWidthFor,
  computeWindowBounds,
  isCursorOverPill,
  pickPhysicalAnchor
};
