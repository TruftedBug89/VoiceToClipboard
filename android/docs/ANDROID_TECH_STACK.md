# Android Technology Stack

## Selected Stack

| Layer | Technology | Version (Catalog) | Rationale |
| --- | --- | --- | --- |
| Language | Kotlin | `2.1.20` | First-class Android language, null safety, coroutines, zero JNI boilerplate for pure logic |
| UI Framework | Jetpack Compose + Material 3 | BOM `2025.02.00` | Declarative UI, smooth Canvas visualizers for Crimson/Ocean/Aurora/Terminal, minimal XML |
| Async / Streams | Kotlin Coroutines & Flow | `1.10.1` | Structured concurrency for audio capture, live dictation, downloads, and state updates |
| Persistence (Prefs) | Jetpack DataStore (Preferences) | `1.1.3` | Atomic async writes replacing desktop's debounced `config.json` |
| Persistence (History) | Room | `2.6.1` | Type-safe SQLite storage, fast search queries, safe migrations for history |
| Secret Storage | Android Keystore (AES-256-GCM) | Platform API | Hardware-backed encryption for Gemini API key override |
| Networking | OkHttp | `4.12.0` | Low-overhead HTTP/2 client for Gemini REST API and resumable HTTPS model downloads |
| Serialization | kotlinx.serialization JSON | `1.8.0` | Fast, reflection-free JSON parsing for Gemini API payloads and exports |
| Offline Speech | `sherpa-onnx` Android (AAR pluggable) | Adapter ready | Exact model parity with desktop's 11 verified INT8 archives |
| Background Work | Foreground Service (`specialUse` for the persistent widget) + Quick Settings Tile + Boot receiver | Platform API | Complies with Android 14+ foreground service type restrictions |
| Testing | JUnit 4 + Kotlin Test + Coroutines Test | `4.13.2` / `1.10.1` | Fast deterministic JVM unit tests for `core:domain` and `core:network` |
| Build System | Gradle Kotlin DSL + Version Catalog | AGP `8.8.2` | Independent build, reproducible versions, single-command test/build |

## Alternatives Evaluated and Rejected

- **Hilt / Dagger**: Rejected for initial scaffold in favor of a lean, explicit constructor-injected `AppContainer` (`app`). Keeps build time fast, removes annotation processor overhead, and stays easy to inspect and test. Can be introduced later if the graph grows past ~20 bindings.
- **Retrofit**: Rejected in favor of direct OkHttp + `kotlinx.serialization` because the app calls only two Gemini endpoints (`interactions.create` and `generateContent`) and one HTTPS file download path.
- **C++ / Rust / NDK**: Not introduced. Audio resampling, RMS VAD, LocalAgreement-3, and WAV encoding take sub-millisecond time in Kotlin. Heavy neural inference stays inside `sherpa-onnx`'s prebuilt native runtime.
- **WorkManager for recording**: Rejected because recording is interactive, latency-sensitive, and requires a `microphone` foreground service, not deferred batch scheduling.
- **Legacy `EncryptedSharedPreferences`**: Avoided because `security-crypto` alpha versions have known deprecation paths; direct Android Keystore AES-256-GCM cipher wrapper in `KeystoreSecretStore` is 80 lines, auditable, and zero-dependency.

## Minimum / Target SDK

- `minSdk = 26` (Android 8.0 Oreo): covers notification channels, adaptive icons, and modern `AudioRecord` behavior.
- `targetSdk = 35` / `compileSdk = 35` (Android 15): enforces modern microphone foreground service types, `POST_NOTIFICATIONS` runtime permission, and scoped storage.
