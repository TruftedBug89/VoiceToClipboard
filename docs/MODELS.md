# Choosing an offline model

Updated for VoiceToClipboard 5.7.0 on Windows x64.

## Choosing a model

Open **Settings → Transcription → Change** to filter by language or installed status. Models are sorted by download size. Extracted size and working memory differ. Model files download only when requested.

### Telegram TinyASR

Select one language per download. English takes about 35 MiB, Spanish 33 MiB and Mandarin 38 MiB. Each includes the offline speech detector and WebAssembly runtime. The interface language does not change the selected speech language. No Telegram account is required. See the [model card](https://huggingface.co/TelegramMessenger/TinyASR) and [pinned runtime](https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84).

Short synthetic speech tests on Windows covered all three languages. Real microphones, accents and background noise can produce different results. Live uses tentative captions and finalizes each phrase on a pause or stop. FastConformer remains the suggested option for switching between English and Spanish.

### Other models

| Model | Evidence and decision |
| --- | --- |
| Moonshine Tiny EN | The [sherpa export](https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.4/nodejs-addon-examples/test_asr_non_streaming_moonshine_v2.js) downloads in 28.5 MiB. It replaces the 293.4 MiB Zipformer recommendation for English on machines with up to 4 GB of RAM. Zipformer remains available. |
| X-ASR offline | The [publisher comparison](https://github.com/Gilgamesh-J/X-ASR) reports 2.56% vs 3.16% WER for SenseVoice on LibriSpeech clean, but 5.83% vs 5.73% CER on WenetSpeech net. Try X-ASR for bilingual punctuation. SenseVoice remains the Chinese recommendation. |
| Canary 180M Flash | [NVIDIA](https://huggingface.co/nvidia/canary-180m-flash/blob/main/README.md) reports 3.31% Spanish and 6.99% English WER on Common Voice 16.1. Choose English, Spanish, French or German. Both source and target are set to that language. FastConformer remains the smaller automatic option. |
| Rumble-2-Flash | [Reson8](https://huggingface.co/Reson8/Rumble-2-Flash) reports 2.82% Spanish WER and 5.82% Chinese CER on FLEURS. Try it for automatic multilingual dictation. The 533.7 MiB archive is close to Whisper Turbo at 537.7 MiB. CPU latency and memory use need independent testing. |

WER measures word error rate and CER measures character error rate. Lower is better on the same test and scoring procedure. These published results describe model families and may differ for the quantized Windows exports. No new speech benchmarks were run for 5.3.

[Canary](https://huggingface.co/nvidia/canary-180m-flash) and [Parakeet](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) are by NVIDIA, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The app downloads INT8 conversions by the sherpa-onnx project without further changes. [Moonshine English](https://github.com/moonshine-ai/moonshine/blob/main/LICENSE) uses MIT. The non-commercial legacy Spanish Base model is excluded.

Gemini is opt-in. The [Transcribe 1 API](https://aistudio.google.com/docs/transcribe) uses verbatim mode with interaction storage disabled. This flag controls [interaction storage](https://aistudio.google.com/docs/interactions-overview#data-storage-retention). Google service terms and data processing rules still apply. The other three Google choices use the existing Flash prompt. Empty speech results stop the chain.


**For a laptop with English and Spanish**, try FastConformer first. Try Parakeet v3 if punctuation or Spanish recognition matters more than memory. Keep the same short recording and use **Re-transcribe** after switching models to compare them.

**For Mandarin and English**, start with SenseVoice. It chooses the language from the audio, independently of the interface. FireRedASR2 is a larger option. English-only Zipformer cannot transcribe Spanish. Whisper uses a concrete language hint from the interface.

## Historical Windows CPU smoke test (5.1.0)

These are observations from one Windows x64 run with the app's sherpa-onnx-node 1.13.4 adapter and CPU provider. Each process loaded one INT8 model. The archives matched the SHA-256 digests in the [registry](../stt/model-registry.js). The test used public WAV files from the archives, with the UI hint set to English.

| Model | Initial load | Warm English | Warm Spanish | Warm Mandarin |
| --- | ---: | ---: | ---: | ---: |
| FastConformer | 2.75 s | 0.30 s | 0.34 s | Outside its language set |
| Parakeet v3 | 6.03 s | 0.60 s | 0.80 s | Outside its language set |
| SenseVoice | 1.70 s | 0.38 s | Outside its language set | 0.25 s |

For the first two models, the timed inputs were the Parakeet archive's 3.85 s English and 5.33 s Spanish clips. Both models also decoded FastConformer's 0.99 s English and 2.45 s Spanish samples. SenseVoice used its own 7.15 s English and 5.59 s Mandarin clips. Timings exclude microphone capture, clipboard delivery and model download. Hardware, background load and recording length affect results.

All ten decodes returned text. Parakeet punctuated the longer Spanish sample and preserved its meaning better in this run. Both models got part of the shorter Spanish proverb wrong. SenseVoice made errors on its English clip. This small sample does not establish a general accuracy ranking or performance on your microphone.

The app begins loading the selected model while recording. Parakeet looks for quiet boundaries around 15–20 seconds to limit memory use on longer clips. The [upstream package notes](https://github.com/k2-fsa/sherpa-onnx/blob/master/scripts/nemo/parakeet-tdt-0.6b-v3/README.md) describe the long-audio and quiet-input issues. The [NVIDIA weights](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The app downloads the sherpa-onnx project's unmodified INT8 export from the [ASR model releases](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models). The archive was uploaded November 7, 2026. The underlying model is older.

## Other alternatives reviewed

The search covered October 12 through December 12, 2026. The following candidates were evaluated from published documentation. They have not been tested in this app.

| Candidate | Why it is interesting | Integration constraint |
| --- | --- | --- |
| [TranscribePsy2 250M](https://huggingface.co/qvac/TranscribePsy2-250M-EU-sub-ggufs), Dec 10 | Compact English and Spanish model with eight European languages. Q5 is about 211 MiB. | Published GGUF weights require a different inference path. |
| [Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), Dec 7 | A 450M model covering English, Spanish and Mandarin. | [Upstream integration](https://github.com/k2-fsa/sherpa-onnx/issues/4418) needs verification with the Node binding and automatic language selection. |
| [Fluid Speech Pro](https://huggingface.co/FluidVoice-Labs/fluid-speech-pro-onnx), Nov 13 | Punctuated European dictation using the Parakeet architecture. | About 801 MB of INT8 files with an external data file and a different vocabulary layout. |
| [VoxNexus Mandarin 28M](https://huggingface.co/voxnexusai/VoxNexus-ASR-zh-28M-v1), Dec 10 | Mandarin-first recognition with English switching and a roughly 32 MiB full-context INT8 export. | Gated access and [license conditions](https://huggingface.co/voxnexusai/VoxNexus-ASR-zh-28M-v1/blob/main/LICENSE) complicate unattended installation. |
| [Scicom Tiny Malaysian Transducer](https://huggingface.co/Scicom-intl/Tiny-Malaysian-STT-Transducer), November and December checkpoints | A small model with a sherpa offline transducer path. | The target dialects and language mix warrant a separate Mandarin benchmark. |

For a useful comparison, use the same microphone, speaker, volume, background noise and recordings. Include names, numbers, technical vocabulary, accent variation and language switches. Compare word error for English and Spanish, character error for Mandarin, and the time from stopping to receiving text. Measure cold and warm runs separately.
