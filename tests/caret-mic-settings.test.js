// tests/caret-mic-settings.test.js
// Validation contract for the experimental input mic pill settings.
const assert = require('node:assert/strict');
const test = require('node:test');
const {
    CARET_MIC_DEFAULTS,
    resolveCaretMicSettings
} = require('../src/main/caret-mic-settings');
const {
    WINDOW,
    shouldSkipTarget,
    pillWidthFor,
    computeWindowBounds,
    isCursorOverPill,
    pickPhysicalAnchor
} = require('../src/main/caret-mic-layout');

test('missing settings resolve to every documented default', () => {
    assert.deepEqual(resolveCaretMicSettings(), { ...CARET_MIC_DEFAULTS });
    assert.deepEqual(resolveCaretMicSettings(null), { ...CARET_MIC_DEFAULTS });
    assert.deepEqual(resolveCaretMicSettings('bad'), { ...CARET_MIC_DEFAULTS });
});

test('invalid choices fall back and numbers are clamped and stepped', () => {
    const result = resolveCaretMicSettings({
        palette: 'neon', placement: 'middle', animationSpeed: 'instant',
        scale: 9, opacity: -1, offsetX: 500, offsetY: -500,
        autoHideMs: -200, fadeMs: 10, pollMs: 900
    });
    assert.equal(result.palette, CARET_MIC_DEFAULTS.palette);
    assert.equal(result.placement, CARET_MIC_DEFAULTS.placement);
    assert.equal(result.animationSpeed, CARET_MIC_DEFAULTS.animationSpeed);
    assert.equal(result.scale, 1.2);
    assert.equal(result.opacity, 0.4);
    assert.equal(result.offsetX, 24);
    assert.equal(result.offsetY, -24);
    assert.equal(result.autoHideMs, 0);
    assert.equal(result.fadeMs, 60);
    assert.equal(result.pollMs, 500);
});

test('booleans default on and explicit false values stay off', () => {
    const off = resolveCaretMicSettings({
        showCount: false, showCancel: false, strictFields: false,
        animations: false, ripple: false, breathing: false, recordingPulse: false
    });
    for (const key of ['showCount', 'showCancel', 'strictFields', 'animations', 'ripple', 'breathing', 'recordingPulse']) {
        assert.equal(off[key], false, key);
    }
    const on = resolveCaretMicSettings({ showCount: 'yes', animations: 0 });
    assert.equal(on.showCount, true, 'only explicit false turns an option off');
    assert.equal(on.animations, true);
});

test('valid custom values pass through and rounding is stable', () => {
    const result = resolveCaretMicSettings({
        palette: 'ocean', placement: 'below', animationSpeed: 'fast',
        scale: 1.12, opacity: 0.73, offsetX: -12.4, offsetY: 9.6,
        autoHideMs: 2740, fadeMs: 222.2, pollMs: 138
    });
    assert.equal(result.palette, 'ocean');
    assert.equal(result.placement, 'below');
    assert.equal(result.animationSpeed, 'fast');
    assert.equal(result.scale, 1.1);
    assert.equal(result.opacity, 0.75);
    assert.equal(result.offsetX, -12);
    assert.equal(result.offsetY, 10);
    assert.equal(result.autoHideMs, 2500);
    assert.equal(result.fadeMs, 222);
    assert.equal(result.pollMs, 150);
});

test('layout blocks folders and shell classes, and strict mode requires a caret or text-input class', () => {
    assert.equal(shouldSkipTarget({ password: true, caret: { x: 10, y: 10 }, className: 'Edit' }, false), true);
    assert.equal(shouldSkipTarget({ password: false, caret: null, className: 'Progman' }, false), true);
    assert.equal(shouldSkipTarget({ password: false, caret: null, className: 'Shell_TrayWnd' }, false), true);
    assert.equal(shouldSkipTarget({ password: false, caret: null, className: 'DirectUIHWND' }, false), true);
    assert.equal(shouldSkipTarget({ password: false, caret: null, className: 'CabinetWClass' }, false), true);
    assert.equal(shouldSkipTarget({ password: false, caret: null, className: 'SysListView32' }, false), true);
    assert.equal(shouldSkipTarget({ password: false, caret: null, className: 'Chrome_WidgetWin_1' }, true), true);
    assert.equal(shouldSkipTarget({ password: false, caret: null, className: 'Chrome_WidgetWin_1' }, false), false);
    assert.equal(shouldSkipTarget({ password: false, caret: null, className: 'Edit' }, true), false);
    assert.equal(shouldSkipTarget({ password: false, caret: { x: 1, y: 1 }, className: 'DirectUIHWND' }, true), false);
});

test('layout window fits ripple at 120% scale and hit-testing tracks scaled pill bounds', () => {
    const recordingWidth = pillWidthFor(true, { showCount: true, showCancel: true });
    assert.equal(recordingWidth, 120);
    assert.equal(pillWidthFor(true, { showCount: false, showCancel: true }), 74);
    assert.equal(pillWidthFor(true, { showCount: true, showCancel: false }), 90);
    assert.equal(pillWidthFor(true, { showCount: false, showCancel: false }), 44);
    assert.ok(WINDOW.width >= recordingWidth * 1.2 * 1.32, 'window width must fit ripple at max scale');

    const bounds = computeWindowBounds(
        { x: 500, y: 400 },
        { scale: 1.2, offsetX: 0, offsetY: 0, placement: 'auto' },
        { x: 0, y: 0, width: 1920, height: 1080 }
    );
    assert.equal(bounds.width, WINDOW.width);
    const centerX = bounds.x + bounds.width / 2;
    assert.equal(isCursorOverPill({ x: centerX, y: bounds.y + 42 }, bounds, recordingWidth, 1.2), true);
    assert.equal(isCursorOverPill({ x: bounds.x + 2, y: bounds.y + 42 }, bounds, recordingWidth, 1.2), false);

    assert.deepEqual(
        pickPhysicalAnchor({ caret: { x: 100, y: 120 } }, { left: 50, top: 50, right: 400, bottom: 300 }, { x: 10, y: 20 }),
        { x: 100, y: 120 }
    );
    assert.deepEqual(
        pickPhysicalAnchor({ caret: { x: 900, y: 900 } }, { left: 50, top: 50, right: 400, bottom: 300 }, { x: 10, y: 20 }),
        { x: 10, y: 20 }
    );
});
