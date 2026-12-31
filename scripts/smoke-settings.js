// Run with Electron. Isolated fixture IPC, no access to the user's config or mic.
const { app, BrowserWindow, ipcMain, session } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { MODEL_REGISTRY } = require('../stt/model-registry');
const { GEMINI_MODELS } = require('../stt/config');
const { CARET_MIC_DEFAULTS, resolveCaretMicSettings } = require('../src/main/caret-mic-settings');

const root = path.join(__dirname, '..');
const output = path.join(root, 'dist', 'settings-check');
const source = process.argv.includes('--packaged')
    ? path.join(root, 'dist', 'release', require('../package.json').version, 'win-unpacked', 'resources', 'app.asar')
    : root;
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(output, 'profile'));
if (process.argv.includes('--software')) app.disableHardwareAcceleration();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const config = {
    uiLanguage: 'en', sttEngine: 'local', localTier: 'mini', recommendedTier: 'mini',
    geminiModel: GEMINI_MODELS[0], widgetStyle: 'crimson', systemRamGB: 8,
    modelCachePath: '%APPDATA%\\VoiceToClipboard\\models',
    idleFadeEnabled: true, ecoMode: true, outputMode: 'clipboard', alwaysOnTop: true,
    caretMic: false, caretMicSettings: { ...CARET_MIC_DEFAULTS }, caretMicDefaults: { ...CARET_MIC_DEFAULTS }
};

