// src/renderer/silence-watchdog.js
// Speech arming and silence auto-stop, shared by the classic recorder and live dictation.
// Pure state machine: no DOM, no timers. The caller feeds one smoothed mic volume per VAD frame.

(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else { root.VTC = root.VTC || {}; root.VTC.silenceWatchdog = api; }
})(typeof window !== 'undefined' ? window : globalThis, function () {
    const NOISE_MARGIN = 8;
    const MIN_THRESHOLD = 6;
    const SPEECH_ARM_FRAMES = 3;
    const MIN_SESSION_MS = 2000;
    const DEAD_MIC_MS = 8000;
    const PAUSE_HINT_MS = 300;

    /**
     * Creates a watchdog for one recording session. Create a new instance per session.
     * @param {object} [callbacks]
     * @param {() => void} [callbacks.onAutoStop] Silence lasted the configured window after speech.
     * @param {(secondsLeft: number) => void} [callbacks.onPause] Silence is counting toward an auto-stop.
     * @param {() => void} [callbacks.onSpeechResumed] Speech came back during a counted pause.
     * @param {(volume: number, threshold: number) => void} [callbacks.onDeadMic] No speech armed after 8 s.
     */
    function createSilenceWatchdog({ onAutoStop = () => {}, onPause = () => {}, onSpeechResumed = () => {}, onDeadMic = () => {} } = {}) {
        let noiseFloor = null;
        let silenceStartTime = null;
        let silenceAccumMs = 0;
        let lastFrameTs = 0;
        let hasSpoken = false;
        let speechFramesCount = 0;
        let deadMicLogged = false;

        /**
         * Feeds one VAD frame.
         * @param {object} frame
         * @param {number} frame.volume Smoothed mic volume.
         * @param {number} frame.threshold User silence threshold (2 to 100).
         * @param {boolean} frame.autoStop Whether auto-stop is enabled at all.
         * @param {number} [frame.autoStopSeconds] Silence window that ends the session.
         * @param {number} frame.elapsedMs Milliseconds since the session started.
         * @param {number} [frame.now] Frame timestamp, defaults to Date.now().
         * @returns {boolean} True when this frame requested an auto-stop.
         */
        function feed({ volume, threshold, autoStop, autoStopSeconds = 3.5, elapsedMs, now = Date.now() }) {
            if (!autoStop) return false;
            if (noiseFloor === null) {
                noiseFloor = Math.max(4, volume);
            } else if (volume < noiseFloor) {
                noiseFloor = noiseFloor * 0.6 + volume * 0.4;
            }
            const effectiveThreshold = Math.max(MIN_THRESHOLD, Math.min(threshold, noiseFloor + NOISE_MARGIN));
            const frameDt = lastFrameTs ? Math.min(200, now - lastFrameTs) : 16;
            lastFrameTs = now;

            if (volume > effectiveThreshold) {
                speechFramesCount++;
                if (speechFramesCount >= SPEECH_ARM_FRAMES) hasSpoken = true;
                silenceAccumMs = 0;
                if (silenceStartTime !== null) {
                    silenceStartTime = null;
                    onSpeechResumed();
                }
                return false;
            }

            speechFramesCount = 0;
            if (!hasSpoken && elapsedMs > DEAD_MIC_MS && !deadMicLogged) {
                deadMicLogged = true;
                onDeadMic(volume, threshold);
            }
            if (!hasSpoken || elapsedMs < MIN_SESSION_MS) return false;
            if (silenceStartTime === null) silenceStartTime = now;
            silenceAccumMs += frameDt;
            const maxMs = autoStopSeconds * 1000;
            if (silenceAccumMs >= maxMs) {
                silenceStartTime = null;
                hasSpoken = false;
                onAutoStop();
                return true;
            }
            if (silenceAccumMs > PAUSE_HINT_MS) {
                onPause(Math.max(0.1, autoStopSeconds - silenceAccumMs / 1000));
            }
            return false;
        }

        return {
            feed,
            get hasSpoken() { return hasSpoken; },
            get noiseFloor() { return noiseFloor; },
            get speechFramesCount() { return speechFramesCount; }
        };
    }

    return { createSilenceWatchdog, MIN_THRESHOLD, NOISE_MARGIN };
});
