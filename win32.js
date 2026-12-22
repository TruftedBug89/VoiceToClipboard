// Minimal Win32 helpers via koffi (user32.dll) - used by the space-to-paste bubble & autotype injection.
// Falls back gracefully if koffi can't load: the feature simply disables itself.
const koffi = require('koffi');

const VK_CONTROL = 0x11;
const VK_V = 0x56;
const VK_RETURN = 0x0D;
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_UNICODE = 0x0004;
const INPUT_KEYBOARD = 1;
const GWL_STYLE = -16;
const ES_PASSWORD = 0x0020;

let api = null;
try {
 const user32 = koffi.load('user32.dll');
 koffi.struct('RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
 koffi.struct('POINT', { x: 'long', y: 'long' });
 koffi.struct('KEYBDINPUT', {
 wVk: 'ushort',
 wScan: 'ushort',
 dwFlags: 'uint32',
 time: 'uint32',
 dwExtraInfo: 'uintptr'
 });
 if (process.arch !== 'ia32') {
 koffi.struct('INPUT', {
 type: 'uint32',
 padding: 'uint32',
 ki: 'KEYBDINPUT',
 dummy: 'uint64'
 });
  } else {
  koffi.struct('INPUT', {
  type: 'uint32',
  ki: 'KEYBDINPUT',
  dummy: 'uint64'
  });
  }
  // Focused-control lookup for live dictation, which types into the field that had focus.
  koffi.struct('GUITHREADINFO', {
  cbSize: 'uint32',
  flags: 'uint32',
  hwndActive: 'void*',
  hwndFocus: 'void*',
  hwndCapture: 'void*',
  hwndMenuOwner: 'void*',
  hwndMoveSize: 'void*',
  hwndCaret: 'void*',
  rcCaret: 'RECT'
  });

  api = {
 getForegroundWindow: user32.func('void* GetForegroundWindow(void)'),
 getWindowRect: user32.func('bool GetWindowRect(void* hwnd, _Out_ RECT *rect)'),
  getCursorPos: user32.func('bool GetCursorPos(_Out_ POINT *pt)'),
  clientToScreen: user32.func('bool ClientToScreen(void* hwnd, _Inout_ POINT *pt)'),
  setForegroundWindow: user32.func('bool SetForegroundWindow(void* hwnd)'),
 isWindow: user32.func('bool IsWindow(void* hwnd)'),
  keybdEvent: user32.func('void keybd_event(uchar bVk, uchar bScan, uint dwFlags, void* dwExtraInfo)'),
  sendInput: user32.func('uint SendInput(uint cInputs, INPUT *pInputs, int cbSize)'),
  getWindowThreadProcessId: user32.func('uint32 GetWindowThreadProcessId(void* hwnd, void*)'),
  getGuiThreadInfo: user32.func('bool GetGUIThreadInfo(uint32 idThread, _Inout_ GUITHREADINFO *info)'),
  getClassName: user32.func('int GetClassNameW(void* hwnd, ushort *name, int max)'),
  getWindowStyle: user32.func(process.arch !== 'ia32'
  ? 'intptr GetWindowLongPtrW(void* hwnd, int index)'
  : 'int32 GetWindowLongW(void* hwnd, int index)')
  };
} catch (err) {
 console.warn('[win32] helpers unavailable:', err && err.message ? err.message : err);
}

function sendCtrlV() {
 if (!api) return false;
 try {
 api.keybdEvent(VK_CONTROL, 0, 0, null);
 api.keybdEvent(VK_V, 0, 0, null);
 api.keybdEvent(VK_V, 0, KEYEVENTF_KEYUP, null);
 api.keybdEvent(VK_CONTROL, 0, KEYEVENTF_KEYUP, null);
 return true;
 } catch (err) {
 console.warn('[win32] sendCtrlV failed:', err && err.message ? err.message : err);
 return false;
 }
}

function sendEnter() {
 if (!api) return false;
 try {
 api.keybdEvent(VK_RETURN, 0, 0, null);
 api.keybdEvent(VK_RETURN, 0, KEYEVENTF_KEYUP, null);
 return true;
 } catch (err) {
 console.warn('[win32] sendEnter failed:', err && err.message ? err.message : err);
 return false;
 }
}

function makeInput(ki) {
 return process.arch === 'x64'
 ? { type: INPUT_KEYBOARD, padding: 0, ki, dummy: 0 }
 : { type: INPUT_KEYBOARD, ki, dummy: 0 };
}

function typeUnicodeText(text) {
 if (!api || !api.sendInput) return false;
 if (typeof text !== 'string' || text.length === 0) return true;

 try {
 const inputs = [];
 for (let i = 0; i < text.length; i++) {
 const ch = text[i];
 if (ch === '\r') {
 if (i + 1 < text.length && text[i + 1] === '\n') continue;
 inputs.push(
 makeInput({ wVk: VK_RETURN, wScan: 0, dwFlags: 0, time: 0, dwExtraInfo: 0 }),
 makeInput({ wVk: VK_RETURN, wScan: 0, dwFlags: KEYEVENTF_KEYUP, time: 0, dwExtraInfo: 0 })
 );
 } else if (ch === '\n') {
 inputs.push(
 makeInput({ wVk: VK_RETURN, wScan: 0, dwFlags: 0, time: 0, dwExtraInfo: 0 }),
 makeInput({ wVk: VK_RETURN, wScan: 0, dwFlags: KEYEVENTF_KEYUP, time: 0, dwExtraInfo: 0 })
 );
 } else {
 const cp = text.codePointAt(i);
 if (cp > 0xFFFF) {
 const hi = text.charCodeAt(i);
 const lo = text.charCodeAt(i + 1);
 inputs.push(
 { type: INPUT_KEYBOARD, padding: 0, ki: { wVk: 0, wScan: hi, dwFlags: KEYEVENTF_UNICODE, time: 0, dwExtraInfo: 0 }, dummy: 0 },
 { type: INPUT_KEYBOARD, padding: 0, ki: { wVk: 0, wScan: lo, dwFlags: KEYEVENTF_UNICODE, time: 0, dwExtraInfo: 0 }, dummy: 0 },
 { type: INPUT_KEYBOARD, padding: 0, ki: { wVk: 0, wScan: lo, dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, time: 0, dwExtraInfo: 0 }, dummy: 0 },
 { type: INPUT_KEYBOARD, padding: 0, ki: { wVk: 0, wScan: hi, dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, time: 0, dwExtraInfo: 0 }, dummy: 0 }
 );
 i++;
 } else {
 const codeUnit = text.charCodeAt(i);
 inputs.push(
 makeInput({ wVk: 0, wScan: codeUnit, dwFlags: KEYEVENTF_UNICODE, time: 0, dwExtraInfo: 0 }),
 makeInput({ wVk: 0, wScan: codeUnit, dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, time: 0, dwExtraInfo: 0 })
 );
 }
 }
 }

 const batchSize = 100;
 const inputStructSize = koffi.sizeof('INPUT');
 let sentAny = false;
 let offset = 0;
 while (offset < inputs.length) {
 let end = Math.min(inputs.length, offset + batchSize);
 // Keep UTF-16 surrogate pairs in the same batch (each code unit is 2 INPUTs: down + up).
 if (end < inputs.length && end - offset > 2) {
 const last = inputs[end - 1];
 if (last.ki.dwFlags === (KEYEVENTF_UNICODE | KEYEVENTF_KEYUP) && last.ki.wScan >= 0xD800 && last.ki.wScan <= 0xDBFF) {
 end -= 2;
 }
 }
 let remaining = inputs.slice(offset, end);
 let retries = 0;
 while (remaining.length > 0) {
 const sent = api.sendInput(remaining.length, remaining, inputStructSize);
 if (sent > 0) sentAny = true;
 if (sent === remaining.length) break;
 console.warn(`[win32] SendInput partial send: ${sent}/${remaining.length}`);
 if (sent === 0 || ++retries > 5) {
 if (!sentAny) return false;
 return true;
 }
 remaining = remaining.slice(sent);
 }
 offset = end;
 }
 return true;
 } catch (err) {
 console.warn('[win32] typeUnicodeText failed:', err && err.message ? err.message : err);
 return false;
 }
}

function getWindowRectSafe(hwnd) {
 try {
 const rect = {};
 if (api && api.getWindowRect(hwnd, rect)) return rect;
 } catch (e) { /* fall through */ }
 return null;
}

/**
 * Stable identity of a window handle. Koffi returns a fresh pointer object per call, so two
 * handles must be compared by address, never with ===.
 * @param {object|null} hwnd
 * @returns {bigint}
 */
function windowAddress(hwnd) {
  try {
  return hwnd ? BigInt(koffi.address(hwnd)) : 0n;
  } catch (e) {
  return 0n;
  }
}

/**
 * Describes the control that has keyboard focus inside a window.
 * @param {object|null} hwnd Top-level window to inspect.
 * @returns {{focusHwnd: object|null, password: boolean, caret: object|null, className: string}|null} Null when the window is gone.
 *   `caret` is the caret rectangle in screen pixels, or null when the control shows no caret.
 */
function getFocusInfo(hwnd) {
  if (!api || !hwnd) return null;
  try {
  const threadId = api.getWindowThreadProcessId(hwnd, null);
  if (!threadId) return null;
  const info = { cbSize: koffi.sizeof('GUITHREADINFO') };
  if (!api.getGuiThreadInfo(threadId, info)) return null;
  const focusHwnd = info.hwndFocus || null;
    if (!focusHwnd) return { focusHwnd: null, password: false, caret: null, className: '' };
  const name = Buffer.alloc(256);
  const length = api.getClassName(focusHwnd, name, 128);
  const className = length > 0 ? name.toString('utf16le', 0, length * 2) : '';
  // Classic Edit controls expose password masking in their style. Browsers and modern
  // toolkits draw their own fields, which cannot be classified from the outside.
    const password = className === 'Edit' && (Number(api.getWindowStyle(focusHwnd, GWL_STYLE)) & ES_PASSWORD) !== 0;
    const rc = info.rcCaret;
    let caret = null;
    if (info.hwndCaret && rc && rc.right > rc.left && rc.bottom > rc.top) {
      // GUITHREADINFO.rcCaret is in client coordinates of hwndCaret; convert to screen pixels.
      const pt = { x: rc.left, y: rc.top };
      if (api.clientToScreen(info.hwndCaret, pt)) {
        caret = { x: pt.x, y: pt.y, width: rc.right - rc.left, height: rc.bottom - rc.top };
      }
    }
    return { focusHwnd, password, caret, className };
  } catch (err) {
  return null;
  }
}

function getCursorPosSafe() {
 try {
 const pt = {};
 if (api && api.getCursorPos(pt)) return pt;
 } catch (e) { /* fall through */ }
 return null;
}

module.exports = {
 get available() { return !!api; },
 getForegroundWindow: () => (api ? api.getForegroundWindow() : null),
 getWindowRect: getWindowRectSafe,
 getCursorPos: getCursorPosSafe,
 setForegroundWindow: (hwnd) => {
 try { return api ? !!api.setForegroundWindow(hwnd) : false; } catch (e) { return false; }
 },
 isWindow: (hwnd) => {
 try { return api ? !!api.isWindow(hwnd) : false; } catch (e) { return false; }
 },
  sendCtrlV,
  sendEnter,
  typeUnicodeText,
  windowAddress,
  getFocusInfo
};
