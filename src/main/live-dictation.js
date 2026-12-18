// src/main/live-dictation.js
// Live dictation sessions: phrases are transcribed while the speaker keeps talking and typed
// into the focused text field one by one. The recording buffer is the source of truth. Audio that
// an incremental pass could not confirm stays addressable and is transcribed once more when the
// session ends, so nothing the speaker said is dropped.
//
// This module has no Electron or Win32 dependencies: every side effect is injected, which keeps
// the session logic unit-testable in plain Node.

const { createLiveSegmenter } = require('../../stt/live-segmenter');
const { pcmToWav } = require('../../stt/audio');
const { sanitizeErrorMessage } = require('../../stt/error-sanitizer');

// A session whose audio stopped arriving without an end request is finalized on its own.
const IDLE_TIMEOUT_MS = 5000;
// Two seconds of 16 kHz Float32 audio, the largest block accepted from the renderer.
const MAX_BLOCK_BYTES = 16000 * 4 * 2;
// Shorter audio than this is treated as a click and not sent to a recognizer.
const MIN_CHUNK_SAMPLES = Math.round(16000 * 0.15);
// Cloud phrases cost quota. After this many incremental requests the rest waits for one final pass.
const GEMINI_MAX_INCREMENTAL = 4;
const TUNING = {
  local: { pauseMs: 650, minSpeechMs: 160, giveUpMs: 4000, maxSegmentMs: 12000 },
  gemini: { pauseMs: 900, minSpeechMs: 900, giveUpMs: 6000, maxSegmentMs: 20000 }
};

/**
 * Joins a newly recognized phrase onto the transcript with a single separating space.
 * @param {string} existing
 * @param {string} addition
 * @returns {string}
 */
function joinPhrase(existing, addition) {
  if (!existing) return addition;
  return /\s$/.test(existing) ? existing + addition : `${existing} ${addition}`;
}

/**
 * Creates the live dictation session manager.
 * @param {object} deps
 * @param {object} deps.sttService Offline transcription queue.
 * @param {Function} deps.geminiTranscriber Cloud transcriber built without delivery side effects.
 * @param {(target: object|null, text: string) => boolean} deps.typeInto Types into the focused field.
 * @param {(target: object|null) => boolean} deps.isTargetFocused Reports whether the field still has focus.
 * @param {(text: string) => object} deps.deliverFallback Classic output action for text not typed.
 * @param {(text: string) => void} [deps.copyToClipboard]
 * @param {() => object} deps.loadConfig
 * @param {(payload: object) => void} deps.onUpdate Notifies the widget.
 * @param {(sessionId: number) => void} [deps.onIdle] Audio stopped arriving without an end request.
 * @param {Function} [deps.appendHistory]
 * @param {Function} [deps.saveRecording]
 * @param {() => void} [deps.pressEnter]
 * @param {number} [deps.maxGeminiChunks]
 * @param {number} [deps.idleTimeoutMs]
 */
