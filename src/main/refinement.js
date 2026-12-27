// src/main/refinement.js
// Hybrid two-pass transcription refinement:
// - Pass 2 audio re-decode with a stronger installed offline model (or Gemini when chosen).
// - Optional text-only polish pass with Gemini Flash-Lite (punctuation, casing, homophones).
// Always falls back cleanly to Pass 1 text so nothing the user spoke is ever lost.

const { GoogleGenAI } = require('@google/genai');
const { MODEL_REGISTRY, getModel } = require('../../stt/model-registry');
const { GEMINI_MODELS, localHint } = require('../../stt/config');
const { pcmToWav } = require('../../stt/audio');

const VALID_REFINE_LANGUAGES = new Set(['auto', 'en', 'es', 'zh', 'de', 'fr']);
const AUTO_REFINE_PRIORITY = Object.freeze([
    'parakeet-v3',
    'big-multilingual',
    'omni-multilingual',
    'canary-180m',
    'zh-en-big',
    'x-asr-zh-en',
    'zh-en-light'
]);

const MODEL_RANK = Object.freeze({
    'parakeet-v3': 90,
    'big-multilingual': 88,
    'omni-multilingual': 78,
    'canary-180m': 74,
    'zh-en-big': 72,
    'x-asr-zh-en': 65,
    'rumble-2-flash': 62,
    'zh-en-light': 55,
    'mini-multilingual': 40,
    'moonshine-en': 30,
    'tiny-multilingual': 25
});

const TEXT_POLISH_MODELS = Object.freeze(
    GEMINI_MODELS.filter((m) => m !== 'gemini-transcribe-1')
);
const POLISH_TIMEOUT_MS = 12000;

function isValidRefineModelKey(value) {
    return value === 'auto' || value === 'gemini' || Object.hasOwn(MODEL_REGISTRY, value);
}

function validateTwoPassSettings(input = {}, existing = {}) {
    const src = input && typeof input === 'object' ? input : {};
    const prev = existing && typeof existing === 'object' ? existing : {};
    const twoPassEnabled = src.twoPassEnabled !== undefined
        ? src.twoPassEnabled === true
        : prev.twoPassEnabled === true;
    const rawModel = src.refineModelKey !== undefined ? src.refineModelKey : prev.refineModelKey;
    const refineModelKey = isValidRefineModelKey(rawModel) ? rawModel : 'auto';
    const refinePolishGemini = src.refinePolishGemini !== undefined
        ? src.refinePolishGemini === true
        : prev.refinePolishGemini === true;
    const rawLang = src.refineLanguage !== undefined ? src.refineLanguage : prev.refineLanguage;
    const refineLanguage = VALID_REFINE_LANGUAGES.has(rawLang) ? rawLang : 'auto';
    return { twoPassEnabled, refineModelKey, refinePolishGemini, refineLanguage };
}

function pickRefineModel({
    primaryEngine = 'local',
    primaryModelKey = '',
    refineModelKey = 'auto',
    installedKeys = [],
    hasGeminiKey = false
} = {}) {
    const installed = new Set(installedKeys || []);
    if (refineModelKey === 'gemini') {
        return hasGeminiKey && primaryEngine !== 'gemini' ? 'gemini' : null;
    }
    if (refineModelKey && refineModelKey !== 'auto') {
        if (!Object.hasOwn(MODEL_REGISTRY, refineModelKey) || !installed.has(refineModelKey)) return null;
        if (primaryEngine === 'local' && refineModelKey === primaryModelKey) return null;
        return refineModelKey;
    }
    // Auto mode: pick the strongest installed offline model that strictly beats Pass 1.
    const primaryRank = primaryEngine === 'gemini' ? Infinity : (MODEL_RANK[primaryModelKey] ?? 0);
    for (const key of AUTO_REFINE_PRIORITY) {
        if (!installed.has(key)) continue;
        if (key === primaryModelKey) continue;
        if ((MODEL_RANK[key] ?? 0) > primaryRank) return key;
    }
    return null;
}

function resolveRefineHint({ modelKey, config, uiLanguage }) {
    if (!modelKey || modelKey === 'gemini') return uiLanguage || 'en';
    const explicit = config?.refineLanguage;
    if (VALID_REFINE_LANGUAGES.has(explicit) && explicit !== 'auto') return explicit;
    return localHint(config || {}, uiLanguage || 'en', modelKey);
}

function isReasonablePolish(original, polished) {
    const orig = String(original || '').trim();
    const next = String(polished || '').trim();
    if (!orig || !next) return false;
    const minLen = Math.max(1, Math.floor(orig.length * 0.4 - 10));
    const maxLen = Math.ceil(orig.length * 1.6 + 20);
    return next.length >= minLen && next.length <= maxLen;
}

function polishPrompt(lang) {
    if (lang === 'es') {
        return 'Corrige solo puntuación, mayúsculas, espacios y errores obvios de reconocimiento de voz en esta transcripción. Conserva exactamente el idioma, el significado y las palabras. No agregues, elimines, resumas, traduzcas ni respondas. Devuelve SOLO el texto corregido.';
    }
    if (lang === 'zh') {
        return '仅修正以下语音转写文本的标点、大小写、空格和明显的同音/识别错误。严格保留原语言、原意和用词。不要添加、删除、总结、翻译或回答任何内容。只输出修正后的文本。';
    }
    return 'Fix only punctuation, capitalization, spacing, and obvious speech-to-text errors in this dictation transcript. Preserve the exact language, meaning, and wording. Do not add, remove, summarize, translate, or answer anything. Output ONLY the cleaned transcript.';
}

