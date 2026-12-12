# Security and privacy

Please report suspected vulnerabilities privately to the maintainer. Include the app version, Windows version, reproduction steps and expected behavior. Leave out personal recordings, transcripts, configuration files and credentials.

## Data handling

- Local speech recognition runs on the computer after a model download. The installer does not bundle model weights.
- Gemini sends recorded audio and the transcription instruction to Google. The main process authenticates the request. The renderer receives source status and counts without receiving saved values.
- Settings encrypts new Gemini overrides with [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage). On Windows, other programs running as the same user may still be able to access protected data. A portable copy may require re-entry on another computer or user account.
- Older builds may have stored app entries in plain text. Saving a replacement removes those entries from the active configuration. Old backups may still contain them.
- Saved audio and transcript history are optional local files. Treat them as sensitive. The last recording remains available in memory for retry, and clipboard history is controlled by Windows.

## Distribution

Download binaries from [GitHub Releases](https://github.com/TruftedBug89/VoiceToClipboard/releases) and check the release notes for signing and checksum information. If Windows shows an unexpected publisher or a warning, verify the file source before running it.
