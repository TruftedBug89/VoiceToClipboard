# Build and Install Guide

## Prerequisites

1. **JDK 17 or JDK 21** (Android Gradle Plugin 8.8.x is not yet compatible with Java 25).
2. **Android SDK 35** (`platforms;android-35`, `build-tools;35.0.0`, `platform-tools`).
3. **Environment variables**:
   - `JAVA_HOME` pointing to JDK 17 or 21.
   - `ANDROID_HOME` (or `ANDROID_SDK_ROOT`) pointing to the Android SDK directory.
   - Or add `sdk.dir=<path>` to `android/local.properties` (git-ignored).
4. **Optional (for on-device offline inference)**:
   - Download the official `sherpa-onnx` Android AAR matching desktop version `2.0.4` from `k2-fsa/sherpa-onnx` releases and place it in `android/core/speech/libs/`, then enable the `files("libs/sherpa-onnx.aar")` dependency in `core/speech/build.gradle.kts`.
   - Without the AAR, `SherpaOfflineEngine` compiles and degrades cleanly to reporting `RUNTIME_UNAVAILABLE` while all Gemini, audio, UI, overlay, clipboard, and live-pipeline logic stays fully functional.

## Generate Gradle Wrapper (First Time)

From `VoiceToClipboard/android/`:

```bash
gradle wrapper --gradle-version 8.11.1
```

Or open `VoiceToClipboard/android/` directly in Android Studio (Ladybug / Meerkat or newer), which syncs Gradle and the Android SDK automatically.

## Common Commands (Independent of Desktop App)

```bash
# Run all pure JVM unit tests (fast)
./gradlew :core:domain:test :core:network:test :core:speech:test

# Build debug APKs for both flavors (standard and full)
./gradlew :app:assembleStandardDebug :app:assembleFullDebug

# Install on connected device or emulator
./gradlew :app:installStandardDebug

# Build release APKs (signed when release signing env vars are set)
./gradlew :app:assembleStandardRelease :app:assembleFullRelease

# Run Android lint
./gradlew :app:lintStandardDebug :app:lintFullDebug
```

## Build Flavors

| Flavor | Accessibility service | Use case |
| --- | --- | --- |
| `standard` | Not included | Recommended APK for normal use. Copies results to the clipboard. Play Protect is much less likely to flag it. |
| `full` | Included (opt-in) | Adds direct auto-type/paste into the focused field of other Android apps after enabling the service in Android Settings. |

Both flavors share the same application ID (`com.voicetoclipboard.app`), so install only one of them on a device.

## Release Signing (GitHub Actions)

CI reads four repository secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. When all four are present, both release APKs are signed with the same persistent key, verified with `apksigner`, and published on `android-v*` tags. Without those secrets, non-tag builds upload unsigned release APKs and tag builds fail fast. Keep a private backup of the keystore outside the repository: without it, future updates cannot be installed over the existing app without uninstalling first.

On Windows PowerShell, use `.\gradlew.bat` instead of `./gradlew`.

## Required Permissions Explained

| Permission | Reason | Optional / Required |
| --- | --- | --- |
| `RECORD_AUDIO` | Capture microphone audio on explicit user tap | Required for dictation |
| `FOREGROUND_SERVICE` / `FOREGROUND_SERVICE_MICROPHONE` | Keep recording alive safely with visible notification | Required on Android 14+ |
| `FOREGROUND_SERVICE_SPECIAL_USE` | Keep the persistent floating widget available over other apps without recording | Required on Android 14+ for the widget |
| `POST_NOTIFICATIONS` | Ongoing recording notification and paste toast actions | Optional (recommended on Android 13+) |
| `SYSTEM_ALERT_WINDOW` | Persistent draggable floating widget over other apps | Required for the widget |
| `RECEIVE_BOOT_COMPLETED` | Restore the widget after reboot when enabled | Optional (widget restore) |
| `INTERNET` | Opt-in Gemini API calls and downloading offline model archives | Optional (not needed after model download in offline mode) |
| `BIND_ACCESSIBILITY_SERVICE` | Optional auto-type/paste directly into the focused input field | Strictly opt-in by user in Android Accessibility settings |
