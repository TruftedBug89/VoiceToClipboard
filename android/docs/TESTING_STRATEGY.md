# Testing Strategy

## Test Layers

| Layer | Module | Runner | Scope |
| --- | --- | --- | --- |
| Unit (Pure JVM) | `core:domain` | `./gradlew :core:domain:test` | `LiveAgreement`, `LiveSegmenter`, `PhraseChunks`, `SilenceWatchdog`, `ConfigMigration`, `ModelRegistry`, `ErrorSanitizer`, `VadAnalyzer`, `WavEncoder`, `HistoryExporter`, `GeminiCooldowns` |
| Unit (Network) | `core:network` | `./gradlew :core:network:test` | `GeminiTranscriber` failover ladder, `429`/`401`/`404`/timeout/retry, `store: false` request payload, HTTPS-only download rejection |
| Unit (Data) | `core:data` | `./gradlew :core:data:test` | History filtering, CSV formula-injection neutralization, JSON/TXT export |
| Instrumentation / UI | `app` | `./gradlew :app:connectedAndroidTest` | Permissions, Compose settings navigation, model picker search/filter, theme switching, first-run tour |
| Manual Device QA | `app` | Physical Android 8-15 device | Persistent widget drag & saved anchor, compact quick settings, live caption HUD, idle fade, Quick Settings tile, screen rotation, process death, reboot restore, offline airplane mode |

## Required Verification Scenarios

1. First launch shows onboarding tour once; dismissing persists `firstRunDone = true`.
2. Microphone permission granted starts recording on explicit tap with ongoing notification.
3. Microphone permission denied shows rationale and never crashes or loops.
4. Airplane mode with local model installed completes transcription and copies to clipboard.
5. Airplane mode with Gemini selected reports `NETWORK_ERROR`, keeps audio for retry, and allows switching to local.
6. Connection dropped mid-live session preserves `unconfirmedFrom` range and triggers final recovery pass.
7. Switching between Local and Gemini preserves each engine's preferred model and settings.
8. App backgrounded or screen locked during active recording continues via foreground microphone service.
9. App resumed restores exact state and theme without duplicate audio streams or leaks.
10. Device reboot clears transient runtime state; the floating widget is restored when `overlayEnabled` is true and overlay permission is granted; Quick Settings tile and settings persist.
11. Clipboard delivery works in all modes when `alwaysCopyToClipboard = true`.
12. Floating widget drag, saved anchor position, idle fade opacity (10% to 90%), compact quick settings (engine/model/output/theme), and edge clamping work on phones and tablets.
13. Gemini 429 cooldown moves to the next model and persists across app restarts.
14. Missing local model disables false "ready" states and routes to the Model Picker.
15. Long recording (up to 15 min cap) splits cleanly at quiet boundaries without OOM.

## Current Host Toolchain Status

On the current Windows workstation, Java 25 is installed, while the Android SDK (`ANDROID_HOME`, `adb`, `gradle`) is not installed. Therefore:
- Desktop baseline verification (`node scripts/run-tests.js`) passed `137 / 137`.
- Android Gradle compilation and unit test execution require JDK 17 or 21 plus the Android SDK Command-Line Tools (`platform-tools`, `platforms;android-35`, `build-tools;35.0.0`). See `BUILD_AND_INSTALL.md`.
- GitHub Actions builds, lints, and unit-tests both flavors (`standard` and `full`), verifies release signatures with `apksigner` when signing secrets are configured, and publishes signed release APKs on `android-v*` tags.
