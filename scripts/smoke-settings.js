// Run with Electron. Isolated fixture IPC, no access to the user's config or mic.
const { app, BrowserWindow, ipcMain, session } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { MODEL_REGISTRY } = require('../stt/model-registry');
const { GEMINI_MODELS } = require('../stt/config');

const root = path.join(__dirname, '..');
const output = path.join(root, 'dist', 'settings-check');
const source = process.argv.includes('--packaged')
    ? path.join(root, 'dist', require('../package.json').version, 'win-unpacked', 'resources', 'app.asar')
    : root;
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(output, 'profile'));
app.disableHardwareAcceleration();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const config = {
    uiLanguage: 'en', sttEngine: 'local', localTier: 'mini', recommendedTier: 'mini',
    geminiModel: GEMINI_MODELS[0], widgetStyle: 'crimson', systemRamGB: 8,
    modelCachePath: '%APPDATA%\\VoiceToClipboard\\models',
    idleFadeEnabled: true, ecoMode: true, outputMode: 'clipboard', alwaysOnTop: true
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
    async function capture(name) {
        if (!process.argv.includes('--capture')) return;
        await web.capturePage();
        await delay(180);
        const image = await web.capturePage();
        fs.writeFileSync(path.join(output, name + '.png'), image.toPNG());
    }
    const replies = {
        'get-stt-config': config, 'get-model-catalog': Object.values(MODEL_REGISTRY),
        'get-hotkey': 'Ctrl+Alt+V', 'check-model-downloaded': { downloaded: false },
        'get-api-key-status': { hasKey: true, source: 'env', hasEnvironment: true },
        'refresh-env-api-key': { changed: false }, 'get-gemini-cooldowns': {}, 'history-list': []
    };
    for (const channel of Object.keys(replies)) ipcMain.handle(channel, () => replies[channel]);
    ipcMain.handle('save-stt-config', (_, update) => {
        Object.assign(config, update);
        web.send('settings-changed', config);
        return { success: true };
    });
    await window.loadFile(path.join(source, 'index.html'), { query: { settings: '1' } });
    await delay(450);
    assert.equal(await run("document.querySelector('#local-tier-select').value"), 'mini');
    assert.equal(await run("document.querySelectorAll('.model-option').length"), Object.keys(MODEL_REGISTRY).length);
    assert.equal(await run("document.querySelector('#model-card').checkVisibility()"), true);
    await capture('transcription');
    await click('#model-dropdown-btn');
    await capture('models');
    await click('[data-tier=parakeet]');
    await delay(350);
    assert.equal(config.localTier, 'parakeet');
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
        // Hidden windows can defer layout until Chromium paints a frame.
        await web.capturePage();
        await run("document.querySelector('#ui-language-select').value = '" + lang + "'; document.querySelector('#ui-language-select').dispatchEvent(new Event('change'))");
        await delay(350);
        assert.equal(config.uiLanguage, lang);
        for (const panel of ['speech', 'record', 'output', 'history', 'look']) {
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
    assert.equal(mediaRequests, 0);
    console.log('Settings smoke test passed in English, Spanish and Chinese.');
}

app.whenReady().then(check).then(() => app.exit(0)).catch(error => {
    console.error(error.message);
    app.exit(1);
});
