const test = require('node:test');
const assert = require('node:assert/strict');
const { SttService } = require('../stt');
const { recommendedTierForRam, deriveLocalModelKey, migrateConfig, validateSttConfig, GEMINI_MODELS } = require('../stt/config');
const { getModel, getModelKey } = require('../stt/model-registry');
const { phraseChunks, boostQuietSpeech } = require('../stt/phrase-chunks');
const { selectSource, sourceStatus, protectOverride } = require('../src/main/gemini-access');

test('explicit override takes precedence, removal restores the environment, legacy installs still resolve', () => {
    for (const legacy of [false, true]) {
        assert.equal(selectSource({ override: true, environment: true, legacy }), 'override');
        assert.equal(selectSource({ override: true, environment: false, legacy }), 'override');
        assert.equal(selectSource({ override: false, environment: true, legacy }), 'env');
        assert.equal(selectSource({ override: false, environment: false, legacy }), legacy ? 'config' : 'none');
    }
    assert.deepEqual(sourceStatus({ encryptedApiKeys: true }, true), {
        source: 'override', hasKey: true, hasEnvironment: true, hasSaved: true, count: 1
    });
    assert.equal(protectOverride('   ', null), null);
    assert.equal(protectOverride([], null), null);
});

test('Gemini preferences survive migration and unsupported values use the default', () => {
    for (const geminiModel of GEMINI_MODELS) {
        assert.equal(migrateConfig({ geminiModel }).geminiModel, geminiModel);
        assert.equal(validateSttConfig({ geminiModel }).geminiModel, geminiModel);
    }
    assert.equal(migrateConfig({ geminiModel: 'gemini-2.0-flash' }).geminiModel, GEMINI_MODELS[0]);
});

test('low memory recommendations respect language coverage', () => {
    assert.equal(recommendedTierForRam(4, 'es'), 'mini');
    assert.equal(recommendedTierForRam(8, 'zh'), 'zh-light');
    assert.deepEqual(getModel('tiny-multilingual').languages, ['en']);
    assert.equal(deriveLocalModelKey('parakeet'), getModelKey('parakeet'));
    assert.equal(validateSttConfig({ localTier: 'parakeet' }).localModelKey, 'parakeet-v3');
});

test('Parakeet chooses quiet boundaries, shares buffers and never drops a sample', () => {
    const pcm = new Float32Array(4300).fill(0.5);
    pcm.fill(0, 1640, 1680);
    const chunks = [...phraseChunks(pcm, 100)];
    assert.ok(chunks[0].length > 1640 && chunks[0].length < 1680);
    let offset = 0;
    for (const chunk of chunks) {
        assert.equal(chunk.buffer, pcm.buffer);
        assert.equal(chunk.byteOffset, offset * 4);
        assert.ok(chunk.length <= 2000 && chunk.length >= 200);
        offset += chunk.length;
    }
    assert.equal(offset, pcm.length);
    assert.equal(boostQuietSpeech(pcm), pcm);
    const quiet = Float32Array.of(0.01, -0.02);
    const boosted = boostQuietSpeech(quiet);
    assert.equal(boosted[1], quiet[1] * 8);
    assert.notEqual(boosted.buffer, quiet.buffer);
});

test('recording preparation runs before decode, with no overlapping native operations', async () => {
    const service = new SttService({ modelsDir: '.' });
    const steps = [];
    service.cache.verifyInstalled = async () => true;
    service._sherpa = {
        async load(model, lang) { steps.push([model, lang]); await new Promise(resolve => setImmediate(resolve)); steps.push('loaded'); },
        async transcribe() { steps.push('decoded'); return 'ok'; },
        async unload() { steps.push('unloaded'); }
    };
    const modelKey = 'parakeet-v3';
    const prep = service.prepareRecording(modelKey, 'es');
    const decode = service.transcribe({ engine: 'local', pcm: Float32Array.of(0.5), modelKey, ecoMode: false });
    await prep;
    assert.equal((await decode).success, true);
    await service.unloadAll();
    assert.deepEqual(steps, [[modelKey, 'es'], 'loaded', 'decoded', 'unloaded']);
    assert.equal(service.idleTimer, null);
});

test('preparation skips unverified downloads and decode failure releases memory', async () => {
    const service = new SttService({ modelsDir: '.' });
    const modelKey = 'mini-multilingual';
    service.cache.verifyInstalled = async () => false;
    await service.prepareRecording(modelKey, 'en');
    assert.equal(service._sherpa, null);
    let unloaded = false;
    service.cache.verifyInstalled = async () => true;
    service._sherpa = {
        async transcribe() { throw new Error('decode failed'); },
        async unload() { unloaded = true; }
    };
    await assert.rejects(service.transcribeLocal({ modelKey, ecoMode: true }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(unloaded, true);
});
