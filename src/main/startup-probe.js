// Isolate packaged startup checks from personal data, recording and shortcuts.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function isolate(app) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vtc-startup-'));
    app.setPath('appData', dir);
    app.setPath('userData', dir);
    app.setPath('sessionData', dir);
    process.env.PORTABLE_EXECUTABLE_DIR = dir;
    setTimeout(() => app.exit(2), 20000).unref();
}

async function check(app, windows, service) {
    const { session } = require('electron');
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
    const win = windows.createMainWindow({ show: false });
    await new Promise((resolve, reject) => {
        win.webContents.once('did-finish-load', resolve);
        win.webContents.once('did-fail-load', () => reject(new Error('Load failed')));
    });
    const ready = await win.webContents.executeJavaScript(`(async () => {
        const models = await window.api.getModelCatalog();
        return Boolean(document.getElementById('mic-button') && window.VTC.settings &&
            window.VTC.modelPicker && models.some(model => model.key === 'rumble-2-flash'));
    })()`);
    if (!ready || !service.sherpa || typeof require('sherpa-onnx-node').OfflineRecognizer.createAsync !== 'function') throw new Error('Startup verification failed');
    app.exit(0);
}

module.exports = { isolate, check };
