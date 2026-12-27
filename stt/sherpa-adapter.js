const { phraseChunks, boostQuietSpeech } = require('./phrase-chunks');
const { recognizerConfig, languageHint } = require('./recognizer-config');
const sherpa = require('sherpa-onnx-node');
const { getModel } = require('./model-registry');
const { validatePcm } = require('./audio');

// Whisper decodes a single continuous segment per call and its decoder caps
// the output at n_text_ctx (~448) tokens, so a long dictation gets truncated
// mid-sentence even though the recording is complete. Splitting the clip into
// ~28 s chunks (safely under Whisper's 30 s window) gives every chunk its own
// token budget; the results are then stitched back together. Other decoders with length limits use phraseChunks.
const WHISPER_CHUNK_SECONDS = 28;
const WHISPER_OVERLAP_SECONDS = 1;

/**
 * Pure chunk plan for Whisper long-audio handling (unit-tested). Returns
 * [start, end) sample ranges covering the whole buffer with a 1 s overlap so
 * no words are lost at the seams.
 * @param {number} sampleCount
 * @param {number} [sampleRate]
 * @returns {Array<{start: number, end: number}>}
 */
function whisperChunkPlan(sampleCount, sampleRate = 16000) {
 const chunkLen = Math.round(WHISPER_CHUNK_SECONDS * sampleRate);
 const step = Math.round((WHISPER_CHUNK_SECONDS - WHISPER_OVERLAP_SECONDS) * sampleRate);
 if (sampleCount <= chunkLen) return [{ start: 0, end: sampleCount }];
 const ranges = [];
 for (let start = 0; start < sampleCount; start += step) {
 const end = Math.min(start + chunkLen, sampleCount);
 ranges.push({ start, end });
 if (end >= sampleCount) break;
 }
 return ranges;
}

/**
 * Removes a duplicated overlap prefix from `currText` when it exactly matches
 * the tail of `prevText` (the 1 s of audio that both chunks decoded). Falls
 * back to returning `currText` unchanged when no clean match is found.
 * @param {string} prevText
 * @param {string} currText
 * @returns {string}
 */
function dedupeWhisperOverlap(prevText, currText) {
 const prev = String(prevText || '').trim();
 const curr = String(currText || '').trim();
 if (!prev || !curr) return curr;
 const words = curr.split(/\s+/);
 // Overlap is ~1 s of speech (~2–4 words); try up to 12 to be safe.
 const max = Math.min(words.length, 12);
 for (let n = max; n >= 2; n--) {
 const candidate = words.slice(0, n).join(' ');
 if (prev.endsWith(candidate)) {
 return words.slice(n).join(' ').trim();
 }
 }
 return curr;
}

// sherpa-onnx-node exposes explicit release handles on newer builds, but older
// ones only free the native recognizer when V8 garbage-collects its wrapper.
// We do both: call any explicit releaser that exists, then schedule a forced
// GC (main.js enables --expose-gc) so the ~0.3–1.2 GB of native RAM comes back
// immediately when Power-Saving Mode unloads the model.
function freeNativeMemory(recognizer) {
 if (!recognizer) return;
 for (const method of ['free', 'delete', 'close', 'dispose', 'release']) {
 try {
 const fn = recognizer[method];
 if (typeof fn === 'function') {
 fn.call(recognizer);
 return;
 }
 } catch (e) { /* keep trying other releasers */ }
 }
}

function scheduleGc() {
 setImmediate(() => {
 try { global.gc && global.gc(); } catch (e) { /* --expose-gc not set: lazy GC */ }
 });
}

/**
 * LibriSpeech Zipformer emits 100% uppercase tokens with no punctuation.
 * When output contains letters and zero lowercase characters, convert it to
 * readable sentence case while preserving standalone English pronoun "I".
 * @param {string} text
 * @returns {string}
 */
