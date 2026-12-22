// tests/update-guard.test.js
// Unit tests for single-version backup, config recovery, and automatic crash-loop rollback.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
    backupInstallDir,
    hasPreviousBackup,
    restoreConfigIfBroken,
    recordPendingUpdate,
    evaluateBootGuard,
    markBootHealthy,
    consumeRollbackTarget
} = require('../src/main/update-guard');

function makeTempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'vtc-guard-'));
}

test('pending update triggers rollback on second failed boot and preserves backup after healthy boot', async () => {
    const dir = makeTempDir();
    try {
        const installDir = path.join(dir, 'app');
        const backupDir = path.join(dir, 'previous');
        const userData = path.join(dir, 'userdata');
        fs.mkdirSync(installDir, { recursive: true });
        fs.writeFileSync(path.join(installDir, 'VoiceToClipboard.exe'), 'old-exe');

        const exePath = await backupInstallDir(installDir, backupDir, 'VoiceToClipboard.exe');
        assert.equal(fs.readFileSync(exePath, 'utf8'), 'old-exe');

        recordPendingUpdate(userData, {
            previousVersion: '5.3.0',
            previousDir: backupDir,
            previousExe: exePath,
            targetVersion: '5.4.0'
        });

        // First boot enters monitor mode.
        const first = evaluateBootGuard(userData, '5.4.0');
        assert.equal(first.action, 'monitor');
        assert.equal(first.state.bootAttempts, 1);

        // Second boot without markBootHealthy triggers immediate rollback.
        const second = evaluateBootGuard(userData, '5.4.0');
        assert.equal(second.action, 'rollback');
        assert.equal(second.state.rolledBackFrom, '5.4.0');
        assert.equal(hasPreviousBackup(userData).previousVersion, '5.3.0');

        // Healthy boot clears pending while keeping manual revert available.
        recordPendingUpdate(userData, {
            previousVersion: '5.3.0',
            previousDir: backupDir,
            previousExe: exePath,
            targetVersion: '5.4.0'
        });
        evaluateBootGuard(userData, '5.4.0');
        markBootHealthy(userData, '5.4.0');
        assert.equal(evaluateBootGuard(userData, '5.4.0').action, 'none');
        assert.equal(hasPreviousBackup(userData).previousVersion, '5.3.0');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('consumeRollbackTarget fires once on fatal startup crash and backupInstallDir replaces old snapshot', async () => {
    const dir = makeTempDir();
    try {
        const installDir = path.join(dir, 'app');
        const backupDir = path.join(dir, 'previous');
        const userData = path.join(dir, 'userdata');
        fs.mkdirSync(installDir, { recursive: true });
        fs.writeFileSync(path.join(installDir, 'VoiceToClipboard.exe'), 'v1');
        const exe = await backupInstallDir(installDir, backupDir, 'VoiceToClipboard.exe');
        fs.writeFileSync(path.join(installDir, 'VoiceToClipboard.exe'), 'v2');
        await backupInstallDir(installDir, backupDir, 'VoiceToClipboard.exe');
        assert.equal(fs.readFileSync(exe, 'utf8'), 'v2');

        recordPendingUpdate(userData, {
            previousVersion: '5.3.0',
            previousDir: backupDir,
            previousExe: exe,
            targetVersion: '6.0.0'
        });
        assert.equal(consumeRollbackTarget(userData, '6.0.0'), exe);
        assert.equal(consumeRollbackTarget(userData, '6.0.0'), null);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('restoreConfigIfBroken only restores when config.json is missing or corrupt', () => {
    const dir = makeTempDir();
    try {
        const cfg = path.join(dir, 'config.json');
        const bak = `${cfg}.pre-update.bak`;
        fs.writeFileSync(bak, JSON.stringify({ theme: 'terminal' }));
        fs.writeFileSync(cfg, JSON.stringify({ theme: 'ocean' }));
        assert.equal(restoreConfigIfBroken(cfg), false, 'valid user config must never be overwritten');
        assert.equal(JSON.parse(fs.readFileSync(cfg, 'utf8')).theme, 'ocean');

        fs.writeFileSync(cfg, '{broken json');
        assert.equal(restoreConfigIfBroken(cfg), true);
        assert.equal(JSON.parse(fs.readFileSync(cfg, 'utf8')).theme, 'terminal');

        fs.unlinkSync(cfg);
        assert.equal(restoreConfigIfBroken(cfg), true);
        assert.equal(JSON.parse(fs.readFileSync(cfg, 'utf8')).theme, 'terminal');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('backupInstallDir copies nested resources/app.asar intact and cleans up staging dir on failure', async () => {
    const dir = makeTempDir();
    try {
        const installDir = path.join(dir, 'app');
        const resDir = path.join(installDir, 'resources');
        const backupDir = path.join(dir, 'previous');
        fs.mkdirSync(resDir, { recursive: true });
        fs.writeFileSync(path.join(installDir, 'VoiceToClipboard.exe'), 'exe-bytes');
        fs.writeFileSync(path.join(resDir, 'app.asar'), 'raw-asar-archive-bytes');

        const exePath = await backupInstallDir(installDir, backupDir, 'VoiceToClipboard.exe');
        assert.equal(fs.readFileSync(exePath, 'utf8'), 'exe-bytes');
        assert.equal(fs.readFileSync(path.join(backupDir, 'resources', 'app.asar'), 'utf8'), 'raw-asar-archive-bytes');

        // Simulated copy failure must not leak staging folder or destroy the existing backup.
        const failingFs = {
            existsSync: fs.existsSync.bind(fs),
            promises: {
                mkdir: fs.promises.mkdir.bind(fs.promises),
                rm: fs.promises.rm.bind(fs.promises),
                readdir: fs.promises.readdir.bind(fs.promises),
                rename: fs.promises.rename.bind(fs.promises),
                readlink: fs.promises.readlink.bind(fs.promises),
                symlink: fs.promises.symlink.bind(fs.promises),
                copyFile: async (src, dst) => {
                    if (src.endsWith('app.asar')) throw new Error('Invalid package app.asar');
                    return fs.promises.copyFile(src, dst);
                }
            }
        };
        await assert.rejects(
            () => backupInstallDir(installDir, backupDir, 'VoiceToClipboard.exe', failingFs),
            /Invalid package/
        );
        const stageDir = `${backupDir}.staging-${process.pid}`;
        assert.equal(fs.existsSync(stageDir), false, 'staging folder must be cleaned up on failure');
        assert.equal(fs.readFileSync(exePath, 'utf8'), 'exe-bytes', 'existing backup must remain intact');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
