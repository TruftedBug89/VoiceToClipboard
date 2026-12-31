# Architecture

The widget and settings use separate Electron windows. Both load the same renderer with a narrow preload bridge. The main process owns the configuration, model cache, transcription queue and output routing.

```mermaid
flowchart LR
    W[Widget] --> P[Preload bridge]
    S[Settings] --> P
    P --> I[Main IPC]
    I --> C[Configuration]
    I --> T[Transcription queue]
    T --> L[Local sherpa-onnx]
    T --> G[Gemini API]
    L --> D[Delivery]
    G --> D
    D --> O[Clipboard or focused app]
```

## Security Boundary
- The renderer runs with `contextIsolation: true`, `nodeIntegration: false`, and a **strict CSP** (`script-src 'self'`).
- The only bridge between the UI and Node.js is `window.api` (whitelisted channels in [preload.js](../preload.js)).
- All API keys and secret tokens are strictly guarded, never logged, and redacted from error objects and diagnostics reports.

---

## Modular Subsystems Map

### Main Process (`src/main/`)
| Module | Responsibility |
| :--- | :--- |
| [`src/main/config-store.js`](../src/main/config-store.js) | Config loading, disk debounce queue, user data path resolution, and legacy migration. Settings snapshots reread the cached config after model checks so delayed replies preserve the latest Live choice and match the selected model. |
| [`src/main/history-store.js`](../src/main/history-store.js) | Atomic serialized history store, query filtering, delete/clear, and multi-format export (JSON/CSV/TXT). |
| [`src/main/recordings-store.js`](../src/main/recordings-store.js) | Audio payload measurement, disk saving (`recording_*.wav` or `.webm`), and Explorer open action. |
| [`src/main/gemini-access.js`](../src/main/gemini-access.js) | Resolves the active source and protects new overrides with Electron safeStorage. |
| [`src/main/gemini.js`](../src/main/gemini.js) | Gemini STT transcriber with four-model failover, 24h quota cooldowns, and prompt localization. |
| [`src/main/gemini-transcription.js`](../src/main/gemini-transcription.js) | Adapts the stateless Transcribe 1 Interactions request and Flash generateContent responses to plain text. |
| [`stt/recognizer-config.js`](../stt/recognizer-config.js) | Maps verified filenames and language choices to CPU recognizers. |
| [`src/main/windows.js`](../src/main/windows.js) | Widget and Settings window creation, geometry validation, click-through hover polling, and snapshot broadcasting. |
| [`src/main/tray.js`](../src/main/tray.js) | System tray creation, fallback base64 icon, dynamic menu with Always-on-Top toggle, and cleanup. |
| [`src/main/hotkeys.js`](../src/main/hotkeys.js) | Global `uiohook-napi` keyboard and mouse hotkey listeners, keycode translation, and hotkey recording. |
| [`src/main/delivery.js`](../src/main/delivery.js) | Output router: clipboard copy, Space-to-paste bubble, toast notification, and autotype/paste injection with Enter simulation. |
| [`src/main/hygiene.js`](../src/main/hygiene.js) | Startup cleanup for stale model caches, orphaned archives, Electron caches >200MB, and logs >5MB / 7 days. |
| [`src/main/ipc.js`](../src/main/ipc.js) | Typed IPC handler registration connecting renderer calls to backend services. |
| [`src/main/live-dictation.js`](../src/main/live-dictation.js) | Live dictation session manager: rolling 320 ms LocalAgreement-3 commits (`holdTail=2`, `rollThrottle=2.0`) for fast models, adaptive caption-only draft previews (`900–1400 ms`, `rollThrottle=2.5–3.0`) for larger offline models, 1500 ms context pauses with mid-session period deferral, focus-gated typing, held-text buffering, optional two-pass refinement on stop, and final-pass recovery. |
| [`src/main/refinement.js`](../src/main/refinement.js) | Hybrid two-pass refinement: Pass 2 audio re-decode with a stronger installed offline model (or Gemini) plus optional text-only Gemini Flash-Lite polish pass with strict length guards and Pass 1 fallback. |
| [`stt/live-tuning.js`](../stt/live-tuning.js) | Shared live dictation constants (`TUNING`, `LIVE_IDLE_UNLOAD_MS`, `MAX_BLOCK_BYTES`, `GEMINI_MAX_INCREMENTAL`) and `joinPhrase`. |
| [`src/main/live-ipc.js`](../src/main/live-ipc.js) | Live dictation & refinement IPC handlers (`live-begin`, `live-audio`, `live-end`, `set-live-dictation`, `set-two-pass-settings`, `get-refine-status`) with widget-only validation and re-entrancy guard. |
| [`src/main/live-target.js`](../src/main/live-target.js) | Focus-locked typing target captured at session start, with password-field blocking and caret rect lookup via Win32 `GUITHREADINFO`. |
| [`src/main/foreground-window.js`](../src/main/foreground-window.js) | Real Win32 foreground-window ownership check (`ownWindowAt`) comparing native HWND addresses across all BrowserWindows. |
| [`src/main/caret-mic.js`](../src/main/caret-mic.js) | Experimental non-focus-stealing input mic pill controller (opt-in, default off): follows focused fields, fades smoothly on blur, and drives live dictation via widget hooks. |
| [`src/main/caret-mic-layout.js`](../src/main/caret-mic-layout.js) | Pure geometry, class filtering (`SHELL_CLASSES` vs `NON_TEXT_CLASSES`), hit-testing, and anchor helpers for the input mic pill. |
| [`src/main/caret-mic-settings.js`](../src/main/caret-mic-settings.js) | Pure contract and validation/clamping schema for the experimental input mic pill settings. |
| [`stt/live-agreement.js`](../stt/live-agreement.js) | Pure LocalAgreement-N stabilizer (`agreeN=3, holdTail=2`), CJK guard, safe punctuation spacing, and mid-session trailing-period deferral. |
| [`stt/live-segmenter.js`](../stt/live-segmenter.js) | Pure 16 kHz PCM phrase segmenter with pre-roll, trailing pad, low-energy max-length splits, and quiet-speech sweep. |
| [`src/main/env-refresh.js`](../src/main/env-refresh.js) | Re-reads `GEMINI_API_KEY` from the live Windows registry (HKCU/HKLM) and refreshes `process.env` without exposing key material. |
| [`src/main/updater-core.js`](../src/main/updater-core.js) | Pure helpers for the opt-in GitHub Releases updater: semver ordering, desktop-tag filtering (skipping `android-*`), HTTPS host allowlist, and SHA-256 parsing. |
| [`src/main/updater.js`](../src/main/updater.js) | Opt-in Windows self-updater: streams NSIS `Setup.exe` (up to 1 GB), enforces disk-space check + SHA-256 verification, mirrors the previous install for rollback, backs up raw `config.json` to `.pre-update.bak`, and launches silently with relaunch. |
| [`src/main/update-guard.js`](../src/main/update-guard.js) | Always-available single-version backup and crash-loop auto-rollback guard (`evaluateBootGuard`, `markBootHealthy`, `consumeRollbackTarget`, `restoreConfigIfBroken`). |

