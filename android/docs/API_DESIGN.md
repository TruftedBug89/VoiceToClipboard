# API Design and Local-First Boundaries

The desktop app has no custom backend server. It executes speech recognition locally via `sherpa-onnx` and calls Google's Gemini REST API directly only when the user opts into cloud transcription. Android preserves this exact local-first architecture: no intermediate backend server is introduced.

## Component Classification

| Capability | Execution Mode | Network Required | Data Leaves Device |
| --- | --- | --- | --- |
| Settings, themes, language, history, recordings | Local on-device | No | Never |
| Offline STT (11 sherpa-onnx models) | Local on-device | Download only | Never |
| Live dictation segmentation & LA-3 stabilization | Local on-device | No | Never |
| Clipboard copy, bubble, notification, Accessibility paste | Local on-device | No | Never |
| Gemini Transcribe 1 & Flash failover | Direct HTTPS to Google API | Yes | Audio + prompt only when user selects Gemini |
| Model archive downloads | Direct HTTPS to GitHub / HF | Yes | No user data sent |

## Gemini REST Contracts

Authentication uses the header `x-goog-api-key: <key>` (never query parameters, to avoid accidental URL logging).

### Route 1: `gemini-transcribe-1` (Interactions API)

- Endpoint: `POST https://generativelanguage.googleapis.com/v1beta/interactions`
- Request body:
```json
{
  "model": "gemini-transcribe-1",
  "store": false,
  "input": [
    {
      "type": "audio",
      "data": "<base64>",
      "mime_type": "audio/wav"
    }
  ],
  "generation_config": {
    "transcription_config": {
      "mode": { "type": "verbatim" }
    }
  }
}
```
- Success check: `status` is absent or `"completed"`; extract `output_text.trim()`.

### Route 2: Flash Fallback Models (`generateContent`)

- Models: `gemini-3.5-flash-lite`, `gemini-3.8-flash`, `gemini-3.1-flash-lite`
- Endpoint: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
- Request body:
```json
{
  "contents": [
    {
      "parts": [
        { "inlineData": { "mimeType": "audio/wav", "data": "<base64>" } },
        { "text": "<localized verbatim prompt for en/es/zh>" }
      ]
    }
  ]
}
```
- Success check: extract `candidates[0].content.parts[0].text.trim()`.

## Error Handling and Failover Contract

- `429` / `RESOURCE_EXHAUSTED`: record 24-hour cooldown for the affected model and continue to the next model in the ladder.
- `401` / `403` (or `400` mentioning key/auth/permission): abort current key and advance to next key if configured; otherwise return `AUTH_ERROR`.
- `400` / `404`: skip retries for that model and move to next model.
- Timeout (`60s`) or `5xx` / IO error: retry once after `400 ms`, then move to next model.
- Empty transcript: return `NO_SPEECH` immediately without consuming further models.
- All errors pass through `ErrorSanitizer.redact()` before logging or surfacing to UI.

## Security Rules

- HTTPS-only (`cleartextTrafficPermitted="false"` in network security config).
- API key stored encrypted in Android Keystore via `KeystoreSecretStore`.
- Key material is never emitted in logs, exceptions, diagnostics reports, or UI state models.
- Key cooldowns hash the key with SHA-256 truncated to 32 hex chars.
