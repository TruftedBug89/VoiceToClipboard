// Hidden Electron widget using real Web Audio and MediaRecorder with synthetic input.
// The parent fixture denies device access and serves all settings from memory.
const { BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

async function checkDictation(source, config) {
    const widget = new BrowserWindow({
        show: false,
        webPreferences: {
            preload: path.join(source, 'preload.js'), sandbox: false,
            nodeIntegration: false, contextIsolation: true, backgroundThrottling: false
        }
    });
    const web = widget.webContents;
    const run = script => web.executeJavaScript(script);
    async function waitFor(expression) {
        for (let attempt = 0; attempt < 100; attempt++) {
            if (await run(expression)) return;
            await delay(50);
        }
        assert.fail('Widget timed out waiting for ' + expression);
    }

    Object.assign(config, {
        sttEngine: 'local', modelAvailable: true, isDownloaded: true, playFinishSound: false,
        liveDictation: true, autoStopEnabled: false, firstRun: false
    });
    const calls = [];
    let sessionId = 0;
    let bytes = 0;
    ipcMain.handle('live-begin', () => {
        bytes = 0;
        calls.push('begin');
        return { ok: true, sessionId: ++sessionId, target: 'none' };
    });
    ipcMain.on('live-audio', (_, id, pcm) => {
        if (id === sessionId) bytes += pcm.byteLength;
    });
    ipcMain.handle('live-end', (_, id, cancel) => {
        calls.push(id === sessionId && bytes && !cancel ? 'end' : 'invalid live session');
        return { success: true };
    });
    ipcMain.handle('transcribe-audio', (_, request) => {
        calls.push(request.pcm?.byteLength ? 'classic' : 'missing PCM');
        return { success: true };
    });

    try {
        await widget.loadFile(path.join(source, 'index.html'));
        await waitFor('window.VTC?.settings?.currentSttConfig?.liveDictation === true');
        await run(`
            window.testTracks = [];
            const testInput = new AudioContext();
            const oscillator = testInput.createOscillator();
            oscillator.start();
            VTC.audio.getMicStream = async () => {
                const output = testInput.createMediaStreamDestination();
                oscillator.connect(output);
                await testInput.resume();
                testTracks.push(output.stream.getAudioTracks()[0]);
                return output.stream;
            };
            void 0;
        `);
        for (const live of [true, false, true]) {
            web.send('toggle-recording');
            await waitFor('VTC.recording.isRecording');
            assert.equal(await run('VTC.live.isActive'), live);
            config.liveDictation = !live;
            web.send('settings-changed', config);
            await waitFor('VTC.settings.currentSttConfig.liveDictation === ' + !live);
            await delay(400);
            assert.equal(await run('VTC.live.isActive'), live);
            web.send('toggle-recording');
            await waitFor('!VTC.recording.isBusy');
            assert.equal(await run("testTracks.every(track => track.readyState === 'ended')"), true);
        }
        await run('testInput.close()');
        assert.deepEqual(calls, ['begin', 'end', 'classic', 'begin', 'end']);
        console.log('Live, classic and Live again passed with synthetic audio.');
    } finally {
        widget.destroy();
    }
}

module.exports = { checkDictation };