### Renderer Process (`src/renderer/`)
| Module | Responsibility |
| :--- | :--- |
| [`src/renderer/i18n.js`](../src/renderer/i18n.js) | UI locale translation `t()`, status message translation `tr()`, DOM `data-i18n` bindings, and floating hint tooltips. |
| [`src/renderer/audio.js`](../src/renderer/audio.js) | Web Audio oscillator sound cues (chimes, beeps, error tones), mic stream capture, Float32 16kHz resampler, and device enumeration. |
| [`src/renderer/vad.js`](../src/renderer/vad.js) | Speech volume frequency-weighted RMS, percentile math, live noise meter, and auto-calibration routine. |
| [`src/renderer/visualizer.js`](../src/renderer/visualizer.js) | Display-synchronized canvas shared with the inert Appearance preview. The settings snapshot carries `smoothMotion` (default false) to override system reduced motion in the widget, settings and paste bubble. Theme styles: Crimson, Ocean, Aurora, and Terminal. |
| [`src/renderer/interaction.js`](../src/renderer/interaction.js) | Custom pointer drag handling (`setPointerCapture`), click-through hover synchronization, and hotkey capture. |
| [`src/renderer/settings-panels.js`](../src/renderer/settings-panels.js) | Section navigation, Gemini source status and explicit save or removal. |
| [`src/renderer/model-picker.js`](../src/renderer/model-picker.js) | Searchable offline model dialog, language filters and speech hint selector. |
| [`src/renderer/settings-ui.js`](../src/renderer/settings-ui.js) | Model selection, download progress with ETA, sliders, theme swatches, and history UI. |
| [`src/renderer/recording.js`](../src/renderer/recording.js) | Owns one recording through startup, capture and finalization. Routes the widget, hotkey, input pill and retry actions, samples the silence watchdog and releases the mic. |
| [`src/renderer/recording-output.js`](../src/renderer/recording-output.js) | Converts classic recordings for the selected engine, retains retry audio and presents results from both modes. |
| [`src/renderer/recording-status.js`](../src/renderer/recording-status.js) | Shared status badge, expiry timer and committed and draft Live captions. |
| [`src/renderer/live.js`](../src/renderer/live.js) | Streams 16 kHz audio via `AudioWorkletNode` or `ScriptProcessorNode`, queues blocks until main confirms the session, and flushes the tail before stop. |
| [`src/renderer/live-worklet.js`](../src/renderer/live-worklet.js) | Off-main-thread `AudioWorkletProcessor` batching ~27 ms capture chunks with tail flush on stop. |
| [`src/renderer/live-downsampler.js`](../src/renderer/live-downsampler.js) | Pure streaming Float32 downsampler from mic sample rate to 16 kHz with carry state and averaging low-pass. |
| [`src/renderer/live-setting.js`](../src/renderer/live-setting.js) | Settings toggle for live dictation backed by `set-live-dictation` and synced with the tray menu. |
| [`src/renderer/two-pass-setting.js`](../src/renderer/two-pass-setting.js) | Settings controls for opt-in hybrid two-pass refinement backed by `set-two-pass-settings` and `get-refine-status`. |
| [`src/renderer/caret-mic-settings.js`](../src/renderer/caret-mic-settings.js) | Experimental Input pill Settings tab controller with live preview, auto-save via `save-caret-mic-settings`, and reset. |
| [`src/renderer/updater-ui.js`](../src/renderer/updater-ui.js) | Dedicated Updates Settings tab with animated ping highlight dot when a release is available (check, download progress, verify, install & restart, restore previous, skip version). |
| [`src/renderer/silence-watchdog.js`](../src/renderer/silence-watchdog.js) | Shared speech-arming and silence auto-stop state machine used by both classic and live recording. |

