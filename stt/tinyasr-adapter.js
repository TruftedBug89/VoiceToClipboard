const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { getModel } = require('./model-registry');

// SttService serializes loading, decoding and removal. One worker owns one WASM heap.
class TinyAsrAdapter {
    constructor(cache) {
        this.cache = cache;
        this.loaded = null;
    }

    async load(modelKey) {
        if (this.loaded?.modelKey === modelKey) return this.loaded;
        await this.unload();
        const model = getModel(modelKey);
        const root = await this.cache.getInstalledPath(modelKey);
        if (!root || model.backend !== 'tinyasr') throw new Error('TinyASR model unavailable.');
        const filename = path.join(__dirname, 'tinyasr-worker.js').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
        const worker = new Worker(filename, { workerData: {
            root, language: model.languages[0], archiveName: model.archiveName, fileHashes: model.fileHashes
        } });
        const state = this.loaded = { modelKey, worker, pending: null };
        const fail = error => {
            if (this.loaded === state) this.loaded = null;
            state.pending?.reject(error);
            state.pending = null;
        };
        worker.on('error', fail);
        worker.on('exit', () => fail(new Error('TinyASR worker stopped.')));
        worker.on('message', result => {
            state.pending?.resolve(result);
            state.pending = null;
        });
        await this.wait(state, 60000);
        return state;
    }

    wait(state, timeout) {
        let timer;
        return new Promise((resolve, reject) => {
            state.pending = { resolve, reject };
            timer = setTimeout(() => {
                reject(new Error('TinyASR timeout.'));
                if (this.loaded === state) this.unload();
            }, timeout);
        }).finally(() => clearTimeout(timer));
    }

    async transcribe(modelKey, pcm, sampleRate) {
        if (sampleRate !== 16000) throw new Error('TinyASR requires a 16000 Hz sample rate.');
        const state = await this.load(modelKey);
        const samples = pcm.slice();
        const result = this.wait(state, 30000 + Math.ceil(samples.length / 16000) * 2000);
        state.worker.postMessage(samples, [samples.buffer]);
        return result;
    }

    async unload() {
        const state = this.loaded;
        this.loaded = null;
        if (state) await state.worker.terminate();
    }
}

module.exports = { TinyAsrAdapter };
