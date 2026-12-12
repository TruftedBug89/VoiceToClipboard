// Parakeet's memory use grows on long clips. Look for the quietest
// 120 ms in the last five seconds of each 20 s window. Keep both halves
// of the pause and leave at least two seconds for the final phrase.
function* phraseChunks(samples, rate) {
    const frame = Math.max(1, Math.round(rate * 0.12));
    let start = 0;
    while (samples.length - start > 20 * rate) {
        const limit = Math.min(start + 20 * rate, samples.length - 2 * rate);
        let minEnergy = Infinity;
        let split = limit;
        for (let end = limit; end >= start + 15 * rate; end -= frame) {
            let energy = 0;
            for (let i = end - frame; i < end; i++) energy += samples[i] ** 2;
            if (energy < minEnergy) {
                minEnergy = energy;
                split = end - Math.floor(frame / 2);
            }
        }
        yield samples.subarray(start, split);
        start = split;
    }
    yield samples.subarray(start);
}

function boostQuietSpeech(samples) {
    let peak = 0;
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    if (peak < 0.001 || peak >= 0.2) return samples;
    const gain = Math.min(8, 0.2 / peak);
    return samples.map(sample => sample * gain);
}

module.exports = { phraseChunks, boostQuietSpeech };
