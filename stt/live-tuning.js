// stt/live-tuning.js
// Live dictation constants and phrase joining, kept separate so the session manager stays small.

// A session whose audio stopped arriving without an end request is finalized on its own.
const IDLE_TIMEOUT_MS = 5000;
// Two seconds of 16 kHz Float32 audio, the largest block accepted from the renderer.
const MAX_BLOCK_BYTES = 16000 * 4 * 2;
// Shorter audio than this is treated as a click and not sent to a recognizer.
const MIN_CHUNK_SAMPLES = Math.round(16000 * 0.15);
// Cloud phrases cost quota. After this many incremental requests the rest waits for one final pass.
const GEMINI_MAX_INCREMENTAL = 4;
const SAMPLE_RATE = 16000;
// Keep the local model warm for 5 minutes after live dictation: mini-multilingual (~270 MB RAM)
// drops from ~3.8s cold to ~1.2s warm first-preview latency. Idle timer still frees RAM later.
const LIVE_IDLE_UNLOAD_MS = 300000;
// Benchmarked on 12 saved recordings (391s): pauseMs=1500 cuts premature periods in half and
// improves accuracy over 650ms. LA-3 + holdTail=2 was the fastest accurate policy in the
// benchmark; rolling at 180ms commits words sooner without loosening the stability gate.
const TUNING = {
  local: {
    pauseMs: 1500, minSpeechMs: 160, giveUpMs: 4000, maxSegmentMs: 12000,
    rollIntervalMs: 320, minRollMs: 260, agreeN: 3, holdTail: 2, rollThrottle: 2.0
  },
  gemini: {
    pauseMs: 1500, minSpeechMs: 900, giveUpMs: 6000, maxSegmentMs: 20000,
    rollIntervalMs: 0, minRollMs: 0, agreeN: 3, holdTail: 2, rollThrottle: 2.5
  }
};

// Adaptive caption-only rolling previews for larger offline models. Fast models
// use LocalAgreement-3 ('commit'); larger models only update the floating pill
// ('draft') and throttle aggressively on CPU so typing never flickers or stalls.
const HEAVY_DRAFT_KEYS = new Set(['big-multilingual', 'rumble-2-flash']);
const DRAFT_TUNING = {
  standard: { mode: 'draft', rollIntervalMs: 900, minRollMs: 700, rollThrottle: 2.5 },
  heavy: { mode: 'draft', rollIntervalMs: 1400, minRollMs: 1000, rollThrottle: 3.0 }
};

function getRollPolicy(model) {
  if (!model) return null;
  if (model.fast === true) {
    return {
      mode: 'commit',
      rollIntervalMs: TUNING.local.rollIntervalMs,
      minRollMs: TUNING.local.minRollMs,
      rollThrottle: TUNING.local.rollThrottle
    };
  }
  return HEAVY_DRAFT_KEYS.has(model.key) ? { ...DRAFT_TUNING.heavy } : { ...DRAFT_TUNING.standard };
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

module.exports = {
  IDLE_TIMEOUT_MS,
  MAX_BLOCK_BYTES,
  MIN_CHUNK_SAMPLES,
  GEMINI_MAX_INCREMENTAL,
  SAMPLE_RATE,
  LIVE_IDLE_UNLOAD_MS,
  TUNING,
  DRAFT_TUNING,
  getRollPolicy,
  joinPhrase
};