---

## IPC Contract Reference

| Channel | Direction | Request Payload | Return Value / Behavior |
| :--- | :--- | :--- | :--- |
| `get-stt-config` | Invoke | none | Returns current settings snapshot object. |
| `save-stt-config` | Invoke | `settings: object` | Validates `localLanguage` for Canary and Whisper. Persists config, broadcasts updates, returns `{ success }`. |
| `save-caret-mic-settings` | Invoke | `{ enabled?: boolean, settings?: object }` | Settings and widget windows. Validates and saves the experimental input pill options, refreshes the pill live, broadcasts the settings snapshot, returns `{ success, enabled, settings }`. |
| `caret-mic-hover` | Send | `inside: boolean` | Input pill window only. Hints main to re-evaluate click-through geometry immediately. |
| `caret-mic-action` | Send | `'start' \| 'stop' \| 'cancel'` | Input pill window only. Starts, stops, or cancels dictation attached to the pill's locked field. |
| `caret-mic-start-failed` | Send | none | Widget only. Reverts the input pill to idle immediately when preflight or mic capture fails before `live-begin` succeeds. |
| `get-update-state` | Invoke | none | Widget or Settings. Returns current updater state snapshot. |
| `check-for-updates` | Invoke | `manual?: boolean` | Widget or Settings. Checks GitHub Releases for the latest Windows desktop `Setup.exe` (ignoring `android-*` tags). |
| `download-update` | Invoke | none | Settings only. Streams the release installer to `userData/updates/` and enforces SHA-256 verification. |
| `cancel-update-download` | Invoke | none | Settings only. Aborts the active update download and deletes the partial file. |
| `install-update` | Invoke | none | Settings only. Re-verifies SHA-256, backs up the previous install dir and raw `config.json`, launches NSIS `/S --updated --force-run`, and quits. |
| `revert-to-previous-update` | Invoke | none | Settings only. Flushes config, releases single-instance lock, launches the backed-up previous executable, and exits. |
| `skip-update-version` | Invoke | `version: string` | Settings only. Persists `skippedUpdateVersion` so startup checks stay quiet for that version. |
| `open-update-release` | Invoke | none | Settings only. Opens the allowlisted GitHub release URL in the default browser. |
| `set-auto-check-updates` | Invoke | `enabled: boolean` | Settings only. Toggles passive notify-only startup update checks. |
| `get-model-catalog` | Invoke | none | Returns available offline models with status and sizes. |
| `download-local-model`| Invoke | `modelKey: string` | Downloads and verifies model archive atomically. |
| `cancel-local-model-download` | Invoke | `modelKey?: string` | Cancels in-flight download stream. |
| `remove-local-model` | Invoke | `modelKey: string` | Deletes local model files from disk. |
| `check-model-downloaded` | Invoke | `modelKey: string` | Returns whether the given model is installed and verified. |
| `get-api-key-status` | Invoke | none | Returns `{ hasKey, count, source, hasEnvironment, hasSaved }`. |
| `refresh-env-api-key` | Invoke | none | Re-reads `GEMINI_API_KEY` from the Windows registry into `process.env`; returns `{ changed, found }` (booleans only, never key material). |
| `get-gemini-cooldowns` | Invoke | none | Returns `{ keysActive, modelsActive, nextRetryInSec, retryInSec }` (counts only, never key material). |
| `mark-first-run-done` | Invoke | none | Persists `firstRunDone` so the welcome tour never reappears. |
| `save-api-key` | Invoke | Single string | Settings only. Encrypts and atomically saves the replacement, clearing legacy entries and quota state. |
| `remove-api-key` | Invoke | none | Settings only. Removes saved entries and resumes environment lookup. |
| `prepare-local-recording` | Send | Boolean | Widget only. True queues a verified model load during recording. False releases the model after cancellation. |
| `transcribe-audio` | Invoke | `{ engine, modelKey, pcm, arrayBuffer, mimeType, uiLanguage }` | Returns `{ success: true, text, model, typed }` or error. |
| `live-begin` | Invoke | `{ engine?, uiLanguage?, caretTarget? }` | Widget only. Captures focus target, prepares model if local, starts a live session, returns `{ ok, sessionId, target }` or error code. |
| `live-audio` | Send | `(sessionId, ArrayBuffer, level)` | Widget only. Streams bounded 16 kHz Float32 PCM blocks with smoothed volume level into the active live session. |
| `live-end` | Invoke | `(sessionId, cancel?)` | Widget only. Flushes remaining audio, runs final recovery pass if needed, delivers held text, saves history/recording, returns session summary. |
| `set-live-dictation` | Invoke | `enabled: boolean` | Widget or Settings. Saves `liveDictation` (default `true`), updates both windows and the tray, and returns `{ success, liveDictation }`. Rejects invalid senders, non-booleans or failed saves with `{ success: false }`. |
| `set-two-pass-settings` | Invoke | `{ twoPassEnabled?, refineModelKey?, refinePolishGemini?, refineLanguage? }` | Widget or Settings. Validates and saves hybrid two-pass refinement settings, broadcasts updates, returns settings plus effective refine status. |
| `get-refine-status` | Invoke | none | Widget or Settings. Returns `{ effectiveModelKey, installedKeys, hasGeminiKey }` (boolean only, never key material). |
| `get-hotkey` | Invoke | none | Returns formatted hotkey string. |
| `start-recording-hotkey` | Invoke | none | Begins global key/mouse recording; resolves with new hotkey. |
| `history-list` | Invoke | `query?: string` | Returns filtered history items array. |
| `history-delete` | Invoke | `id: string` | Deletes single history item. |
| `history-clear` | Invoke | none | Clears all history items. |
| `history-export` | Invoke | `format: 'json' \| 'csv' \| 'txt'` | Opens native save dialog to export history. |
| `paste-text` | Invoke | `text: string` | Copies to clipboard and pastes to active window. |
| `copy-diagnostics` | Invoke | none | Redacts secrets and copies system diagnostics to clipboard. |
| `open-recordings-folder` | Invoke | none | Opens the recordings folder in Windows Explorer. |
| `renderer-log` | Send | `msg: string` | Redaction-safe renderer log line → `logger.js`. |
| `show-settings-window` | Send | none | Expands the widget window and opens the settings modal. |
| `close-settings-window` | Send | none | Restores widget geometry after the settings modal closes. |
| `bubble-paste` | Send | none | Triggers paste into target window and closes bubble. |
| `bubble-dismiss` | Send | none | Dismisses paste bubble without pasting. |
| `set-ignore-mouse` | Send | `ignore: boolean` | Enables/disables mouse click-through on transparent areas. |
| `drag-start`/`move`/`end` | Send | none | Native window dragging deltas. |
| `widget-raise` | Send | none | Restores always-on-top order for the widget. |

