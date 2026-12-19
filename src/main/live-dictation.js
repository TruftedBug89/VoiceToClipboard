// src/main/live-dictation.js
// Live dictation sessions: fast offline models run rolling LocalAgreement-3 previews and type
// stabilized words mid-speech while the full phrase buffer remains the source of truth.
// Audio that an incremental pass could not confirm stays addressable and is transcribed once more
// when the session ends, so nothing the speaker said is dropped.
//
// This module has no Electron or Win32 dependencies: every side effect is injected, which keeps
// the session logic unit-testable in plain Node.

const { createLiveSegmenter } = require('../../stt/live-segmenter');
const { createPhraseAgreement, formatJoinPiece } = require('../../stt/live-agreement');
const { getModel } = require('../../stt/model-registry');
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
const SAMPLE_RATE = 16000;
// Benchmarked on 12 saved recordings (391s): pauseMs=1500 cuts premature periods in half and
// improves accuracy over 650ms, while rolling 450ms + LA-3 + holdTail=2 shows UI words in ~750ms
// and streams stabilized words mid-speech with better WER than old phrase-only 650ms.
const TUNING = {
  local: {
    pauseMs: 1500, minSpeechMs: 160, giveUpMs: 4000, maxSegmentMs: 12000,
    rollIntervalMs: 450, minRollMs: 450, agreeN: 3, holdTail: 2
  },
  gemini: {
    pauseMs: 1500, minSpeechMs: 900, giveUpMs: 6000, maxSegmentMs: 20000,
    rollIntervalMs: 0, minRollMs: 0, agreeN: 3, holdTail: 2
  }
};

function defaultIsFastModel(modelKey) {
  try {
    return getModel(modelKey).fast === true;
  } catch {
    return false;
  }
}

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
 * @param {(modelKey: string) => boolean} [deps.isFastModel] Enables rolling LocalAgreement when true.
 * @param {Function} [deps.appendHistory]
 * @param {Function} [deps.saveRecording]
 * @param {() => void} [deps.pressEnter]
 * @param {number} [deps.maxGeminiChunks]
 * @param {number} [deps.idleTimeoutMs]
 */