async function polishTextWithGemini({ text, uiLanguage, getApiKeys, config = {}, createClient = null }) {
    const source = String(text || '').trim();
    if (!source) return { text: '', polished: false };
    const keys = typeof getApiKeys === 'function' ? getApiKeys() : [];
    if (!Array.isArray(keys) || keys.length === 0) return { text: source, polished: false };
    const preferred = TEXT_POLISH_MODELS.includes(config.geminiModel) ? config.geminiModel : TEXT_POLISH_MODELS[0];
    const chain = [preferred, ...TEXT_POLISH_MODELS.filter((m) => m !== preferred)];
    const prompt = `${polishPrompt(uiLanguage)}\n\nTranscript:\n${source}`;
    const makeAi = createClient || ((apiKey) => new GoogleGenAI({ apiKey }));

    for (const apiKey of keys) {
        const ai = makeAi(apiKey);
        for (const model of chain) {
            let timer;
            try {
                const call = ai.models.generateContent({ model, contents: prompt });
                call.catch(() => {});
                const timeout = new Promise((_, reject) => {
                    timer = setTimeout(() => reject(new Error('Polish timed out')), POLISH_TIMEOUT_MS);
                });
                const response = await Promise.race([call, timeout]);
                const candidate = String(response?.text ?? '').trim();
                if (isReasonablePolish(source, candidate)) {
                    return { text: candidate, polished: true, polishModel: model };
                }
            } catch {
                // Fall through to next model/key or return unpolished text.
            } finally {
                clearTimeout(timer);
            }
        }
    }
    return { text: source, polished: false };
}

async function getInstalledModelKeys(sttService) {
    if (!sttService?.cache?.isInstalled) return [];
    const keys = Object.keys(MODEL_REGISTRY);
    const flags = await Promise.all(keys.map(async (key) => {
        try {
            const model = getModel(key);
            if (!model.verified) return false;
            return await sttService.cache.verifyInstalled(key);
        } catch {
            return false;
        }
    }));
    return keys.filter((_, i) => flags[i]);
}

function createRefiner({ sttService, geminiTranscriber, loadConfig, getApiKeys, polishFn = null }) {
    const runPolish = polishFn || ((args) => polishTextWithGemini({ ...args, getApiKeys }));

    async function resolve({ engine, modelKey }) {
        const config = loadConfig();
        if (config.twoPassEnabled !== true) return { active: false, pass2Model: null, polishGemini: false };
        const installedKeys = await getInstalledModelKeys(sttService);
        const hasGeminiKey = getApiKeys().length > 0;
        const pass2Model = pickRefineModel({
            primaryEngine: engine,
            primaryModelKey: modelKey,
            refineModelKey: config.refineModelKey || 'auto',
            installedKeys,
            hasGeminiKey
        });
        const polishGemini = config.refinePolishGemini === true && hasGeminiKey;
        return {
            active: !!pass2Model || polishGemini,
            pass2Model,
            polishGemini
        };
    }

    async function refine({ samples, sampleRate = 16000, pass1Text = '', primaryEngine = 'local', primaryModelKey = '', uiLanguage = 'en', pass2Model = null, polishGemini = false }) {
        const config = loadConfig();
        let text = String(pass1Text || '').trim();
        let usedPass2Model = null;
        let fallback = false;
        let polished = false;

        if (pass2Model && samples && samples.length > 0) {
            try {
                let res;
                if (pass2Model === 'gemini') {
                    const wav = pcmToWav(samples, sampleRate);
                    res = await geminiTranscriber({
                        arrayBuffer: wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength),
                        mimeType: 'audio/wav',
                        uiLanguage: resolveRefineHint({ modelKey: 'gemini', config, uiLanguage })
                    });
                } else {
                    res = await sttService.transcribe({
                        engine: 'local',
                        modelKey: pass2Model,
                        pcm: samples,
                        sampleRate,
                        ecoMode: config.ecoMode !== false,
                        uiLanguage: resolveRefineHint({ modelKey: pass2Model, config, uiLanguage }),
                        deliver: false
                    });
                }
                const candidate = String(res?.text || '').trim();
                if (res?.success && candidate) {
                    text = candidate;
                    usedPass2Model = res.model || pass2Model;
                } else {
                    fallback = true;
                }
            } catch {
                fallback = true;
            }
        }

        if (polishGemini && text) {
            try {
                const result = await runPolish({
                    text,
                    uiLanguage: config.refineLanguage && config.refineLanguage !== 'auto' ? config.refineLanguage : uiLanguage,
                    config
                });
                if (result?.polished && result.text) {
                    text = result.text;
                    polished = true;
                }
            } catch {
                // Keep pre-polish text.
            }
        }

        return {
            text,
            pass2Model: usedPass2Model,
            polished,
            fallback,
            primaryModelKey: primaryEngine === 'gemini' ? 'gemini' : primaryModelKey
        };
    }

    async function getStatus() {
        const config = loadConfig();
        const installedKeys = await getInstalledModelKeys(sttService);
        const hasGeminiKey = getApiKeys().length > 0;
        const effectiveModelKey = pickRefineModel({
            primaryEngine: config.sttEngine,
            primaryModelKey: config.localModelKey,
            refineModelKey: config.refineModelKey || 'auto',
            installedKeys,
            hasGeminiKey
        });
        return {
            effectiveModelKey,
            installedKeys,
            hasGeminiKey
        };
    }

    return { resolve, refine, getStatus };
}

module.exports = {
    AUTO_REFINE_PRIORITY,
    MODEL_RANK,
    TEXT_POLISH_MODELS,
    VALID_REFINE_LANGUAGES,
    isValidRefineModelKey,
    validateTwoPassSettings,
    pickRefineModel,
    resolveRefineHint,
    isReasonablePolish,
    polishTextWithGemini,
    getInstalledModelKeys,
    createRefiner
};
