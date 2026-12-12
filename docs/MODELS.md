# Choosing an offline model

Updated December 12, 2026 for VoiceToClipboard 5.1.0 on Windows x64.

**For a laptop with English and Spanish**, try FastConformer first. It has the smallest archive in the catalog. Try Parakeet v3 if punctuation or Spanish recognition matters more than memory. Keep the same short recording and use **Re-transcribe** after switching models to compare them.

**For Mandarin and English**, start with SenseVoice. It chooses the language from the audio, independently of the interface. FireRedASR2 is a larger option. English-only Zipformer cannot transcribe Spanish. Whisper uses a concrete language hint from the interface.

## Windows CPU smoke test

These are observations from one Windows x64 run with the app's sherpa-onnx-node 1.13.4 adapter and CPU provider. Each process loaded one INT8 model. The archives matched the SHA-256 digests in the [registry](../stt/model-registry.js). The test used public WAV files from the archives, with the UI hint set to English.

| Model | Initial load | Warm English | Warm Spanish | Warm Mandarin |
| --- | ---: | ---: | ---: | ---: |
| FastConformer | 2.75 s | 0.30 s | 0.34 s | Outside its language set |
| Parakeet v3 | 6.03 s | 0.60 s | 0.80 s | Outside its language set |
| SenseVoice | 1.70 s | 0.38 s | Outside its language set | 0.25 s |

For the first two models, the timed inputs were the Parakeet archive's 3.85 s English and 5.33 s Spanish clips. Both models also decoded FastConformer's 0.99 s English and 2.45 s Spanish samples. SenseVoice used its own 7.15 s English and 5.59 s Mandarin clips. Timings exclude microphone capture, clipboard delivery and model download. Hardware, background load and recording length affect results.

All ten decodes returned text. Parakeet punctuated the longer Spanish sample and preserved its meaning better in this run. Both models got part of the shorter Spanish proverb wrong. SenseVoice made errors on its English clip. This small sample does not establish a general accuracy ranking or performance on your microphone.

The app begins loading the selected model while recording. Parakeet looks for quiet boundaries around 15–20 seconds to limit memory use on longer clips. The [upstream package notes](https://github.com/k2-fsa/sherpa-onnx/blob/master/scripts/nemo/parakeet-tdt-0.6b-v3/README.md) describe the long-audio and quiet-input issues. The [NVIDIA weights](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The app downloads the sherpa-onnx project's unmodified INT8 export from the [ASR model releases](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models). The archive was uploaded November 7, 2026. The underlying model is older.

## Recent alternatives reviewed

The search covered October 12 through December 12, 2026. The following candidates were evaluated from published documentation. They have not been tested in this app.

| Candidate | Why it is interesting | Integration constraint |
| --- | --- | --- |
| [TranscribePsy2 250M](https://huggingface.co/qvac/TranscribePsy2-250M-EU-sub-ggufs), Dec 10 | Compact English and Spanish model with eight European languages. Q5 is about 211 MiB. | Published GGUF weights require a different inference path. |
| [Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), Dec 7 | A 450M model covering English, Spanish and Mandarin. | [Upstream integration](https://github.com/k2-fsa/sherpa-onnx/issues/4418) needs verification with the Node binding and automatic language selection. |
| [Fluid Speech Pro](https://huggingface.co/FluidVoice-Labs/fluid-speech-pro-onnx), Nov 13 | Punctuated European dictation using the Parakeet architecture. | About 801 MB of INT8 files with an external data file and a different vocabulary layout. |
| [VoxNexus Mandarin 28M](https://huggingface.co/voxnexusai/VoxNexus-ASR-zh-28M-v1), Dec 10 | Mandarin-first recognition with English switching and a roughly 32 MiB full-context INT8 export. | Gated access and [license conditions](https://huggingface.co/voxnexusai/VoxNexus-ASR-zh-28M-v1/blob/main/LICENSE) complicate unattended installation. |
| [Scicom Tiny Malaysian Transducer](https://huggingface.co/Scicom-intl/Tiny-Malaysian-STT-Transducer), November and December checkpoints | A small model with a sherpa offline transducer path. | The target dialects and language mix warrant a separate Mandarin benchmark. |

One earlier candidate worth comparing with SenseVoice is [X-ASR zh-en](https://k2-fsa.github.io/sherpa/onnx/x-asr/javascript-api.html). It has a documented Node.js path for bilingual CPU recognition.

For a useful comparison, use the same microphone, speaker, volume, background noise and recordings. Include names, numbers, technical vocabulary, accent variation and language switches. Compare word error for English and Spanish, character error for Mandarin, and the time from stopping to receiving text. Measure cold and warm runs separately.