function normalizeZipformerCaps(text) {
 const raw = String(text || '');
 if (!raw || !/[A-Z]/.test(raw) || /[a-z]/.test(raw)) return raw;
 const lower = raw.toLowerCase();
 const withI = lower.replace(/\bi(?=(?:'(?:m|ll|d|ve|re))?\b)/g, 'I');
 return withI.replace(/^(\s*)([a-z])/, (_, lead, ch) => lead + ch.toUpperCase());
}

class SherpaAdapter {
 constructor(cache) {
 this.cache = cache;
 this.loaded = null;
 }

 async load(modelKey, uiLanguage) {
 const model = getModel(modelKey);
 const langHint = languageHint(model, uiLanguage);
 if (this.loaded?.modelKey === modelKey && this.loaded.langHint === langHint) return this.loaded;
 await this.unload();
 const modelPath = await this.cache.getInstalledPath(modelKey);
 if (!modelPath) throw new Error('Model weights are not downloaded yet.');

 const config = recognizerConfig(model, modelPath, langHint);
 let loadTimer;
 const createPromise = sherpa.OfflineRecognizer.createAsync(config);
 const timeoutPromise = new Promise((_, reject) => {
 loadTimer = setTimeout(() => reject(new Error('Offline recognizer initialization timed out.')), 60000);
 });
 let recognizer;
 try {
 recognizer = await Promise.race([createPromise, timeoutPromise]);
 } finally {
 clearTimeout(loadTimer);
 }
 if (!recognizer) throw new Error('Offline recognizer initialization failed.');
 this.loaded = { modelKey, recognizer, modelPath, langHint };
 return this.loaded;
 }

 async unload() {
 if (!this.loaded) return;
 const { recognizer } = this.loaded;
 this.loaded = null;
 freeNativeMemory(recognizer);
 scheduleGc();
 }

 async transcribe(modelKey, pcm, sampleRate = 16000, opts = {}) {
 const samples = validatePcm(pcm, sampleRate);
 const loaded = await this.load(modelKey, opts?.uiLanguage);

 const decodeChunk = async (chunkSamples) => {
 const stream = loaded.recognizer.createStream();
 try {
 stream.acceptWaveform({ sampleRate, samples: chunkSamples });
 const result = await loaded.recognizer.decodeAsync(stream);
 const text = (result?.text || loaded.recognizer.getResult(stream)?.text || '').trim();
 return modelKey === 'tiny-multilingual' ? normalizeZipformerCaps(text) : text;
 } finally {
 freeNativeMemory(stream);
 }
 };

 const registryModel = getModel(modelKey);
 if (modelKey === 'parakeet-v3' || registryModel.phraseLimit) {
 const parts = [];
 for (const chunk of phraseChunks(samples, sampleRate, registryModel.phraseLimit)) {
 const text = await decodeChunk(modelKey === 'parakeet-v3' ? boostQuietSpeech(chunk) : chunk);
 if (text) parts.push(text);
 }
 return parts.join(' ');
 }

 // Whisper caps each decode at n_text_ctx (~448) tokens, truncating long
 // dictations. Split long clips into overlapping ~28 s chunks so every
 // chunk gets its own token budget, then stitch with overlap dedup.
 if (registryModel.backend === 'whisper' && samples.length > Math.round(WHISPER_CHUNK_SECONDS * sampleRate)) {
 const parts = [];
 for (const { start, end } of whisperChunkPlan(samples.length, sampleRate)) {
 const text = await decodeChunk(samples.subarray(start, end));
 if (!text) continue;
 const stitched = parts.length ? dedupeWhisperOverlap(parts[parts.length - 1], text) : text;
 if (stitched) parts.push(stitched);
 }
 return parts.join(' ').replace(/\s+/g, ' ').trim();
 }
 return decodeChunk(samples);
 }
}

module.exports = {
 SherpaAdapter,
 normalizeZipformerCaps,
 whisperChunkPlan,
 dedupeWhisperOverlap,
 WHISPER_CHUNK_SECONDS,
 WHISPER_OVERLAP_SECONDS
};