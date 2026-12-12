// An Electron-based terminal may pass its own Node mode to children.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const installed = require('electron');
let executable = installed;
let temporary;

// On some Windows machines Chromium cannot create its window station from
// Documents. Test the runtime alone before touching the app or its profile.
if (process.platform === 'win32') {
    const probe = spawnSync(installed, ['--version'], { env, windowsHide: true, timeout: 10000 });
    if ((probe.status >>> 0) === 0x80000003) {
        temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'vtc-dev-electron-'));
        process.once('exit', () => {
            try { fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 3 }); }
            catch { console.warn('Could not clean up the temporary Electron runtime.'); }
        });
        fs.cpSync(path.dirname(installed), temporary, { recursive: true });
        executable = path.join(temporary, path.basename(installed));
    }
}

const child = spawn(executable, process.argv.slice(2), { env, stdio: 'inherit' });
child.on('exit', code => { process.exitCode = code ?? 1; });
