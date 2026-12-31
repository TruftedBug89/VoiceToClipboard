// The file decoder accepts one language per session. Keep it independent of the UI language.
const revision = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84';
const base = 'https://raw.githubusercontent.com/dkaraush/tinyasr/' + revision;
const runtime = 'web/tinyasr.wasm';
const vad = 'models/silero_vad.onnx.gz';

function pack(code, language, file, size, sha256) {
    const key = 'tinyasr-' + code;
    const archiveName = 'models/' + file + '.tzf.gz';
    const fileHashes = Object.freeze({
        [runtime]: 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7',
        [vad]: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
        [archiveName]: sha256
    });
    return {
        key, tier: key, backend: 'tinyasr', language: 'auto', languages: [code],
        name: 'Telegram TinyASR · ' + language,
        description: 'Offline ' + language + ' dictation with punctuation. Live captions are drafts.',
        archiveType: 'files', archiveName, sha256, fileHashes,
        expectedFiles: Object.keys(fileHashes), mirrorBase: base, downloadUrl: base + '/' + archiveName,
        fileSizes: { [runtime]: 885977, [vad]: 1936861, [archiveName]: size },
        downloadBytes: size + 885977 + 1936861, ramEstimate: '~250 MB RAM',
        sourceUrl: 'https://huggingface.co/TelegramMessenger/TinyASR',
        license: 'TinyASR · Apache-2.0, Silero VAD · MIT'
    };
}

module.exports = {
    'tinyasr-en': pack('en', 'English', 'en-ru-uk', 33400935,
        '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53'),
    'tinyasr-es': pack('es', 'Spanish', 'en-es-it-pt', 32201841,
        '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20'),
    'tinyasr-zh': pack('zh', 'Mandarin', 'zh', 37248441,
        '5c381dab6ed388ac485c957835e3fe0d67edaebf00c98163b0666dabab478eea')
};
