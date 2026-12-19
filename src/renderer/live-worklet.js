// src/renderer/live-worklet.js
// AudioWorkletProcessor for continuous low-latency microphone streaming off the main thread.
// Batches 128-sample render quanta into ~27-40 ms chunks and flushes the partial tail on stop.

class LiveCaptureProcessor extends AudioWorkletProcessor {
    constructor(options) {
        super();
        const targetFrames = options?.processorOptions?.chunkFrames;
        this.chunkFrames = Number.isInteger(targetFrames) && targetFrames >= 256 ? targetFrames : 1280;
        this.buffer = new Float32Array(this.chunkFrames);
        this.filled = 0;
        this.port.onmessage = (event) => {
            if (event.data !== 'flush') return;
            if (this.filled > 0) {
                const tail = this.buffer.slice(0, this.filled);
                this.port.postMessage({ type: 'chunk', samples: tail }, [tail.buffer]);
                this.filled = 0;
            }
            this.port.postMessage({ type: 'flushed' });
        };
    }

    process(inputs) {
        const channel = inputs?.[0]?.[0];
        if (!channel || !channel.length) return true;
        let offset = 0;
        while (offset < channel.length) {
            const take = Math.min(channel.length - offset, this.chunkFrames - this.filled);
            this.buffer.set(channel.subarray(offset, offset + take), this.filled);
            this.filled += take;
            offset += take;
            if (this.filled >= this.chunkFrames) {
                const out = this.buffer;
                this.port.postMessage({ type: 'chunk', samples: out }, [out.buffer]);
                this.buffer = new Float32Array(this.chunkFrames);
                this.filled = 0;
            }
        }
        return true;
    }
}

registerProcessor('live-capture-processor', LiveCaptureProcessor);
