# Android Architecture Blueprint

Independent native Android rebuild of VoiceToClipboard v5.3.0 (desktop baseline commit `c950fe2`). The desktop Electron application in the repository root remains untouched.

## Repository Layout

All Android code, resources, Gradle files, and documentation live inside `android/`. Building Android never requires Node.js or Electron, and building desktop never requires Gradle or the Android SDK.

```text
VoiceToClipboard/
  (existing desktop project unchanged)
  android/
    build.gradle.kts
    settings.gradle.kts
    gradle.properties
    gradle/libs.versions.toml
    docs/
      ANDROID_ARCHITECTURE.md
      FEATURE_PARITY.md
      ANDROID_TECH_STACK.md
      AI_MODEL_COMPATIBILITY.md
      API_DESIGN.md
      OFFLINE_ONLINE_BEHAVIOR.md
      TESTING_STRATEGY.md
      BUILD_AND_INSTALL.md
    core/domain/       Pure Kotlin contracts, config migration, validation, redaction, live-agreement, live-segmenter, phrase-chunks, silence-watchdog
    core/data/         DataStore settings, Android Keystore secret storage, Room history DB, recordings store, JSON/CSV/TXT exporter
    core/network/      OkHttp Gemini REST client (Transcribe 1 Interactions + generateContent), failover ladder, 24h cooldowns, HTTPS model downloader
    core/speech/       AudioRecord 16 kHz capture, streaming downsampler, VAD RMS meter, WAV encoder, sherpa-onnx offline adapter & model cache
    core/clipboard/    ClipboardManager delivery, paste bubble/toast notification, optional Accessibility auto-type service
    app/               Jetpack Compose UI, themes (Crimson/Ocean/Aurora/Terminal), persistent floating widget service with compact quick settings, Quick Settings tile, DI wiring
```

## Module Dependency Graph

```mermaid
flowchart TD
    App["app (Compose UI, Overlay Service, QS Tile)"]
    Domain["core:domain (Pure Kotlin)"]
    Data["core:data (DataStore, Room, Keystore)"]
    Network["core:network (OkHttp Gemini, Downloader)"]
    Speech["core:speech (AudioRecord, VAD, sherpa-onnx)"]
    Clipboard["core:clipboard (Clipboard, Notification, Bubble)"]

    App --> Domain
    App --> Data
    App --> Network
    App --> Speech
    App --> Clipboard
    Data --> Domain
    Network --> Domain
    Speech --> Domain
    Clipboard --> Domain
```

## Design Rules

1. Every source file stays under 500 lines (target 150 to 300 lines).
2. `core:domain` has zero Android framework dependencies so all core algorithms (LocalAgreement-3, live segmenter, phrase chunking, silence watchdog, config migration, cooldown math, error redaction) run in fast JVM unit tests.
3. No grab-bag utility files; every file has a single domain responsibility.
4. Security boundary: API keys are stored encrypted with Android Keystore via `KeystoreSecretStore`, never logged, never returned to UI state, and redacted in `ErrorSanitizer` and diagnostics exports.
5. Local-first: all 11 offline speech models, settings, history, recordings, and clipboard operations work with zero network access. Gemini cloud transcription is strictly opt-in.
6. Explicit user intent: audio recording starts only on explicit tap (main orb, floating widget orb, Quick Settings tile, or notification action). The persistent widget runs a low-importance `specialUse` foreground notification; while capturing, the notification reflects the active recording.

## Desktop to Android Mapping

| Desktop Subsystem | Android Equivalent |
| --- | --- |
| Electron `main.js` + IPC | `VoiceApp` singleton container + Kotlin `StateFlow` / coroutine repositories |
| `src/main/config-store.js` | `core:data` `PreferencesSettingsStore` (Jetpack DataStore, atomic proto/prefs writes) |
| `src/main/gemini-access.js` (safeStorage) | `core:data` `KeystoreSecretStore` (AES-256-GCM key in Android Keystore) |
| `src/main/gemini.js` + `gemini-transcription.js` | `core:network` `GeminiTranscriber` + `GeminiCooldownTracker` |
| `src/main/history-store.js` | `core:data` Room `HistoryDatabase` + `HistoryExporter` (JSON/CSV/TXT) |
| `src/main/recordings-store.js` | `core:data` `RecordingsStore` (app-specific external/internal `recordings/` dir) |
| `stt/model-registry.js` + `model-cache.js` | `core:domain` `ModelRegistry` + `core:network` `ModelDownloadManager` |
| `stt/sherpa-adapter.js` | `core:speech` `SherpaOfflineEngine` (pluggable `LocalSpeechEngine` interface) |
| `src/renderer/live.js` + `live-worklet.js` | `core:speech` `AudioCaptureEngine` (`AudioRecord` on IO dispatcher) |
| `stt/live-segmenter.js` + `live-agreement.js` | `core:domain` `LiveSegmenter` + `PhraseAgreement` (1:1 port) |
| `src/main/delivery.js` + `bubble.html` | `core:clipboard` `OutputDeliveryRouter` + paste bubble / notification |
| `src/main/windows.js` + `tray.js` + `caret-mic.js` | `app` `FloatingOverlayService` (`TYPE_APPLICATION_OVERLAY`, persistent `specialUse` foreground, draggable themed orb, live caption HUD, compact quick settings, saved anchor) + `DictationTileService` + `BootReceiver` + `app/widget/*` views |
| `src/renderer/visualizer.js` | `app` Jetpack Compose `Canvas` visualizer (Crimson, Ocean, Aurora, Terminal) |
