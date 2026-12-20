# Feature Parity Matrix (Desktop v5.3.0 to Android)

Baseline source of truth: `VoiceToClipboard` desktop commit `c950fe2` (137/137 desktop unit tests passing).

Status legend:
- `Implemented`: Code written in `android/` matching desktop behavior.
- `Partial (SDK needed)`: Code written; runtime verification requires Android SDK + device/emulator.
- `Adapted (OS limit)`: Closest Android-supported equivalent implemented due to platform restrictions.

| Feature / Setting | Desktop Behavior | Android Equivalent | Offline | Online | Limitations | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Default STT engine (`sttEngine`) | `local` default, `gemini` opt-in | Same (`SttEngine.LOCAL` default) | Local models | Gemini API | None | Implemented |
| 11 offline models (`ModelRegistry`) | Verified SHA256 sherpa-onnx INT8 archives | Exact same 11 model definitions, URLs, sizes, SHA256 pins | Yes (after download) | Download only | `sherpa-onnx` AAR must be attached when SDK is set up | Implemented |
| RAM-based tier recommendation | `zh`->`zh-light`, `es`->`mini`, <=4GB->`moonshine`, else `mini` | `ModelRegistry.recommendedTierForRam(ramGb, uiLang)` | Yes | N/A | Uses `ActivityManager.MemoryInfo` | Implemented |
| Per-tier language hint (`localLanguage`) | Canary: en/es/de/fr; Whisper: en/es/zh; others: auto | Exact same validation in `SttConfigValidator` | Yes | N/A | None | Implemented |
| Searchable Model Picker | Search, language filter (all/en/es/zh/installed), sort order | Compose modal sheet with search, filter chips, same sort | Yes | Download trigger | None | Implemented |
| Model download + atomic install | HTTPS-only, 5 redirects, SHA256 check, temp+swap | `ModelDownloadManager` with OkHttp HTTPS-only + SHA256 + Commons Compress `.tar.bz2` with Zip-Slip guard | Verify cached | Yes | Runtime check requires Android SDK + device/emulator | Implemented |
| Eco mode (`ecoMode`) | Default `true`: unload after transcribe; `false`: idle timeout | Same flag in `AppSettings` and `LocalSpeechEngine` contract | Yes | N/A | None | Implemented |
| Gemini 4-model failover ladder | `gemini-transcribe-1`, `3.5-flash-lite`, `3.8-flash`, `3.1-flash-lite` | Exact ladder in `GeminiTranscriber` | No | Yes | Requires user API key | Implemented |
| Gemini Transcribe 1 (`store: false`) | Interactions API v1beta verbatim | OkHttp REST POST to Interactions v1beta with `store: false` | No | Yes | None | Implemented |
| Gemini cooldowns (24h) | Per-model and SHA256-hashed key cooldowns | `GeminiCooldownTracker` + `AppSettings` persistence | Local state | Yes | None | Implemented |
| Encrypted API key override | Electron `safeStorage` | `KeystoreSecretStore` (Android Keystore AES-GCM) | Local | Used on API call | No system registry env var on Android | Adapted (OS limit) |
| Live dictation (`liveDictation`) | Default `true`, LA-3 + holdTail=2 + 1500ms pause + final recovery | Exact port: `LiveSegmenter`, `PhraseAgreement`, `LiveDictationCoordinator` | Yes (fast models) | Yes (WAV chunks, max 4) | Mid-speech typing into other apps requires Accessibility Service or clipboard | Adapted (OS limit) |
| Classic recording + Retry | MediaRecorder -> 16 kHz PCM, retains last audio | `AudioCaptureEngine` retains last PCM buffer for re-transcribe | Yes | Yes | None | Implemented |
| Silence watchdog & auto-stop | `autoStopEnabled` (false), `autoStopSeconds` (3.5, 1.5..5.0) | Exact port in `SilenceWatchdog` | Yes | Yes | None | Implemented |
| Silence threshold & auto-calibrate | `silenceThreshold` (12, 2..100), `round(p90*1.25+6)` | Exact formula in `VadAnalyzer` | Yes | Yes | None | Implemented |
| Output modes (`outputMode`) | `clipboard`, `autotype`, `bubble`, `toast` | `OutputDeliveryRouter`: clipboard, overlay bubble, notification toast, optional Accessibility paste (`full` flavor only; `standard` flavor copies to clipboard instead) | Yes | Yes | No Win32 `SendInput`; Android uses `ClipboardManager`, overlay, or opt-in Accessibility in `full` | Adapted (OS limit) |
| `alwaysCopyToClipboard` | Default `true` | Same default `true` | Yes | Yes | Android 13+ shows system clipboard toast automatically | Implemented |
| `pressEnter` / `autotypeMethod` | Optional Enter after paste; `unicode` vs `paste` | Settings preserved; Accessibility action attempts paste/enter when enabled | Yes | Yes | Target app may ignore Enter action | Adapted (OS limit) |
| History store + search + export | Opt-in (`false`), limit 10..500 (50), JSON/CSV/TXT (OWASP safe) | Room DB + `HistoryExporter` with CSV formula-injection neutralization | Yes | N/A | Uses SAF `CreateDocument` for export | Implemented |
| Save recordings (`saveRecordings`) | Default `false`, WAV 16-bit mono | `RecordingsStore` + `WavEncoder` | Yes | N/A | Scoped storage app dir | Implemented |
| Themes (`widgetStyle`) | Crimson, Ocean, Aurora, Terminal | Exact palettes + Compose Canvas visualizers | Yes | N/A | None | Implemented |
| Smooth motion (`smoothMotion`) | Default `false` (respects reduced motion) | Same toggle + animation guard | Yes | N/A | None | Implemented |
| Idle fade (`idleFadeEnabled`/`idleOpacity`) | Default `true`, `0.65` (0.1..0.9) | Applied to persistent floating widget alpha; wakes to full opacity while recording or settings are open | Yes | N/A | None | Implemented |
| Always on top (`alwaysOnTop`) | Default `true` | Persistent `TYPE_APPLICATION_OVERLAY` floating widget (`specialUse` foreground service) drawn over other apps | Yes | N/A | Requires user overlay grant | Adapted (OS limit) |
| Draggable floating widget + compact settings + live caption HUD | Desktop draggable widget with live caption pill, top-bar settings, 4 themes | Persistent Android widget (`app/widget/*`): drag anywhere, saved anchor position, themed orb, live caption HUD (level bars, fresh words, italic draft, caret), gear-tap quick settings card (engine, model, output mode, live dictation, eco, auto-stop, sound, always copy, auto-type method, theme, idle fade/opacity, hide widget), restored on boot | Yes | Yes | Android overlay requires `SYSTEM_ALERT_WINDOW`; no cross-app caret attachment (OS limit) | Implemented |
| Global hotkey (`Ctrl+Alt+V`) | `uiohook-napi` system-wide hook | Quick Settings Tile (`DictationTileService`) + persistent floating widget + notification action | Yes | Yes | Android blocks arbitrary global keyboard hooks | Adapted (OS limit) |
| Sound cues (`playFinishSound`) | Start/stop/finish/error synthesized tones | `SoundCuePlayer` (`AudioTrack` PCM sine/triangle synthesis) | Yes | Yes | None | Implemented |
| UI localization (`en`, `es`, `zh`) | 304 keys in `locales/*.json` | `values/`, `values-es/`, `values-zh/` string resources | Yes | Yes | Core screens localized; full 304-key parity tracked | Partial (SDK needed) |
| First-run tour (`firstRunDone`) | Shown once on fresh install | Compose onboarding dialog persisted in DataStore | Yes | N/A | None | Implemented |
| Error sanitizer & diagnostics copy | Redacts keys/tokens/headers, copies last 40 logs | `ErrorSanitizer` + `DiagnosticsReportBuilder` | Yes | N/A | None | Implemented |
