const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function widget({ settings = false, reduce = false } = {}) {
    const panel = { hidden: true };
    const pending = new Map();
    const events = {};
    let id = 0;
    let paints = 0;
    let smooth = false;
    const context = {
        clearRect() { paints++; },
        beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}
    };
    const canvas = { width: 150, height: 150, getContext: () => context };
    const document = {
        hidden: false,
        getElementById: name => name === 'panel-look' ? panel : canvas,
        documentElement: { classList: { contains: name => name === 'smooth-motion' && smooth } },
        addEventListener: (name, fn) => { events[name] = fn; }
    };
    const window = {
        location: { search: settings ? '?settings=1' : '' },
        matchMedia: () => ({ matches: reduce }),
        VTC: { recording: { log: message => assert.fail(message) } }
    };
    const source = fs.readFileSync(path.join(__dirname, '../src/renderer/visualizer.js'), 'utf8');
    vm.runInNewContext(source, {
        document, window, URLSearchParams, performance,
        requestAnimationFrame(fn) { pending.set(++id, fn); return id; },
        cancelAnimationFrame(key) { pending.delete(key); }
    });
    return {
        panel, pending, api: window.VTC.visualizer,
        fullMotion() { smooth = true; },
        visible(value) { document.hidden = !value; events.visibilitychange(); },
        frame(time) {
            assert.equal(pending.size, 1);
            const [key, fn] = pending.entries().next().value;
            pending.delete(key);
            fn(time);
            return paints;
        }
    };
}

test('visualizer draws every refresh at 300 Hz and resumes with one loop', () => {
    const view = widget();
    view.api.startVisualizer();
    for (let i = 1; i <= 300; i++) assert.equal(view.frame(i * 1000 / 300), i);
    view.visible(false);
    assert.equal(view.pending.size, 0);
    view.visible(true);
    assert.equal(view.frame(2000), 301);
});

test('motion override resumes immediately on a reduced-motion display', () => {
    const view = widget({ reduce: true });
    assert.equal(view.frame(10), 1);
    assert.equal(view.frame(14), 1);
    view.fullMotion();
    assert.equal(view.frame(18), 2);
    assert.equal(view.frame(22), 3);
});

test('Appearance preview only draws while its panel is visible', () => {
    const view = widget({ settings: true });
    assert.equal(view.pending.size, 0);
    view.panel.hidden = false;
    view.api.startVisualizer();
    assert.equal(view.frame(100), 1);
    view.panel.hidden = true;
    view.api.stopVisualizer();
    assert.equal(view.pending.size, 0);
});
