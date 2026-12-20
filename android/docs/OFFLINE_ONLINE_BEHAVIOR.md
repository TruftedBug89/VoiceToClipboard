# Offline and Online Behavior

VoiceToClipboard Android is local-first. Network loss never disables core voice-to-clipboard functionality when a local model is installed.

## Mode Matrix

| Scenario | Behavior | User Feedback |
| --- | --- | --- |
| Offline mode, local model installed | Full recording, LocalAgreement-3 live dictation (fast models), WAV saving, history, clipboard | Shows active local model badge |
| Offline mode, local model missing | Recording warns user and opens Model Picker to download once online | Clear "Model not downloaded" status |
| Online mode (Gemini), key configured, connected | Uses `gemini-transcribe-1` first with 4-model failover and localized prompt | Shows active Gemini model and fallback notice |
| Online mode (Gemini), no internet | Fails with `NETWORK_ERROR`; retains last audio for Retry or one-tap switch to local model | Explicit offline indicator; never silently claims Gemini ran offline |
| Online mode (Gemini), quota exhausted | Places affected model on 24h cooldown and moves down the ladder; if all exhausted, returns `RATE_LIMITED` | Shows cooldown count and next retry time (no key material) |
| Connection lost mid-live-dictation | Unconfirmed audio range is preserved via `unconfirmedFrom` and retried in one final pass on stop | Live caption shows status; audio is not discarded |
| No API key configured | Settings clearly show `source = none`; Gemini option prompts to enter a key or stay on Local | Never silently falls back to an unowned account |

## Explicit Cloud vs Local Distinction

- Settings header and floating widget status badge distinguish `Local (Offline)` from `Gemini (Cloud)`.
- Live dictation chunk limits:
  - Local fast models: rolling previews every `>= 450 ms` (adaptive `max(450ms, elapsed*3)`), unlimited phrases up to 15 min (`900 s`).
  - Gemini cloud: no rolling previews, max `4` incremental WAV chunks per session (`GEMINI_MAX_INCREMENTAL`), remainder recovered in one final pass on stop.

## Graceful Degradation

1. If overlay permission (`SYSTEM_ALERT_WINDOW`) is denied, the persistent floating widget cannot render over other apps; the app explains why and links to the overlay grant screen, and remains fully usable via its main screen, Quick Settings tile, and notification action. When permission is granted, returning to the app restores the widget automatically.
2. If notification permission (`POST_NOTIFICATIONS`) is denied on Android 13+, recording still works from the main screen and overlay while warning that toast/bubble status notifications are hidden.
3. If microphone permission (`RECORD_AUDIO`) is denied, the app explains why the mic is needed and offers a link to App Settings; it never attempts hidden recording.
4. If Accessibility Service is not enabled for auto-type, or the `standard` build (which does not bundle the Accessibility service) is installed, `outputMode = autotype` degrades safely to clipboard copy + paste bubble/notification.
