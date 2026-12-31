const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { SttService } = require('../stt');
const { getModel } = require('../stt/model-registry');
const { getRollPolicy } = require('../stt/live-tuning');
const { validateSttConfig } = require('../stt/config');
const { TinyAsrAdapter } = require('../stt/tinyasr-adapter');

for (const language of ['en', 'es', 'zh']) {
    test('TinyASR ' + language + ' has a fixed language, verified files and draft captions', () => {
        const key = 'tinyasr-' + language;
        const model = getModel(key);
        assert.equal(validateSttConfig({ localTier: key }).localModelKey, key);
        assert.deepEqual(model.languages, [language]);
        assert.equal(getRollPolicy(model).mode, 'draft');
        assert.match(model.mirrorBase, /^https:\/\/raw\.githubusercontent\.com\/dkaraush\/tinyasr\/[a-f0-9]{40}$/);
        assert.deepEqual(model.expectedFiles, ['web/tinyasr.wasm', 'models/silero_vad.onnx.gz', model.archiveName]);
        assert.equal(model.fileHashes[model.archiveName], model.sha256);
        assert.equal(Object.values(model.fileSizes).reduce((a, b) => a + b), model.downloadBytes);
    });
}

test('switching recognizers frees the previous backend and keeps the selected pack', async () => {
    const service = new SttService({ modelsDir: '.' });
    const calls = [];
    service.cache.verifyInstalled = async () => true;
    function stub(modelKey) {
        return {
            loaded: { modelKey },
            async unload() { if (this.loaded) calls.push('release ' + modelKey); this.loaded = null; },
            async transcribe(key) { this.loaded = { modelKey: key }; calls.push(key); return 'ok'; }
        };
    }
    service._sherpa = stub('mini-multilingual');
    service._tiny = stub('tinyasr-es');
    try {
        for (const modelKey of ['tinyasr-es', 'mini-multilingual']) {
            const result = await service.transcribe({
                engine: 'local', modelKey, pcm: Float32Array.of(0.1), ecoMode: false, deliver: false
            });
            assert.equal(result.text, 'ok');
        }
        assert.deepEqual(calls, ['release mini-multilingual', 'tinyasr-es', 'release tinyasr-es', 'mini-multilingual']);
    } finally { await service.unloadAll(); }
});

test('worker rejects modified runtime bytes before compilation and releases its state', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vtc-tinyasr-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    await fs.mkdir(path.join(root, 'web'));
    await fs.writeFile(path.join(root, 'web/tinyasr.wasm'), 'invalid');
    const adapter = new TinyAsrAdapter({ getInstalledPath: async () => root });
    await assert.rejects(adapter.load('tinyasr-en'), /integrity/);
    assert.equal(adapter.loaded, null);
    await assert.rejects(adapter.transcribe('tinyasr-en', new Float32Array(2), 48000), /16000/);
});