function createLiveDictation(deps) {
  const maxGeminiChunks = deps.maxGeminiChunks ?? GEMINI_MAX_INCREMENTAL;
  const idleTimeoutMs = deps.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  const sessions = new Map();
  let nextId = 0;

  function notify(session, kind, extra = {}) {
    try {
      deps.onUpdate({ sessionId: session.id, kind, chars: session.text.length, heldChars: session.held.length, ...extra });
    } catch (e) { /* the widget may be gone */ }
  }

  function armIdle(session) {
    clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => {
      session.idleTimer = null;
      if (!session.ending) deps.onIdle?.(session.id);
    }, idleTimeoutMs);
  }

  function hold(session, from) {
    if (session.unconfirmedFrom === null) session.unconfirmedFrom = from;
  }

  // Marks audio as not yet confirmed and reports the failure that caused it.
  function degrade(session, code, stage) {
    hold(session, session.activeRangeStart);
    session.degraded = { code: code || 'TRANSCRIPTION_ERROR', stage };
    notify(session, 'degraded', { code: session.degraded.code });
  }

  async function transcribeChunk(session, samples) {
    if (session.engine === 'gemini') {
      const wav = pcmToWav(samples, 16000);
      return deps.geminiTranscriber({
        arrayBuffer: wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength),
        mimeType: 'audio/wav',
        uiLanguage: session.uiLanguage
      });
    }
    return deps.sttService.transcribe({
      engine: 'local',
      modelKey: session.modelKey,
      pcm: samples,
      sampleRate: 16000,
      // Keep the model warm between phrases; eco mode unloads it when the session ends.
      ecoMode: false,
      uiLanguage: session.uiLanguage,
      deliver: false
    });
  }

  // Adds recognized text to the transcript and types it when the captured field has focus.
  function acceptPhrase(session, text) {
    session.phrases++;
    session.text = joinPhrase(session.text, text);
    const soFar = session.typed + session.held;
    const piece = (soFar && !/\s$/.test(soFar) ? ' ' : '') + text;
    const pending = session.held + piece;
    const canType = !!session.target && !session.target.password && deps.isTargetFocused(session.target);
    if (canType && deps.typeInto(session.target, pending)) {
      session.typed += pending;
      session.held = '';
      notify(session, 'typed', { text: session.text });
    } else {
      session.held = pending;
      notify(session, 'held', { text: session.text });
    }
  }

  function applyResult(session, result) {
    if (result && result.success && result.text) {
      if (result.model) session.model = result.model;
      acceptPhrase(session, result.text);
      return true;
    }
    return false;
  }

  async function processRange(session, range) {
    if (session.cancelled || session.unconfirmedFrom !== null) return;
    if (session.engine === 'gemini' && session.incremental >= maxGeminiChunks) {
      hold(session, range.start);
      return;
    }
    session.activeRangeStart = range.start;
    const samples = session.segmenter.slice(range.start, range.end);
    if (samples.length < MIN_CHUNK_SAMPLES) return;
    session.incremental++;
    let result;
    try {
      result = await transcribeChunk(session, samples);
    } catch (error) {
      result = { success: false, code: 'TRANSCRIPTION_ERROR', error: sanitizeErrorMessage(error) };
    }
    if (session.cancelled) return;
    if (applyResult(session, result)) return;
    // No speech is a definitive answer for the phrase; any other failure keeps its audio pending.
    if (!result || !result.success) {
      if (!result || result.code !== 'NO_SPEECH') degrade(session, result?.code, 'incremental');
    }
  }

  function enqueue(session, range) {
    session.queue = session.queue.then(() => processRange(session, range)).catch(() => {});
  }

  /**
   * Starts a session.
   * @param {object} options
   * @param {'local'|'gemini'} options.engine
   * @param {string} [options.modelKey] Offline model for the local engine.
   * @param {string} [options.uiLanguage]
   * @param {object|null} options.target Captured typing target.
   * @param {string} [options.hint] Language hint for the offline model warm-up.
   * @returns {number} Session id.
   */
  function begin({ engine, modelKey, uiLanguage, target, hint }) {
    const config = deps.loadConfig();
    const session = {
      id: ++nextId,
      engine: engine === 'gemini' ? 'gemini' : 'local',
      modelKey: modelKey || config.localModelKey,
      uiLanguage,
      target: target || null,
      startedAt: Date.now(),
      keepClipboard: config.alwaysCopyToClipboard !== false || config.outputMode === 'clipboard',
      pressEnter: config.pressEnter === true,
      saveRecording: config.saveRecordings === true,
      releaseModel: config.ecoMode !== false,
      segmenter: createLiveSegmenter({
        threshold: typeof config.silenceThreshold === 'number' ? config.silenceThreshold : 12,
        ...TUNING[engine === 'gemini' ? 'gemini' : 'local']
      }),
      queue: Promise.resolve(),
      idleTimer: null,
      ending: false,
      cancelled: false,
      unconfirmedFrom: null,
      degraded: null,
      activeRangeStart: 0,
      incremental: 0,
      text: '',
      typed: '',
      held: '',
      phrases: 0,
      model: null
    };
    sessions.set(session.id, session);
    if (session.engine === 'local') {
      // Overlap model loading with the first seconds of capture.
      deps.sttService.prepareRecording?.(session.modelKey, hint).catch(() => {});
    }
    armIdle(session);
    return session.id;
  }

  /**
   * Adds a block of 16 kHz audio. Blocks must arrive in capture order.
   * @param {number} sessionId
   * @param {Float32Array} block
   * @param {number} level Smoothed mic volume for this block.
   * @returns {boolean} False when the session is unknown or already ending.
   */
  function push(sessionId, block, level) {
    const session = sessions.get(sessionId);
    if (!session || session.ending) return false;
    armIdle(session);
    for (const range of session.segmenter.push(block, level)) enqueue(session, range);
    return true;
  }

  /**
   * Transcribes everything the incremental passes could not confirm, in one request.
   * @returns {Promise<void>}
   */
  async function finalPass(session) {
    const samples = session.segmenter.slice(session.unconfirmedFrom, session.segmenter.totalSamples);
    session.unconfirmedFrom = null;
    if (samples.length < MIN_CHUNK_SAMPLES) return;
    let result;
    try {
      result = await transcribeChunk(session, samples);
    } catch (error) {
      result = { success: false, code: 'TRANSCRIPTION_ERROR', error: sanitizeErrorMessage(error) };
    }
    if (session.cancelled || applyResult(session, result)) return;
    if (!result || !result.success) {
      if (!result || result.code !== 'NO_SPEECH') {
        session.degraded = { code: result?.code || 'TRANSCRIPTION_ERROR', stage: 'final' };
      }
    }
  }

  /**
   * Delivers text that could not be typed, saves the transcript and releases the model.
   * @returns {Promise<object>} Result summary for the widget.
   */
  async function finish(session) {
    if (session.cancelled) return { success: false, code: 'CANCELLED' };
    let fallback = false;
    if (session.held) {
      const canType = !!session.target && !session.target.password && deps.isTargetFocused(session.target);
      if (canType && deps.typeInto(session.target, session.held)) {
        session.typed += session.held;
        session.held = '';
      } else {
        fallback = true;
        deps.deliverFallback(session.held);
      }
    }
    if (session.text && session.keepClipboard) deps.copyToClipboard?.(session.text);
    if (session.typed && session.pressEnter && !fallback) deps.pressEnter?.();

    let recordingPath = null;
    if (session.text && session.saveRecording && deps.saveRecording) {
      try {
        recordingPath = await deps.saveRecording({ pcm: session.segmenter.audio(), sampleRate: 16000, mimeType: 'audio/wav' });
      } catch (e) { recordingPath = null; }
    }
    if (session.text && deps.appendHistory) {
      await deps.appendHistory(
        { success: true, text: session.text, model: session.model },
        { engine: session.engine, modelKey: session.modelKey, uiLanguage: session.uiLanguage },
        session.startedAt,
        recordingPath
      ).catch(() => {});
    }
    if (session.engine === 'local' && session.releaseModel) await deps.sttService.unloadAll?.().catch(() => {});

    if (!session.text) {
      if (session.degraded) return { success: false, code: session.degraded.code };
      return { success: false, code: 'NO_SPEECH', error: 'No speech detected.' };
    }
    const summary = {
      success: true,
      text: session.text,
      model: session.model,
      typed: session.typed.length > 0,
      typedChars: session.typed.length,
      heldChars: session.held.length,
      phrases: session.phrases,
      capped: session.segmenter.capped,
      degraded: session.degraded ? session.degraded.code : null
    };
    return summary;
  }

  /**
   * Ends a session after every queued phrase and the final pass have run.
   * @param {number} sessionId
   * @param {{cancel?: boolean}} [options]
   * @returns {Promise<object>}
   */
  async function end(sessionId, { cancel = false } = {}) {
    const session = sessions.get(sessionId);
    if (!session) return { success: false, code: 'NO_SESSION' };
    session.ending = true;
    clearTimeout(session.idleTimer);
    if (cancel) {
      session.cancelled = true;
      sessions.delete(sessionId);
      if (session.engine === 'local' && session.releaseModel) deps.sttService.unloadAll?.().catch(() => {});
      return { success: true, cancelled: true, text: '' };
    }
    for (const range of session.segmenter.flush()) enqueue(session, range);
    await session.queue;
    if (!session.cancelled && session.unconfirmedFrom !== null) await finalPass(session);
    sessions.delete(sessionId);
    return finish(session);
  }

  /** Drops every session without delivering anything. Used while the app quits. */
  function abortAll() {
    for (const session of sessions.values()) {
      session.cancelled = true;
      clearTimeout(session.idleTimer);
    }
    sessions.clear();
  }

  return {
    begin,
    push,
    end,
    abortAll,
    has: (sessionId) => sessions.has(sessionId),
    get activeCount() { return sessions.size; }
  };
}

module.exports = { createLiveDictation, joinPhrase, GEMINI_MAX_INCREMENTAL, MAX_BLOCK_BYTES };