### Main → renderer push channels

| Channel | Payload | Purpose |
| :--- | :--- | :--- |
| `settings-changed` | settings snapshot | Config updated (any source) - renderer refreshes. |
| `models-changed` | model status list | Model download/install state changed. |
| `settings-layout-restored` | none | Widget geometry restored after settings closed - re-sync click-through. |
| `toggle-recording` | none | Global hotkey fired - toggle the recording state machine. |
| `open-settings` | none | Main requested the settings modal (after window expansion). |
| `download-progress` | `{ modelKey, percent, … }` | Live model download progress. |
| `gemini-fallback` | `{ model, keyIndex }` | Gemini failover: the active model/key index after a fallback. |
| `widget-hover` | `{ inside, near, x, y }` | Cursor position relative to the widget window (click-through poll). |
| `live-update` | `{ sessionId, kind, ... }` | Live dictation progress (`preview`, `typed`, `held`, `refining`, `degraded`, `ended`) including committed `text` and tentative `draft`. |
| `caret-dictation` | `{ action }` | Asks the widget to `start`, `stop`, or `cancel` a live dictation session triggered by the input mic pill. |
| `caret-mic-state` | `{ mode, chars }` | Sent to the input pill window (`hidden`, `idle`, `recording`) with the live character count. |
| `caret-mic-style` | `{ ...options, palette, labels }` | Sent to the input pill window with resolved palette, layout/motion options, and localized aria/tooltip labels. |
| `update-status` | updater state | Broadcasts opt-in GitHub updater progress, verification, and availability to widget and Settings windows. |
| `bubble-set-text` | `{ text, key, keyLabel, title, style }` | Bubble window: clipped transcript + theme + paste key. |

