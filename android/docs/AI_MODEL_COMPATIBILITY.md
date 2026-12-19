# AI Model Compatibility & Assessment

Every model below matches the exact desktop `stt/model-registry.js` and `src/main/gemini.js` definitions. No model was silently removed or swapped.

## Offline Models (Local via sherpa-onnx)

All 11 archives are downloaded directly from k2-fsa `sherpa-onnx` GitHub releases (or Hugging Face mirrors where configured) over HTTPS with pinned SHA-256 checksums.

| Key | Tier | Backend | Languages | Archive Size | Est. RAM | Fast (LA-3 Live) | Android Suitability |
| --- | --- | --- | --- | ---: | ---: | --- | --- |
| `moonshine-en` | `moonshine` | `moonshine-v2` | `en` | 28.5 MiB | ~150 MB | Yes (10s limit) | Excellent on all devices (<=4 GB RAM default) |
| `mini-multilingual` | `mini` | `nemo-transducer` | 10 EU (auto) | 101.6 MiB | ~270 MB | Yes | Recommended default on >4 GB RAM phones |
| `x-asr-zh-en` | `x-asr` | `zipformer` | `zh`, `en` | 130.1 MiB | ~250 MB | Yes | Excellent for bilingual EN/ZH |
| `canary-180m` | `canary` | `canary` | `en`, `es`, `de`, `fr` | 146.6 MiB | ~320 MB | No (20s limit) | Good on mid/high phones with language hint |
| `zh-en-light` | `zh-light` | `sense-voice` | `zh`, `en`, `yue`, `ja`, `ko` | 158.1 MiB | ~400 MB | Yes | Recommended for Chinese-first mobile users |
| `tiny-multilingual` | `tiny` | `zipformer` | `en` | 293.4 MiB | ~180 MB | No | Usable, superseded by `moonshine-en` for download size |
| `parakeet-v3` | `parakeet` | `nemo-transducer` | 25 EU (auto) | 464.6 MiB | ~1.0 GB | No | High-RAM devices (6+ GB); strong punctuation |
| `zh-en-big` | `zh-big` | `fire-red-asr-ctc` | `zh`, `en` | 496.4 MiB | ~1.1 GB | No | High-RAM devices only; watch OOM kill |
| `rumble-2-flash` | `rumble` | `qwen3-asr` | Multilingual (auto) | 533.7 MiB | ~1.1 GB | No (20s limit) | Heavy on CPU; verify battery/thermals |
| `big-multilingual` | `big` | `whisper` | 99+ | 537.7 MiB | ~950 MB | No | Heavy; Whisper Turbo INT8 |
| `omni-multilingual` | `light` | `whisper` | 99+ | 609.8 MiB | ~550 MB | No | Heavy download; Whisper Small INT8 |

## Mobile Optimization Notes

1. **RAM pressure**: Android kills background processes aggressively. Default `ecoMode = true` unloads the native model immediately after transcription so the app leaves minimal memory footprint while idle.
2. **Thread scheduling**: Desktop caps small models at 6 lanes and big/whisper models at 8 lanes. On Android, cap CPU threads to `min(4, max(2, bigCoreCount))` during profiling to avoid efficiency-core throttling and thermal spikes.
3. **Runtime choice**: Keep `sherpa-onnx` as the primary runtime behind the `LocalSpeechEngine` interface so LiteRT or Android `SpeechRecognizer` can be evaluated later without rewriting domain or UI code.
4. **Licensing**: Canary and Parakeet are CC BY 4.0 (NVIDIA); Moonshine EN, Whisper Small/Turbo are MIT; Zipformer and X-ASR and Rumble-2-Flash are Apache-2.0; SenseVoice is Apache-2.0 compatible.

## Online Models (Gemini API Failover Ladder)

| Order | Model ID | API Route | Storage Flag | Timeout | Cooldown on 429 |
| --- | --- | --- | --- | ---: | ---: |
| 1 (Default) | `gemini-transcribe-1` | Interactions API (`v1beta`) | `store: false` | 60s | 24h |
| 2 | `gemini-3.5-flash-lite` | `generateContent` (`v1beta`) | Stateless | 60s | 24h |
| 3 | `gemini-3.8-flash` | `generateContent` (`v1beta`) | Stateless | 60s | 24h |
| 4 | `gemini-3.1-flash-lite` | `generateContent` (`v1beta`) | Stateless | 60s | 24h |

The user's preferred model always runs first, followed by the remaining models in ladder order. Auth errors advance to the next key (if multiple); rate limits put only the affected model on a 24-hour cooldown. Empty speech responses stop the chain immediately.
