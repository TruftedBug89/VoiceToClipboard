// tests/refinement.test.js
// Unit tests for hybrid two-pass refinement and live-dictation Pass 2 integration.
const assert = require('node:assert/strict');
const test = require('node:test');
const {
    validateTwoPassSettings,
    pickRefineModel,
    resolveRefineHint,
    isReasonablePolish,
    polishTextWithGemini,
    createRefiner
} = require('../src/main/refinement');
const { createLiveDictation } = require('../src/main/live-dictation');
const { createLiveTarget } = require('../src/main/live-target');

test('validateTwoPassSettings clamps invalid values and preserves previous valid choices', () => {
    const next = validateTwoPassSettings({
        twoPassEnabled: true,
        refineModelKey: 'bogus-model',
        refinePolishGemini: true,
        refineLanguage: 'xx'
    });
    assert.deepEqual(next, {
        twoPassEnabled: true,
        refineModelKey: 'auto',
        refinePolishGemini: true,
        refineLanguage: 'auto'
    });
    const kept = validateTwoPassSettings({}, {
        twoPassEnabled: true,
        refineModelKey: 'omni-multilingual',
        refinePolishGemini: false,
        refineLanguage: 'es'
    });
    assert.deepEqual(kept, {
        twoPassEnabled: true,
        refineModelKey: 'omni-multilingual',
        refinePolishGemini: false,
        refineLanguage: 'es'
    });
});

test('pickRefineModel selects best installed upgrade in auto mode and respects explicit/gemini choices', () => {
    assert.equal(pickRefineModel({
        primaryModelKey: 'mini-multilingual',
        refineModelKey: 'auto',
        installedKeys: ['mini-multilingual', 'tiny-multilingual', 'omni-multilingual', 'parakeet-v3']
    }), 'parakeet-v3');
    assert.equal(pickRefineModel({
        primaryModelKey: 'mini-multilingual',
        refineModelKey: 'auto',
        installedKeys: ['mini-multilingual', 'tiny-multilingual']
    }), null);
    assert.equal(pickRefineModel({
        primaryModelKey: 'omni-multilingual',
        refineModelKey: 'omni-multilingual',
        installedKeys: ['omni-multilingual']
    }), null);
    assert.equal(pickRefineModel({
        primaryModelKey: 'mini-multilingual',
        refineModelKey: 'canary-180m',
        installedKeys: ['mini-multilingual', 'canary-180m']
    }), 'canary-180m');
    assert.equal(pickRefineModel({
        primaryModelKey: 'mini-multilingual',
        refineModelKey: 'canary-180m',
        installedKeys: ['mini-multilingual']
    }), null);
    assert.equal(pickRefineModel({
        primaryEngine: 'local',
        primaryModelKey: 'mini-multilingual',
        refineModelKey: 'gemini',
        hasGeminiKey: true
    }), 'gemini');
    assert.equal(pickRefineModel({
        primaryEngine: 'gemini',
        refineModelKey: 'gemini',
        hasGeminiKey: true
    }), null);
});

test('resolveRefineHint honors explicit refineLanguage and falls back to model hint', () => {
    assert.equal(resolveRefineHint({
        modelKey: 'omni-multilingual',
        config: { refineLanguage: 'es', localTier: 'mini', localLanguage: 'auto' },
        uiLanguage: 'en'
    }), 'es');
    assert.equal(resolveRefineHint({
        modelKey: 'canary-180m',
        config: { refineLanguage: 'auto', localTier: 'canary', localModelKey: 'canary-180m', localLanguage: 'fr' },
        uiLanguage: 'en'
    }), 'fr');
});

test('isReasonablePolish blocks empty or wildly expanded hallucinated replies', () => {
    assert.equal(isReasonablePolish('hello world test', 'Hello, world test.'), true);
    assert.equal(isReasonablePolish('hello world', ''), false);
    assert.equal(isReasonablePolish('hi', 'Sure! Here is a long paragraph explaining everything you asked about in great detail today.'), false);
});

test('polishTextWithGemini uses text models, skips transcribe-1, and falls back cleanly', async () => {
    const used = [];
    const result = await polishTextWithGemini({
        text: 'hello world plan briefly',
        uiLanguage: 'en',
        config: { geminiModel: 'gemini-transcribe-1' },
        getApiKeys: () => ['fake-test-key'],
        createClient: () => ({
            models: {
                generateContent: async ({ model }) => {
                    used.push(model);
                    return { text: 'Hello world, plan briefly.' };
                }
            }
        })
    });
    assert.equal(result.polished, true);
    assert.equal(result.text, 'Hello world, plan briefly.');
    assert.notEqual(used[0], 'gemini-transcribe-1');

    const fallback = await polishTextWithGemini({
        text: 'keep me',
        uiLanguage: 'en',
        getApiKeys: () => ['fake-test-key'],
        createClient: () => ({
            models: { generateContent: async () => { throw new Error('boom'); } }
        })
    });
    assert.deepEqual(fallback, { text: 'keep me', polished: false });
});