async function check() {
    let mediaRequests = 0;
    session.defaultSession.setPermissionRequestHandler((_, permission, reply) => {
        if (permission === 'media') mediaRequests++;
        reply(false);
    });
    const window = new BrowserWindow({
        width: 800, height: 690, frame: false, show: false,
        webPreferences: {
            preload: path.join(source, 'preload.js'), sandbox: false,
            nodeIntegration: false, contextIsolation: true, backgroundThrottling: false
        }
    });
    const web = window.webContents;
    const run = script => web.executeJavaScript(script);
    const click = selector => run('document.querySelector(' + JSON.stringify(selector) + ').click()');
    async function waitForUi(expression) {
        for (let attempt = 0; attempt < 50; attempt++) {
            if (await run(expression)) return;
            await delay(50);
        }
        assert.fail('Settings UI did not reach ' + expression);
    }
    async function capture(name) {
        if (!process.argv.includes('--capture') && !(process.argv.includes('--picker-only') && (name.endsWith('-picker') || name === 'transcription'))) return;
        await web.capturePage();
        await delay(180);
        const image = await web.capturePage();
        fs.writeFileSync(path.join(output, name + '.png'), image.toPNG());
    }
    const updateState = {
        status: 'up-to-date', currentVersion: '5.3.0', packaged: true,
        autoCheck: true, skippedVersion: '', checkedAt: null, release: null,
        percent: 0, receivedBytes: 0, totalBytes: 0, readyToInstall: false, error: ''
    };
    const replies = {
        'get-stt-config': config, 'get-model-catalog': Object.values(MODEL_REGISTRY),
        'get-hotkey': 'Ctrl+Alt+V', 'check-model-downloaded': { downloaded: false },
        'get-api-key-status': { hasKey: true, source: 'env', hasEnvironment: true },
        'refresh-env-api-key': { changed: false }, 'get-gemini-cooldowns': {}, 'history-list': [],
        'get-update-state': updateState, 'check-for-updates': updateState,
        'set-auto-check-updates': updateState,
        'get-refine-status': { effectiveModelKey: 'omni-multilingual', installedKeys: ['mini-multilingual', 'omni-multilingual'], hasGeminiKey: true }
    };
    for (const channel of Object.keys(replies)) ipcMain.handle(channel, () => replies[channel]);
    ipcMain.handle('save-stt-config', (_, update) => {
        Object.assign(config, update);
        web.send('settings-changed', config);
        return { success: true };
    });
    ipcMain.handle('set-live-dictation', (_, enabled) => {
        config.liveDictation = enabled;
        web.send('settings-changed', config);
        return { success: true };
    });
    ipcMain.handle('set-two-pass-settings', (_, payload = {}) => {
        Object.assign(config, {
            twoPassEnabled: payload.twoPassEnabled === true,
            refineModelKey: payload.refineModelKey || 'auto',
            refineLanguage: payload.refineLanguage || 'auto',
            refinePolishGemini: payload.refinePolishGemini === true
        });
        web.send('settings-changed', config);
        return { success: true, effectiveModelKey: 'omni-multilingual', installedKeys: ['mini-multilingual', 'omni-multilingual'], hasGeminiKey: true };
    });
    ipcMain.handle('save-caret-mic-settings', (_, payload = {}) => {
        config.caretMic = payload.enabled !== undefined ? payload.enabled !== false : config.caretMic;
        config.caretMicSettings = resolveCaretMicSettings({
            ...config.caretMicSettings, ...(payload.settings || {})
        });
        web.send('settings-changed', config);
        return { success: true, enabled: config.caretMic, settings: config.caretMicSettings };
    });
    await window.loadFile(path.join(source, 'index.html'), { query: { settings: '1' } });
    await waitForUi("document.querySelector('#local-tier-select').value === 'mini'");
    assert.equal(await run("document.querySelectorAll('.model-option').length"), Object.keys(MODEL_REGISTRY).length);
    assert.equal(await run("document.querySelector('#model-card').checkVisibility()"), true);
    await capture('transcription');
    await click('#model-dropdown-btn');
    await capture('models');
    assert.equal(await run("document.querySelector('#model-picker').open"), true);
    // Verify offline model list is strictly sorted smallest -> largest and always shows both size and RAM.
    const pickerOrder = await run(`(() => {
        const rows = [...document.querySelectorAll('.model-option')];
        const sizes = rows.map(r => parseInt(r.querySelector('.picker-size')?.textContent || '0', 10));
        const hasAllRam = rows.every(r => (r.querySelector('.picker-ram')?.textContent || '').includes('RAM'));
        const sorted = sizes.every((v, i) => i === 0 || v >= sizes[i - 1]);
        return { count: rows.length, sizes, sorted, hasAllRam };
    })()`);
    assert.equal(pickerOrder.sorted, true, 'Models must be sorted smallest to largest: ' + pickerOrder.sizes);
    assert.equal(pickerOrder.hasAllRam, true, 'Every model row must show RAM usage');
    await click('[data-filter=es]');
    assert.equal(await run("!!document.querySelector('[data-tier=tinyasr-es]')"), true);
    assert.equal(await run("!!document.querySelector('[data-tier=tinyasr-en]')"), false);
    await click('[data-tier=tinyasr-es]');
    await waitForUi("VTC.settings.currentSttConfig.localTier === 'tinyasr-es'");
    assert.equal(config.localTier, 'tinyasr-es');
    assert.equal(await run("document.getElementById('speech-language-row').hidden"), true);
    await click('#model-dropdown-btn');
    await click('[data-filter=es]');
    assert.equal(await run("!!document.querySelector('[data-tier=moonshine]')"), false);
    await run("const q = document.getElementById('picker-query'); q.value = 'Canary'; q.dispatchEvent(new Event('input'))");
    assert.equal(await run("document.querySelectorAll('.model-option').length"), 1);
    await click('[data-tier=canary]');
    await delay(350);
    assert.equal(config.localTier, 'canary');
    await run("const speech = document.getElementById('speech-language'); speech.value = 'es'; speech.dispatchEvent(new Event('change'))");
    await delay(350);
    assert.equal(config.localLanguage, 'es');
    await click('#model-dropdown-btn');
    await click('[data-filter=installed]');
    assert.equal(await run("document.querySelectorAll('.model-option').length"), 0);
    await click('#picker-close');
    await click('#model-dropdown-btn');
    await click('[data-tier=parakeet]');
    await delay(350);
    assert.equal(config.localTier, 'parakeet');
    assert.equal(config.localLanguage, 'auto');
    assert.equal(await run("document.getElementById('speech-language-row').hidden"), true);
    assert.equal(await run("document.getElementById('gemini-model').value"), GEMINI_MODELS[0]);
    await click('#engine-btn-gemini');
    await delay(350);
    assert.equal(config.sttEngine, 'gemini');
    assert.equal(await run("document.querySelector('#api-key-input').matches('[type=password]') && document.querySelector('#api-key-input').checkVisibility()"), true);
    assert.equal(await run("document.querySelector('#remove-key-btn').checkVisibility()"), false);
    await capture('gemini');
    replies['get-api-key-status'] = { hasKey: true, source: 'override', hasSaved: true, hasEnvironment: true };
    web.send('settings-changed', config);
    await delay(250);
    assert.equal(await run("document.querySelector('#remove-key-btn').checkVisibility()"), true);
    await run("document.querySelector('#gemini-model').selectedIndex = 1; document.querySelector('#gemini-model').dispatchEvent(new Event('change'))");
    await delay(350);
    assert.equal(config.geminiModel, GEMINI_MODELS[1]);
    for (const [width, lang] of [[800, 'en'], [360, 'es'], [420, 'zh']]) {
        window.setSize(width, width === 800 ? 690 : 520);
        // A hidden window can report its new layout before the GPU has a frame to capture.
        await waitForUi('Math.abs(innerWidth - ' + width + ') <= 2');
        await run("document.querySelector('#ui-language-select').value = '" + lang + "'; document.querySelector('#ui-language-select').dispatchEvent(new Event('change'))");
        await delay(350);
        assert.equal(config.uiLanguage, lang);
        await click('[aria-controls=panel-speech]');
        await click('#engine-btn-local');
        await delay(350);
        await click('#model-dropdown-btn');
        assert.equal(await run("document.getElementById('model-picker').scrollWidth <= document.getElementById('model-picker').clientWidth + 1"), true);
        await capture(lang + '-picker');
        await click('#picker-close');
        for (const panel of ['speech', 'record', 'output', 'caret', 'history', 'look', 'updates']) {
            await click('[aria-controls=panel-' + panel + ']');
            await delay(60);
            assert.equal(await run("document.querySelectorAll('main section:not([hidden])').length"), 1);
            await capture(lang + '-' + panel);
            const [viewport, navWidth, contentWidth] = await run("[innerWidth, document.querySelector('nav').clientWidth, document.querySelector('nav').scrollWidth]");
            assert.ok(Math.abs(viewport - width) <= 2, 'Unexpected viewport ' + viewport);
            assert.ok(contentWidth <= navWidth + 1, lang + ' navigation ' + contentWidth + ' / ' + navWidth);
            assert.equal(await run("document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth + 1"), true, lang + ' ' + panel);
        }
    }

    window.setSize(800, 690);
    await click('[aria-controls=panel-output]');
    // Both the switch and a tray broadcast must leave the next recording in the chosen mode.
    const liveChecked = "document.querySelector('#live-dictation-checkbox').checked";
    const liveConfig = 'VTC.settings.currentSttConfig.liveDictation';
    assert.equal(await run(liveChecked), true);
    for (const enabled of [false, true, false]) {
        await click('#live-dictation-checkbox');
        await waitForUi(liveConfig + ' === ' + enabled);
        assert.equal(config.liveDictation, enabled);
        assert.equal(await run(liveChecked), enabled);
    }
    for (const enabled of [true, false]) {
        config.liveDictation = enabled;
        web.send('settings-changed', config);
        await waitForUi(liveConfig + ' === ' + enabled);
        assert.equal(await run(liveChecked), enabled);
    }
    assert.equal(await run("document.querySelector('#two-pass-checkbox').checked"), false);
    await click('#two-pass-checkbox');
    await delay(200);
    assert.equal(config.twoPassEnabled, true);
    assert.equal(await run("document.querySelector('#two-pass-options').hidden"), false);
    await click('#two-pass-checkbox');
    await delay(200);
    assert.equal(config.twoPassEnabled, false);
    for (const mode of ['autotype', 'toast', 'bubble', 'clipboard']) {
        await click('input[name=output-mode][value=' + mode + ']');
        await delay(330);
        assert.equal(config.outputMode, mode);
        for (const [id, visible] of Object.entries({
            'paste-key-row': mode === 'bubble', 'autotype-method-row': mode === 'autotype',
            'always-copy-clipboard-row': mode !== 'clipboard'
        })) assert.equal(await run("document.getElementById('" + id + "').checkVisibility()"), visible);
    }
    await click('[aria-controls=panel-caret]');
    assert.equal(await run("document.querySelector('#caret-enabled-checkbox').checked"), false);
    assert.equal(await run("document.getElementById('caret-count-checkbox').disabled"), true);
    assert.equal(await run("document.querySelector('#caret-preview').checkVisibility()"), true);
    await click('#caret-enabled-checkbox');
    await delay(300);
    assert.equal(config.caretMic, true);
    assert.equal(await run("document.getElementById('caret-count-checkbox').disabled"), false);
    await click('[data-caret-preview=recording]');
    assert.equal(await run("document.querySelector('#caret-preview').classList.contains('recording')"), true);
    await click('[data-caret-preview=idle]');
    await run("const a = document.getElementById('caret-autohide-slider'); a.value = '3000'; a.dispatchEvent(new Event('input'))");
    await run("const r = document.getElementById('caret-fade-slider'); r.value = '300'; r.dispatchEvent(new Event('input'))");
    await run("const p = document.getElementById('caret-palette-select'); p.value = 'ocean'; p.dispatchEvent(new Event('change'))");
    await delay(300);
    assert.equal(config.caretMicSettings.autoHideMs, 3000);
    assert.equal(config.caretMicSettings.fadeMs, 300);
    assert.equal(config.caretMicSettings.palette, 'ocean');
    assert.equal(await run("document.getElementById('caret-autohide-value').textContent"), '3 s');
    assert.equal(await run("document.getElementById('caret-fade-value').textContent"), '300 ms');
    assert.equal(await run("document.getElementById('caret-preview').dataset.palette"), 'ocean');
    await click('#caret-reset-btn');
    await delay(300);
    assert.equal(config.caretMic, false);
    assert.equal(await run("document.getElementById('caret-count-checkbox').disabled"), true);
    assert.equal(config.caretMicSettings.autoHideMs, CARET_MIC_DEFAULTS.autoHideMs);
    assert.equal(config.caretMicSettings.fadeMs, CARET_MIC_DEFAULTS.fadeMs);
    assert.equal(config.caretMicSettings.palette, CARET_MIC_DEFAULTS.palette);
    await click('[aria-controls=panel-look]');
    await click('#smooth-motion-checkbox');
    await delay(350);
    assert.equal(config.smoothMotion, true);
    assert.ok(await run("document.documentElement.classList.contains('smooth-motion')"));
    for (const theme of ['ocean', 'aurora', 'terminal', 'crimson']) {
        await click('[data-style=' + theme + ']');
        await delay(350);
        assert.equal(config.widgetStyle, theme);
        assert.equal(await run("document.querySelector('#smooth-motion-checkbox').checked"), true);
        assert.equal(await run("document.querySelector('.style-swatch.active').dataset.style"), theme);
        assert.equal(await run("document.querySelector('#widget-preview canvas').checkVisibility()"), true);
        await capture(theme);
    }
    await click('[aria-controls=panel-updates]');
    assert.equal(await run("document.querySelectorAll('#updates-section').length"), 1);
    assert.equal(await run("document.getElementById('update-current-version').textContent"), 'v5.3.0');
    assert.equal(await run("document.getElementById('update-check-btn').checkVisibility()"), true);
    web.send('update-status', {
        ...updateState,
        status: 'available',
        release: { version: '5.4.0', tagName: 'v5.4.0', notes: 'Test release', htmlUrl: 'https://github.com/TruftedBug89/VoiceToClipboard/releases/tag/v5.4.0', hasDigest: true, isNewer: true }
    });
    await delay(100);
    assert.equal(await run("document.querySelector('[aria-controls=panel-updates]').classList.contains('has-update')"), true);
    assert.equal(await run("document.querySelector('[aria-controls=panel-updates] .update-ping').checkVisibility()"), true);

    if (process.argv.includes('--frames')) await measureWidget();
    await require('./smoke-dictation').checkDictation(source, config);
    assert.equal(mediaRequests, 0);
    console.log('Settings smoke test passed in English, Spanish and Chinese.');
}

