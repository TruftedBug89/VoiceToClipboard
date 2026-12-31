// Standalone worker, also shipped outside app.asar. Only pinned bytes enter WebAssembly.
const { parentPort, workerData } = require('node:worker_threads');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');

function readVerified(name) {
    const bytes = readFileSync(join(workerData.root, name));
    if (createHash('sha256').update(bytes).digest('hex') !== workerData.fileHashes[name]) {
        throw new Error('TinyASR model integrity check failed. Download the model again.');
    }
    return name.endsWith('.gz') ? gunzipSync(bytes, { maxOutputLength: 128 << 20 }) : bytes;
}

function createDecoder() {
    const module = new WebAssembly.Module(readVerified('web/tinyasr.wasm'));
    const api = new WebAssembly.Instance(module, { env: { now: () => performance.now() } }).exports;
    const memory = () => Buffer.from(api.memory.buffer);
    const error = api.tinyasr_alloc(512);

    function withBytes(bytes, use) {
        const pointer = api.tinyasr_alloc(bytes.byteLength);
        try {
            memory().set(bytes, pointer);
            return use(pointer, bytes.byteLength);
        } finally {
            api.tinyasr_dealloc(pointer, bytes.byteLength);
        }
    }

    const model = withBytes(readVerified(workerData.archiveName), (data, size) =>
        withBytes(readVerified('models/silero_vad.onnx.gz'), (vad, length) =>
            api.tinyasr_load(data, size, vad, length, error, 512)));
    if (!model) throw new Error('TinyASR model initialization failed.');
    const language = Buffer.from(workerData.language + '\0');

    function drain(file, parts) {
        for (let p; (p = api.tinyasr_file_next(file));) {
            const bytes = memory();
            const words = JSON.parse(bytes.toString('utf8', p, bytes.indexOf(0, p)));
            for (const word of words) {
                if (parts.length && !word.join && !/^\n/.test(word.text)) parts.push(' ');
                parts.push(word.text);
            }
        }
    }

    return function decode(pcm) {
        const file = withBytes(language, p => api.tinyasr_file_new(model, p, 1, error, 512));
        if (!file) throw new Error('TinyASR language initialization failed.');
        const parts = [];
        try {
            for (let offset = 0; offset < pcm.length; offset += 80000) {
                const chunk = pcm.subarray(offset, offset + 80000);
                const bytes = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
                withBytes(bytes, p => api.tinyasr_file_push(file, p, chunk.length));
                drain(file, parts);
            }
            api.tinyasr_file_finish(file);
            drain(file, parts);
            return parts.join('').trim();
        } finally {
            api.tinyasr_file_free(file);
        }
    };
}

const decode = createDecoder();
parentPort.on('message', pcm => parentPort.postMessage(decode(pcm)));
parentPort.postMessage('ready');