test('createRefiner re-decodes with Pass 2, polishes, and falls back to Pass 1 on failure', async () => {
    const refiner = createRefiner({
        sttService: {
            cache: { isInstalled: async () => true, verifyInstalled: async (k) => ['mini-multilingual', 'omni-multilingual'].includes(k) },
            transcribe: async (req) => ({ success: true, text: `refined by ${req.modelKey}` })
        },
        geminiTranscriber: async () => ({ success: false }),
        loadConfig: () => ({ twoPassEnabled: true, refineModelKey: 'auto', refinePolishGemini: true, refineLanguage: 'en', ecoMode: true }),
        getApiKeys: () => ['fake-test-key'],
        polishFn: async ({ text }) => ({ text: `${text}.`, polished: true })
    });
    const resolved = await refiner.resolve({ engine: 'local', modelKey: 'mini-multilingual' });
    assert.deepEqual(resolved, { active: true, pass2Model: 'omni-multilingual', polishGemini: true });

    const out = await refiner.refine({
        samples: new Float32Array(3200).fill(0.1),
        pass1Text: 'raw draft',
        primaryModelKey: 'mini-multilingual',
        pass2Model: 'omni-multilingual',
        polishGemini: true
    });
    assert.equal(out.text, 'refined by omni-multilingual.');
    assert.equal(out.pass2Model, 'omni-multilingual');
    assert.equal(out.polished, true);

    const failingRefiner = createRefiner({
        sttService: { transcribe: async () => { throw new Error('decode failed'); } },
        geminiTranscriber: async () => ({ success: false }),
        loadConfig: () => ({ ecoMode: true }),
        getApiKeys: () => [],
        polishFn: async ({ text }) => ({ text, polished: false })
    });
    const kept = await failingRefiner.refine({
        samples: new Float32Array(3200).fill(0.1),
        pass1Text: 'keep pass one',
        pass2Model: 'omni-multilingual',
        polishGemini: false
    });
    assert.equal(kept.text, 'keep pass one');
    assert.equal(kept.fallback, true);
});

test('live dictation in two-pass mode previews without typing, emits refining, and types Pass 2 once on stop', async () => {
    const typed = [];
    const updates = [];
    const target = createLiveTarget({
        getForegroundWindow: () => ({}),
        windowAddress: () => 1n,
        getFocusInfo: () => ({ focusHwnd: {}, password: false }),
        isWindow: () => true,
        typeUnicodeText: () => true
    }).capture();
    const live = createLiveDictation({
        sttService: {
            prepareRecording: async () => {},
            scheduleIdleUnload: () => {},
            transcribe: async () => ({ success: true, text: 'draft cyrillic pass one' })
        },
        geminiTranscriber: async () => ({ success: false }),
        refineSession: async ({ pass1Text }) => {
            assert.equal(pass1Text, 'draft cyrillic pass one');
            return { text: 'Clean refined sentence.', pass2Model: 'omni-multilingual', polished: false };
        },
        typeInto: (_t, text) => { typed.push(text); return true; },
        isTargetFocused: () => true,
        deliverFallback: () => ({}),
        copyToClipboard: () => {},
        loadConfig: () => ({ silenceThreshold: 12, alwaysCopyToClipboard: true, outputMode: 'clipboard', ecoMode: true, localModelKey: 'mini-multilingual' }),
        onUpdate: (p) => updates.push(p),
        isFastModel: () => false
    });
    const id = live.begin({
        engine: 'local',
        modelKey: 'mini-multilingual',
        uiLanguage: 'en',
        hint: 'en',
        target,
        refinement: { active: true, pass2Model: 'omni-multilingual', polishGemini: false }
    });
    const BLOCK = 1360;
    for (let i = 0; i < 12; i++) live.push(id, new Float32Array(BLOCK).fill(0.3), 45);
    for (let i = 0; i < 18; i++) live.push(id, new Float32Array(BLOCK).fill(0.001), 3);
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    assert.deepEqual(typed, [], 'Pass 1 must stay in the caption pill while speaking');
    assert.ok(updates.some((u) => u.kind === 'preview'));

    const res = await live.end(id);
    assert.equal(res.success, true);
    assert.equal(res.refined, true);
    assert.equal(res.text, 'Clean refined sentence.');
    assert.deepEqual(typed, ['Clean refined sentence.']);
    assert.ok(updates.some((u) => u.kind === 'refining'));
});