function createLiveDictation(deps) {
  const maxGeminiChunks = deps.maxGeminiChunks ?? GEMINI_MAX_INCREMENTAL;
  const idleTimeoutMs = deps.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  const checkFastModel = deps.isFastModel ?? defaultIsFastModel;
  const sessions = new Map();
  let nextId = 0;

  function canTypeInto(session) {
    return !!session.target && !session.target.password && deps.isTargetFocused(session.target);
  }

  function notify(session, kind, extra = {}) {
    try {
      deps.onUpdate({
        sessionId: session.id,
        kind,
        chars: session.text.length,
        heldChars: session.held.length,
        focused: canTypeInto(session),
        ...extra
      });
    } catch (e) { /* the widget may be gone */ }
  }

  function armIdle(session) {
    clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => {
      session.idleTimer = null;
      if (!session.ending) {
        Promise.resolve(deps.onIdle?.(session.id)).catch(() => {});
      }
    }, idleTimeoutMs);
  }

  function hold(session, from) {
    if (session.unconfirmedFrom === null) session.unconfirmedFrom = from;
  }

  function degrade(session, code, stage) {
    hold(session, session.activeRangeStart);
    session.degraded = { code: code || 'TRANSCRIPTION_ERROR', stage };
    notify(session, 'degraded', { code: session.degraded.code, draft: '' });
  }

  async function transcribeChunk(session, samples, { skipVerify = false } = {}) {
    if (session.engine === 'gemini') {
      const wav = pcmToWav(samples, SAMPLE_RATE);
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
      sampleRate: SAMPLE_RATE,
      // Keep the model warm between phrases; eco mode unloads it when the session ends.
      ecoMode: false,
      uiLanguage: session.uiLanguage,
      deliver: false,
      skipVerify
    });
  }

  // Appends confirmed text (either a rolling stable delta or a final phrase tail) and types it
  // immediately when the captured field still has focus.
  function acceptPiece(session, text, { isSentenceEnd = false, isFinalPhrase = false } = {}) {
    if (isFinalPhrase) session.phrases++;
    const soFar = session.typed + session.held;
    const { piece, strippedDot } = formatJoinPiece(soFar, text, {
      isSentenceEnd,
      holdTrailingPeriod: session.holdTrailingPeriod,
      continuation: true
    });
    session.pendingHeldDot = !isSentenceEnd && strippedDot;
    if (!piece) {
      if (isFinalPhrase) notify(session, session.held ? 'held' : (session.text ? 'typed' : 'preview'), { text: session.text, draft: '' });
      return false;
    }
    session.text += piece;
    const pending = session.held + piece;
    const draft = isFinalPhrase ? '' : session.draft;
    if (canTypeInto(session) && deps.typeInto(session.target, pending)) {
      session.typed += pending;
      session.held = '';
      notify(session, 'typed', { text: session.text, draft });
    } else {
      session.held = pending;
      notify(session, 'held', { text: session.text, draft });
    }
    return true;
  }

  // Restores a single closing period when the speaker ends right after a held mid-session pause.
  function flushHeldPeriod(session) {
    if (!session.pendingHeldDot) return;
    session.pendingHeldDot = false;
    const soFar = session.typed + session.held;
    if (!soFar || /[.!?]["'’)]?\s*$/.test(soFar)) return;
    session.text += '.';
    const pending = session.held + '.';
    if (canTypeInto(session) && deps.typeInto(session.target, pending)) {
      session.typed += pending;
      session.held = '';
    } else {
      session.held = pending;
    }
  }

  function applyResult(session, result, { isSentenceEnd = false, isFinalPhrase = true } = {}) {
    if (!result || !result.success) return false;
    if (result.model) session.model = result.model;
    const rawText = result.text || '';
    if (!rawText) return false;
    const { tail } = session.agreement.finalize(rawText);
    session.draft = '';
    if (!tail) {
      if (isFinalPhrase) {
        session.phrases++;
        notify(session, session.held ? 'held' : 'typed', { text: session.text, draft: '' });
      }
      return true;
    }
    acceptPiece(session, tail, { isSentenceEnd, isFinalPhrase });
    return true;
  }

  async function processRoll(session, start, end, generation) {
    if (session.cancelled || session.ending || session.unconfirmedFrom !== null) return;
    if (generation !== session.phraseGen || session.finalPending > 0) return;
    const samples = session.segmenter.slice(start, end);
    if (samples.length < MIN_CHUNK_SAMPLES) return;
    const t0 = Date.now();
    session.rollCalls++;
    let result;
    try {
      result = await transcribeChunk(session, samples, { skipVerify: true });
    } catch {
      result = null;
    }
    const elapsedMs = Date.now() - t0;
    // Adaptive throttle: keep rolling decode below ~33% of real time on slower CPUs.
    const nextIntervalMs = Math.max(session.tuning.rollIntervalMs, elapsedMs * 3);
    session.nextRollSample = Math.max(session.nextRollSample, end + Math.round(nextIntervalMs * SAMPLE_RATE / 1000));
    if (session.cancelled || session.ending || generation !== session.phraseGen || session.finalPending > 0) return;
    if (!result || !result.success || !result.text) return;
    if (result.model) session.model = result.model;
    if (session.firstPreviewMs === null) session.firstPreviewMs = Date.now() - session.startedAt;

    const { stableAppend, draft } = session.agreement.update(result.text);
    session.draft = draft;
    if (stableAppend) {
      acceptPiece(session, stableAppend, { isSentenceEnd: false, isFinalPhrase: false });
    } else if (draft !== session.lastDraftSent) {
      session.lastDraftSent = draft;
      notify(session, 'preview', { text: session.text, draft });
    }
  }

  function maybeScheduleRoll(session) {
    if (!session.fastModel || session.engine !== 'local') return;
    if (session.cancelled || session.ending || session.unconfirmedFrom !== null) return;
    if (session.rollInFlight || session.finalPending > 0 || !session.segmenter.hasOpenPhrase) return;
    const start = session.segmenter.openPhraseStart;
    const end = session.segmenter.totalSamples;
    if (start === null || end - start < Math.round(session.tuning.minRollMs * SAMPLE_RATE / 1000)) return;
    if (end < session.nextRollSample) return;

    session.rollInFlight = true;
    session.nextRollSample = end + Math.round(session.tuning.rollIntervalMs * SAMPLE_RATE / 1000);
    const generation = session.phraseGen;
    session.queue = session.queue
      .then(() => processRoll(session, start, end, generation))
      .catch(() => {})
      .finally(() => { session.rollInFlight = false; });
  }

  async function processRange(session, range) {
    try {
      if (session.cancelled || session.unconfirmedFrom !== null) return;
      if (session.engine === 'gemini' && session.incremental >= maxGeminiChunks) {
        hold(session, range.start);
        return;
      }
      session.activeRangeStart = range.start;
      const samples = session.segmenter.slice(range.start, range.end);
      if (samples.length < MIN_CHUNK_SAMPLES) {
        session.agreement.reset();
        session.draft = '';
        return;
      }
      session.incremental++;
      let result;
      try {
        result = await transcribeChunk(session, samples, { skipVerify: false });
      } catch (error) {
        result = { success: false, code: 'TRANSCRIPTION_ERROR', error: sanitizeErrorMessage(error) };
      }
      if (session.cancelled) return;
      const isSentenceEnd = range.reason === 'flush' || range.reason === 'short' || range.reason === 'sweep';
      if (applyResult(session, result, { isSentenceEnd, isFinalPhrase: true })) return;
      session.agreement.reset();
      session.draft = '';
      // No speech is a definitive answer for the phrase; any other failure keeps its audio pending.
      if (!result || !result.success) {
        if (!result || result.code !== 'NO_SPEECH') degrade(session, result?.code, 'incremental');
      }
    } finally {
      session.phraseGen++;
      session.finalPending = Math.max(0, session.finalPending - 1);
      session.nextRollSample = 0;
      session.lastDraftSent = '';
    }
  }

  function enqueue(session, range) {
    session.finalPending++;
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
    const chosenEngine = engine === 'gemini' ? 'gemini' : 'local';
    const chosenModel = modelKey || config.localModelKey;
    const tuning = TUNING[chosenEngine];
    const fastModel = chosenEngine === 'local' && tuning.rollIntervalMs > 0 && checkFastModel(chosenModel) === true;
    const session = {
      id: ++nextId,
      engine: chosenEngine,
      modelKey: chosenModel,
      uiLanguage,
      target: target || null,
      tuning,
      fastModel,
      holdTrailingPeriod: true,
      startedAt: Date.now(),
      keepClipboard: config.alwaysCopyToClipboard !== false || config.outputMode === 'clipboard',
      pressEnter: config.pressEnter === true,
      saveRecording: config.saveRecordings === true,
      releaseModel: config.ecoMode !== false,
      segmenter: createLiveSegmenter({
        threshold: typeof config.silenceThreshold === 'number' ? config.silenceThreshold : 12,
        pauseMs: tuning.pauseMs,
        minSpeechMs: tuning.minSpeechMs,
        giveUpMs: tuning.giveUpMs,
        maxSegmentMs: tuning.maxSegmentMs
      }),
      agreement: createPhraseAgreement({ agreeN: tuning.agreeN, holdTail: tuning.holdTail }),
      queue: Promise.resolve(),
      idleTimer: null,
      ending: false,
      cancelled: false,
      unconfirmedFrom: null,
      degraded: null,
      activeRangeStart: 0,
      incremental: 0,
      rollCalls: 0,
      rollInFlight: false,
      finalPending: 0,
      phraseGen: 0,
      nextRollSample: 0,
      firstPreviewMs: null,
      draft: '',
      lastDraftSent: '',
      pendingHeldDot: false,
      text: '',
      typed: '',
      held: '',
      phrases: 0,
      model: null
    };
    sessions.set(session.id, session);
    if (session.engine === 'local') {
      // Overlap model loading with the first seconds of capture.
      Promise.resolve(deps.sttService.prepareRecording?.(session.modelKey, hint)).catch(() => {});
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
    const closed = session.segmenter.push(block, level);
    for (const range of closed) enqueue(session, range);
    if (!closed.length) maybeScheduleRoll(session);
    return true;
  }

  /**
   * Transcribes everything the incremental passes could not confirm, in one request.
   * @returns {Promise<void>}
   */
  async function finalPass(session) {
    const samples = session.segmenter.slice(session.unconfirmedFrom, session.segmenter.totalSamples);
    session.unconfirmedFrom = null;
    session.agreement.reset();
    if (samples.length < MIN_CHUNK_SAMPLES) return;
    let result;
    try {
      result = await transcribeChunk(session, samples, { skipVerify: false });
    } catch (error) {
      result = { success: false, code: 'TRANSCRIPTION_ERROR', error: sanitizeErrorMessage(error) };
    }
    if (session.cancelled || applyResult(session, result, { isSentenceEnd: true, isFinalPhrase: true })) return;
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
    flushHeldPeriod(session);
    let fallback = false;
    if (session.held) {
      if (canTypeInto(session) && deps.typeInto(session.target, session.held)) {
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
        recordingPath = await deps.saveRecording({ pcm: session.segmenter.audio(), sampleRate: SAMPLE_RATE, mimeType: 'audio/wav' });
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
    if (session.engine === 'local' && session.releaseModel) {
      await Promise.resolve(deps.sttService.unloadAll?.()).catch(() => {});
    }

    if (!session.text) {
      if (session.degraded) return { success: false, code: session.degraded.code };
      return { success: false, code: 'NO_SPEECH', error: 'No speech detected.' };
    }
    return {
      success: true,
      text: session.text,
      model: session.model,
      typed: session.typed.length > 0,
      typedChars: session.typed.length,
      heldChars: session.held.length,
      phrases: session.phrases,
      rollCalls: session.rollCalls,
      firstPreviewMs: session.firstPreviewMs,
      capped: session.segmenter.capped,
      degraded: session.degraded ? session.degraded.code : null
    };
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
    if (session.endPromise) {
      if (cancel) {
        session.cancelled = true;
        clearTimeout(session.idleTimer);
        sessions.delete(sessionId);
        if (session.engine === 'local' && session.releaseModel) deps.sttService.unloadAll?.().catch(() => {});
        return { success: true, cancelled: true, text: '' };
      }
      return session.endPromise;
    }
    session.ending = true;
    clearTimeout(session.idleTimer);
    if (cancel) {
      session.cancelled = true;
      sessions.delete(sessionId);
      if (session.engine === 'local' && session.releaseModel) {
        Promise.resolve(deps.sttService.unloadAll?.()).catch(() => {});
      }
      return { success: true, cancelled: true, text: '' };
    }
    session.endPromise = (async () => {
      for (const range of session.segmenter.flush()) enqueue(session, range);
      await session.queue;
      if (!session.cancelled && session.unconfirmedFrom !== null) await finalPass(session);
      sessions.delete(sessionId);
      return finish(session);
    })();
    return session.endPromise;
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

module.exports = { createLiveDictation, joinPhrase, GEMINI_MAX_INCREMENTAL, MAX_BLOCK_BYTES, TUNING };
