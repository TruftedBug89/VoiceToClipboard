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
./gradlew :core:domain:test :core:network:test

# Build debug APK
./gradlew :app:assembleDebug

# Install on connected device or emulator
./gradlew :app:installDebug

# Build release APK (configure signingConfig first)
./gradlew :app:assembleRelease

# Run Android lint
./gradlew lintDebug
```

On Windows PowerShell, use `.\gradlew.bat` instead of `./gradlew`.

## Required Permissions Explained

| Permission | Reason | Optional / Required |
| --- | --- | --- |
| `RECORD_AUDIO` | Capture microphone audio on explicit user tap | Required for dictation |
| `FOREGROUND_SERVICE` / `FOREGROUND_SERVICE_MICROPHONE` | Keep recording alive safely with visible notification | Required on Android 14+ |
| `POST_NOTIFICATIONS` | Ongoing recording notification and paste toast actions | Optional (recommended on Android 13+) |
| `SYSTEM_ALERT_WINDOW` | Draggable floating widget bubble over other apps | Optional (overlay mode) |
| `INTERNET` | Opt-in Gemini API calls and downloading offline model archives | Optional (not needed after model download in offline mode) |
| `BIND_ACCESSIBILITY_SERVICE` | Optional auto-type/paste directly into the focused input field | Strictly opt-in by user in Android Accessibility settings |
