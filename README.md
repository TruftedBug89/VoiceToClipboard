<p align="center"><img src="build/icon.png" width="88" alt=""></p>
<h1 align="center">VoiceToClipboard</h1>
<p align="center">Dictate into any Windows app. Run speech recognition on your computer or use Gemini.</p>

[![Windows CI](https://github.com/TruftedBug89/VoiceToClipboard/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/TruftedBug89/VoiceToClipboard/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/TruftedBug89/VoiceToClipboard)](https://github.com/TruftedBug89/VoiceToClipboard/releases/latest)
[![License](https://img.shields.io/github/license/TruftedBug89/VoiceToClipboard)](LICENSE)

**[Download for Windows x64](https://github.com/TruftedBug89/VoiceToClipboard/releases/latest)** · [Model guide and CPU tests](docs/MODELS.md) · [Report a bug](https://github.com/TruftedBug89/VoiceToClipboard/issues/new)

The installer creates Start menu and desktop shortcuts. The portable executable runs without installation. To update a portable copy, close it and run the new executable from the same folder so it uses the existing `data` directory.

In **Appearance**, turn on **Full motion** to animate at the display refresh rate even when Windows requests reduced motion. Leave it off to follow Windows. To measure canvas paints with simulated audio, run `npm run test:settings -- --frames`. The portable app also accepts `--smooth-motion` to enable and remember this preference.

## Make your first recording

1. Open **Settings → Transcription → On this device** and download a model. Start with **FastConformer** for English and Spanish or **SenseVoice** for Mandarin and English.
2. Open **Recording** to choose and test your microphone. If automatic stopping cuts you off, increase the silence interval or turn auto-stop off.
3. Press **Ctrl + Alt + V** to start and again to finish. You can also click the floating microphone. Press **Esc** to cancel.
4. Paste with **Ctrl + V**. Under **Output**, you can instead type at the cursor, show a quick-paste bubble or use a Windows notification.

Drag the microphone to move it. Use the tray menu to reset its position. Settings and shortcuts are available in English, Spanish and simplified Chinese.

![Transcription settings with FastConformer selected](docs/transcription.png)

## Choose a speech model

| For | Start with | Download |
| --- | --- | ---: |
| English and Spanish on a laptop | FastConformer INT8 | 102 MiB |
| Compact offline dictation with punctuation in one language | Telegram TinyASR (English, Spanish or Mandarin) | 33–38 MiB each |
| Punctuation and capitalization across 25 European languages | Parakeet TDT 0.6B v3 | 465 MiB |
| Mandarin, Cantonese, English, Japanese or Korean | SenseVoice | 158 MiB |
| Mandarin and English with more memory available | FireRedASR2 CTC | 496 MiB |
| English notes on a small device | Moonshine Tiny EN | 28 MiB |
| English only | Zipformer | 293 MiB |
| Punctuated Spanish, English, German or French | Canary 180M Flash | 147 MiB |
| Punctuated Mandarin and English | X-ASR | 130 MiB |
| Automatic multilingual dictation, experimental | Rumble-2-Flash | 534 MiB |
| Dictation with a preferred language | Whisper Small or Turbo | 610 or 538 MiB |

Choose **Change** to search by task or model, filter by language, or see installed models. Download sizes are approximate. Choose the spoken language for Canary or Whisper independently of the interface. Whisper can also follow the interface language. For several short recordings in a row, turn off **Release memory after dictation** to keep the model ready for 20 seconds.

To try [Telegram TinyASR](https://huggingface.co/TelegramMessenger/TinyASR), open **Settings → Transcription → Local → Change**, search for **TinyASR**, select the spoken language and download the pack. Live captions are drafts until a pause or stop. For automatic English and Spanish switching, keep FastConformer.

Local transcription works offline after the initial download. Models are downloaded separately and verified against pinned checksums. Their publishers set the license terms.

## Use Gemini

Open **Settings → Transcription → Gemini cloud**. Gemini Transcribe 1 is the default for new cloud preferences. It uses verbatim mode with interaction storage disabled. Existing preferences are preserved. The app can try another listed Google model if a request fails. Audio goes to Google and your account's usage limits and pricing apply.

- With **GEMINI_API_KEY** configured in Windows, the app uses it automatically unless you saved an override.
- To use a different account for this app, enter a replacement and select **Save key**. The field clears after saving. New overrides use [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage) under your Windows account.
- Select **Remove override and use Windows** to go back. Saving or removing an override leaves Windows settings unchanged. Saving a replacement also replaces any legacy app entries.

[View Gemini settings](docs/gemini.png) · [Google AI Studio](https://aistudio.google.com/apikey) · [Gemini model availability](https://ai.google.dev/gemini-api/docs/deprecations)

## Privacy and storage

Transcript history and audio file saving are separate, opt-in controls in **Storage**. The widget keeps the last recording in memory for retries. Windows clipboard history and sync follow your Windows settings. If you enable automatic typing, check which app has focus before you finish dictating.

## Run and verify

Use Windows x64 with Node.js 24 and npm. From a checkout, run the following commands.

```powershell
npm ci
npm start
```

Windows CI runs the same checks available locally.

```powershell
npm run verify
```

The Electron smoke test exercises the actual settings renderer with simulated IPC replies. It checks all three locales, model selection, narrow windows and the Gemini override field. It denies microphone requests and makes no cloud requests. [Offline sample results and limitations](docs/MODELS.md) are documented separately.

Use `npm run pack` for an unpacked app or `npm run build` for the installer and portable executable in `dist/`.

[Architecture and IPC](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT license](LICENSE)