### TinyASR

`stt/tinyasr-models.js` pins the WebAssembly runtime, voice activity detector and language pack. The model cache downloads them only on request. `SttService` serializes preparation, inference and unloading across both backends. `stt/tinyasr-adapter.js` starts a worker outside app.asar. `stt/tinyasr-worker.js` verifies the actual bytes before loading them, decodes mono 16 kHz PCM in five-second blocks, and returns text through the existing output path. Live uses the existing draft policy. Unloading terminates the worker and releases its WebAssembly heap.

Run `npm run verify` for offline tests and `npm run pack` for a Windows directory build.

### Recording and Live mode changes

The widget reserves the recorder before reading settings. Each widget or hotkey start reads the selected mode once. Switching Live during capture changes the next recording. The experimental input pill continues to request a targeted Live session and uses the same recorder guard.

A second toggle before the microphone is ready cancels startup. Once audio is flowing, Stop keeps any queued audio even if `live-begin` is still pending. Cancel discards it. Callbacks from an older recording can only release their own resources. Starting a new recording clears the previous classic retry and badge timer.

Run `node --test tests/recording-lifecycle.test.js tests/live-transport.test.js tests/live-setting.test.js` for deterministic renderer and IPC tests. Run `node scripts/run-tests.js`, `node scripts/check-js.js` and `node scripts/check-i18n.js` for the project checks. Build with `npm run build`.

Run `npm run test:settings` for the hidden Electron settings and widget tests.
[`smoke-settings.js`](../scripts/smoke-settings.js) checks repeated switch clicks and tray broadcasts.
[`smoke-dictation.js`](../scripts/smoke-dictation.js) changes modes during capture, sends the hotkey event to stop and start each recording, and checks audio delivery and track shutdown.
It routes a synthetic oscillator into a media stream, denies microphone access, and uses in-memory transcription handlers.
Run `node --test tests/live-snapshot.test.js` to check delayed model status replies independently.