app.whenReady().then(check).then(() => app.exit(0)).catch(error => {
    console.error(error.message);
    app.exit(1);
});

// Opt in to a visible, non-interactive widget with synthetic frequency data.
// Count canvas paints, since rAF alone misses a throttled draw loop.
async function measureWidget() {
    const widget = new BrowserWindow({
        width: 340, height: 216, frame: false, transparent: true, show: false,
        focusable: false, alwaysOnTop: true, skipTaskbar: true,
        webPreferences: {
            preload: path.join(source, 'preload.js'), sandbox: false,
            nodeIntegration: false, contextIsolation: true, backgroundThrottling: false
        }
    });
    widget.setIgnoreMouseEvents(true);
    await widget.loadFile(path.join(source, 'index.html'));
    widget.showInactive();
    await delay(700);
    const web = widget.webContents;
    console.log('GPU compositing', app.getGPUFeatureStatus().gpu_compositing);
    await web.executeJavaScript(`
        const ctx = document.querySelector('canvas').getContext('2d');
        const clear = ctx.clearRect.bind(ctx);
        let paints = 0;
        ctx.clearRect = (...args) => { paints++; clear(...args); };
        void 0;
        function sample() {
            return new Promise(resolve => requestAnimationFrame(start => {
                paints = 0;
                let callbacks = 0;
                function tick(now) {
                    callbacks++;
                    if (now - start < 1000) return requestAnimationFrame(tick);
                    resolve({ paints, callbacks, rate: Math.round(1000 * paints / (now - start)) });
                }
                requestAnimationFrame(tick);
            }));
        }
    `);
    for (const style of ['idle', 'crimson', 'ocean', 'aurora', 'terminal']) {
        if (style !== 'idle') {
            await web.executeJavaScript(`
                VTC.settings.applyAppearanceSnapshot({ smoothMotion: true, widgetStyle: '${style}' });
                VTC.recording = { isRecording: true, analyser: {
                    frequencyBinCount: 32, getByteFrequencyData(a) { a.fill(150); }
                }};
                document.body.classList.add('is-recording');
                document.querySelectorAll('#mic-button,#mic-container').forEach(el => el.classList.add('recording'));
            `);
        }
        await delay(250);
        const stats = await web.executeJavaScript('sample()');
        console.log(style, stats);
        assert.ok(stats.callbacks > 0 && stats.paints >= stats.callbacks - 1);
        if (process.argv.includes('--capture')) {
            fs.writeFileSync(path.join(output, 'widget-' + style + '.png'), (await web.capturePage()).toPNG());
        }
    }
    widget.destroy();
}
