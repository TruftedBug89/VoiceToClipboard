const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const tar = require('tar');
const { MODEL_REGISTRY, getModel } = require('../stt/model-registry');
const { validateSttConfig, migrateConfig, localHint, GEMINI_MODELS } = require('../stt/config');
const { recognizerConfig, languageHint } = require('../stt/recognizer-config');
const { phraseChunks } = require('../stt/phrase-chunks');
const { extractArchive, findModelRoot } = require('../stt/model-cache');
const { requestTranscript } = require('../src/main/gemini-transcription');

test('Sherpa recognizers reference only files in their installation manifest', () => {
    const root = path.resolve('fixture-model');
    for (const model of Object.values(MODEL_REGISTRY)) {
        if (model.backend === 'tinyasr') continue;
        const { modelConfig } = recognizerConfig(model, root, 'es');
        assert.equal(modelConfig.provider, 'cpu');
        assert.equal(validateSttConfig({ localTier: model.tier }).localModelKey, model.key);
        const paths = Object.values(modelConfig).flatMap(v => typeof v === 'object' ? Object.values(v) : [v]);
        for (const filename of paths.filter(v => typeof v === 'string' && path.isAbsolute(v))) {
            const name = path.relative(root, filename).split(path.sep).join('/');
            assert.ok(model.expectedFiles.some(f => f === name || f.startsWith(name + '/')), name);
        }
    }
    const config = key => recognizerConfig(getModel(key), root, 'es').modelConfig;
    assert.equal(path.basename(config('x-asr-zh-en').transducer.decoder), 'decoder-epoch-99-avg-1.onnx');
    assert.equal(path.basename(config('moonshine-en').moonshine.mergedDecoder), 'decoder_model_merged.ort');
    assert.equal(config('rumble-2-flash').qwen3Asr.tokenizer, path.join(root, 'tokenizer'));
    assert.equal(config('rumble-2-flash').tokens, '');
});

test('explicit language survives a settings reload, never translates or forces an automatic model', () => {
    const cfg = migrateConfig({ ...migrateConfig({}), ...validateSttConfig({ localTier: 'canary', localLanguage: 'es' }) });
    const model = getModel(cfg.localModelKey);
    const hint = localHint(cfg, 'en');
    assert.equal(hint, 'es');
    assert.equal(localHint(cfg, 'en', 'parakeet-v3'), 'en');
    const { canary } = recognizerConfig(model, 'fixture', hint).modelConfig;
    assert.equal(canary.srcLang, 'es');
    assert.equal(canary.tgtLang, 'es');
    assert.equal(canary.usePnc, 1);
    assert.equal(languageHint(model, 'zh'), 'en');
    assert.equal(languageHint(getModel('rumble-2-flash'), 'es'), 'auto');
    assert.equal(languageHint(getModel('big-multilingual'), 'auto'), 'en');
    assert.equal(validateSttConfig({ localTier: 'light', localLanguage: 'zh' }).localLanguage, 'zh');
    assert.equal(validateSttConfig({ localTier: 'mini', localLanguage: 'zh' }).localLanguage, 'auto');
});

test('Moonshine uses short phrases without losing samples', () => {
    const pcm = new Float32Array(4512);
    const pieces = [...phraseChunks(pcm, 100, getModel('moonshine-en').phraseLimit)];
    assert.ok(pieces.every(p => p.length <= 1000 && p.length >= 200));
    assert.equal(pieces.reduce((n, p) => n + p.length, 0), pcm.length);
});

test('Rumble archive keeps nested tokenizer files and skips unrelated weights', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vtc-tar-test-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const output = path.join(dir, 'output');
    const archive = path.join(dir, 'fixture.tar');
    const files = getModel('rumble-2-flash').expectedFiles;
    await fs.mkdir(path.join(dir, 'model', 'tokenizer'), { recursive: true });
    await fs.mkdir(output);
    for (const f of [...files, 'extra.onnx', 'vocab.json']) {
        await fs.writeFile(path.join(dir, 'model', f), 'fixture');
    }
    await tar.c({ cwd: dir, file: archive }, ['model']);
    await extractArchive(archive, output, 'tar', files);
    assert.equal(findModelRoot(output, files), path.join(output, 'model'));
    for (const f of ['extra.onnx', 'vocab.json']) {
        await assert.rejects(fs.access(path.join(output, 'model', f)), { code: 'ENOENT' });
    }
});

test('cloud default sends inline verbatim audio without storing the interaction', async () => {
    const params = { model: GEMINI_MODELS[0], mimeType: 'audio/webm;codecs=opus', audioB64: 'AA==' };
    const ai = { interactions: { create: async input => {
        assert.equal(input.model, 'gemini-transcribe-1');
        assert.equal(input.store, false);
        assert.deepEqual(input.input, [{ type: 'audio', data: 'AA==', mime_type: 'audio/webm' }]);
        assert.equal(input.generation_config.transcription_config.mode.type, 'verbatim');
        return { status: 'completed', output_text: ' Hola ' };
    } } };
    assert.equal(await requestTranscript(ai, params), 'Hola');
    ai.interactions.create = async () => ({ status: 'failed' });
    await assert.rejects(requestTranscript(ai, params), /did not complete/);
    ai.interactions.create = async () => ({ status: 'completed', output_text: '' });
    assert.equal(await requestTranscript(ai, params), '');
});

test('existing Flash choices still use generateContent with the original prompt', async () => {
    const model = 'gemini-3.5-flash-lite';
    assert.equal(migrateConfig({ geminiModel: model }).geminiModel, model);
    const ai = { models: { generateContent: async input => {
        assert.equal(input.model, model);
        assert.equal(input.contents[1], 'transcribe');
        return { text: ' Hello ' };
    } } };
    assert.equal(await requestTranscript(ai, { model, prompt: 'transcribe' }), 'Hello');
});
