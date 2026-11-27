# Earpiece AI 🎧

> Your AI copilot in the call — live meeting transcription + AI answer suggestions for video call interviews on Google Meet, Zoom, and Microsoft Teams.

Earpiece AI is a Chrome extension (Manifest V3) that listens to your call, transcribes the other side in near-real time, and drafts short, spoken-style answer suggestions so you can respond faster and calmer in interviews and high-stakes meetings.

<p align="center">
  <img src="earpiece-panel.png" alt="Earpiece AI — Side Panel" width="320" />
</p>

Requires **Google Chrome 135 or newer** for speech recognition from captured tab audio.

## How it works

1. Open a meeting (Meet / Zoom / Teams) — click the Earpiece AI toolbar icon to open the **side panel**.
2. Pick a **context** from the dropdown (e.g. _Team discussion_, _Technical interview_, _Behavioral interview_) so the AI knows how to help.
3. Click **Start listening** — the extension captures the tab's audio (`chrome.tabCapture`), so it hears the *other side* only (your own mic is not duplicated).
4. Speech is transcribed in an offscreen document via the Web Speech API (free, no API key needed; supports `vi-VN`, `en-US`, `ja-JP`).
5. When the interviewer asks something, click the transcript line — or hit **✨ Answer that** — and an OpenAI-compatible API drafts a short answer you can copy or adapt.

## Features

- ✅ MV3 scaffold on [Jonghakseo's boilerplate](https://github.com/Jonghakseo/chrome-extension-boilerplate-react-vite) (React + Vite + Turborepo + Tailwind)
- ✅ Bilingual UI: English + Vietnamese (`click a line to answer · VI to translate`)
- ✅ Side panel opens on toolbar click (`openPanelOnActionClick`)
- ✅ Context dropdown — switch between _Team discussion_, _Technical interview_, _Behavioral interview_, etc.
- ✅ Live transcription (Web Speech API in offscreen document)
- ✅ AI answer suggestions via **✨ Answer that** button (bring your own OpenAI-compatible API key)
- ✅ Audio waveform animation while waiting for speech
- ✅ Manifest locked to meeting platforms only (no `<all_urls>`)
- ✅ Local meeting library with searchable transcripts, AI meeting notes/chat, and CSV/Markdown export
- 🔜 Draggable in-page panel, Alt+I toggle, per-site position memory

## Meeting library

Open **History** from the side panel or **Meeting library** from Settings. Each listening session saves recognized transcript turns locally, independently of the rolling AI context buffer. Select a meeting to search/read its transcript, generate notes, ask follow-up questions, or export CSV/Markdown containing both transcript and AI chat. Older calls from before this feature cannot be recovered.

AI notes and chat use the provider/model configured in Settings. Clicking Send or Generate meeting notes sends that meeting's transcript and recent chat to the configured provider. Storage and export work without an AI key. Very long meetings may exceed a provider's context limit; the app reports an error rather than silently dropping transcript content.

Only recognized transcript text is archived: tab speech captures remote audio, while Google Meet captions can include your own speech and speaker names. This is not a full audio recording or offline transcription engine. Local extension storage is limited; export backups and delete old meetings when needed. Active meetings must be stopped before deletion.

## Privacy

- Audio is processed by Chrome's built-in speech engine (Web Speech API sends audio to Google's speech servers — see [Chrome docs](https://developer.chrome.com/docs/web-platform/speech-api)).
- Transcripts and questions are sent **only** to the API endpoint you configure (Anthropic by default). No telemetry, no third-party analytics.
- Recognized transcripts and AI chats are saved in `chrome.storage.local` in this browser profile, along with settings. No audio files are saved. History persists across browser restarts until you delete it or uninstall the extension.

## Ethics

Earpiece AI is built as a **meeting and interview assistance tool** — drafting help, recaps, and clarifying questions, like a coach in your corner. Using live AI assistance in graded, proctored, or explicitly AI-banned interviews may violate the other party's expectations and terms. You are responsible for how you use it.

## Permissions rationale

| Permission | Why |
|---|---|
| `storage` | Save settings, API key, panel position, session transcripts |
| `tabCapture` | Capture meeting tab audio (the interviewer's side) |
| `offscreen` | Run the Web Speech API — it needs a DOM, which the MV3 service worker lacks |
| `sidePanel` | Chrome side panel UI (main interface) |

Content scripts are injected **only** into `meet.google.com`, `zoom.us`, and `teams.microsoft.com`.

## Development

```bash
pnpm install
pnpm build        # production build → dist/
pnpm dev          # watch mode (reload the extension in chrome://extensions after changes)
pnpm zip          # pack dist/ → dist-zip/extension-*.zip
pnpm type-check   # tsc -b across all packages
```

**Load unpacked:** `chrome://extensions` → Developer mode → *Load unpacked* → select `dist/`.

After rebuilding, click **Reload** on Earpiece in `chrome://extensions`, refresh the meeting tab, open the extension from that tab, and click **Start listening**. Play remote speech in the meeting: the transcript should follow the tab audio, not your microphone. Set the recognition language to match the call. Google Meet captions can take precedence when enabled.

If nothing appears, check the error shown in the panel and that the meeting tab is actually playing audio. Chrome's Web Speech service requires a working network connection. AI provider keys are needed for suggestions/translation, not basic transcription.

Run audio-routing regressions with `pnpm -F chrome-extension test`.

### Project structure

```
chrome-extension/        # manifest.ts + service worker (background)
pages/                   # extension pages (side-panel, options, content-ui, offscreen, ...)
packages/                # shared libs (storage, i18n, ui, vite-config, ...)
```

See `AGENTS.md` for the full development guide and architecture conventions.

## Firefox

Not supported. `tabCapture` and offscreen documents are Chromium-only APIs.

## Credits

Made with ❤️ by [Lập Trình Là Cuộc Sống](https://www.youtube.com/@LapTrinhLaCuocSong)

## License

MIT
