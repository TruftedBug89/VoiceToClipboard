const path = require('node:path');
const { numThreadsFor } = require('./threading');

function languageHint(model, language) {
    if (model.backend === 'canary') return model.languages.includes(language) ? language : 'en';
    if (model.backend === 'whisper') return ['es', 'zh', 'ja', 'ko'].includes(language) ? language : 'en';
    return 'auto';
}

// Each path is relative to the verified installation root. Only Whisper and
// Canary use a concrete language. Never pass the literal "auto" to Whisper.
function recognizerConfig(model, root, language) {
    const file = name => path.join(root, name);
    const matching = part => file(model.expectedFiles.find(name => name.includes(part)));
    const hint = languageHint(model, language);
    const modelConfig = {
        provider: 'cpu',
        numThreads: numThreadsFor(model.key, model.backend),
        debug: 0,
        tokens: model.backend === 'qwen3-asr' ? '' : matching('tokens')
    };
    switch (model.backend) {
        case 'nemo-transducer':
        case 'zipformer':
            modelConfig.transducer = {
                encoder: matching('encoder'), decoder: matching('decoder'), joiner: matching('joiner')
            };
            break;
        case 'sense-voice':
            modelConfig.senseVoice = {
                model: file('model.int8.onnx'), language: 'auto', useInverseTextNormalization: 1
            };
            break;
        case 'fire-red-asr-ctc':
            modelConfig.fireRedAsrCtc = { model: file('model.int8.onnx') };
            break;
        case 'whisper':
            modelConfig.whisper = {
                encoder: matching('encoder'), decoder: matching('decoder'),
                language: hint, task: 'transcribe', tailPaddings: 1000
            };
            break;
        case 'moonshine-v2':
            modelConfig.moonshine = {
                encoder: file('encoder_model.ort'), mergedDecoder: file('decoder_model_merged.ort')
            };
            break;
        case 'canary':
            modelConfig.canary = {
                encoder: matching('encoder'), decoder: matching('decoder'),
                srcLang: hint, tgtLang: hint, usePnc: 1
            };
            break;
        case 'qwen3-asr':
            modelConfig.qwen3Asr = {
                convFrontend: file('conv_frontend.onnx'), encoder: matching('encoder'),
                decoder: matching('decoder'), tokenizer: file('tokenizer'), hotwords: ''
            };
            break;
        default:
            throw new Error('Unsupported Sherpa model backend.');
    }
    return { featConfig: { sampleRate: 16000, featureDim: 80 }, modelConfig };
}

module.exports = { recognizerConfig, languageHint };
