// src/renderer/live-downsampler.js
// Streaming PCM downsampler: turns mic-rate Float32 blocks into 16 kHz blocks for live dictation.
// Pure math, no Web Audio: each input sample is averaged with its neighbours (a mild low-pass
// that limits aliasing) and the result is read at fractional positions with linear interpolation.

(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else { root.VTC = root.VTC || {}; root.VTC.liveDownsampler = api; }
})(typeof window !== 'undefined' ? window : globalThis, function () {
    const TARGET_RATE = 16000;

    /**
     * Creates a downsampler that keeps its read position across blocks, so a long stream can be
     * pushed block by block without seams or drift.
     * @param {number} fromRate Input sample rate in Hz.
     * @param {number} [toRate] Output sample rate in Hz.
     * @returns {{ ratio: number, push: (block: Float32Array) => Float32Array }}
     * @throws {Error} When either rate is not a positive finite number.
     */
    function createDownsampler(fromRate, toRate = TARGET_RATE) {
        if (!(fromRate > 0) || !(toRate > 0) || !Number.isFinite(fromRate) || !Number.isFinite(toRate)) {
            throw new Error('Invalid sample rate.');
        }
        const ratio = fromRate / toRate;
        if (Math.abs(ratio - 1) < 1e-9) {
            return { ratio: 1, push: block => new Float32Array(block) };
        }
        // Only downsampling needs the averaging window.
        const width = ratio > 1 ? Math.max(2, Math.round(ratio)) : 1;
        const carryLength = width - 1;
        // The first block has no history; later blocks carry the last samples of the previous one.
        let carry = new Float32Array(0);
        // Position of the next output inside the next block, counted in input samples.
        let phase = 0;

        function push(block) {
            if (!block || !block.length) return new Float32Array(0);
            const lead = carry.length;
            const x = new Float32Array(lead + block.length);
            x.set(carry, 0);
            x.set(block, lead);
            carry = x.slice(x.length - carryLength);

            // smoothed[i] averages the `width` input samples ending at x[i].
            let smoothed = x;
            if (width > 1) {
                smoothed = new Float32Array(x.length);
                let sum = 0;
                for (let i = 0; i < x.length; i++) {
                    sum += x[i];
                    if (i >= width) sum -= x[i - width];
                    smoothed[i] = sum / Math.min(i + 1, width);
                }
            }

            const values = [];
            let position = phase;
            while (position < x.length - 1) {
                const index = Math.max(0, Math.floor(position));
                const frac = position - Math.floor(position);
                const a = smoothed[index];
                const b = index + 1 < x.length ? smoothed[index + 1] : a;
                values.push(a + (b - a) * frac);
                position += ratio;
            }
            // The next block re-reads the carried tail: it starts this many samples later.
            phase = position - block.length - lead + carry.length;
            return Float32Array.from(values);
        }

        return { ratio, push };
    }

    return { createDownsampler, TARGET_RATE };
});
