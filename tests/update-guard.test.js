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
