# Earpiece AI 🎧

> Open-source meeting assistant for Chrome: live transcripts, translation, AI reply suggestions, and local meeting notes. Bring your own AI API key.

Earpiece AI is a Chrome extension (Manifest V3) that listens to your call, transcribes the other side in near-real time, and drafts short, spoken-style answer suggestions so you can respond faster and calmer in interviews and high-stakes meetings.

<p align="center">
  <img src="earpiece-panel.png" alt="Earpiece AI — Side Panel" width="320" />
</p>

Requires **Google Chrome 135 or newer** for speech recognition from captured tab audio.

## Open-source status

Earpiece AI is an experimental, MIT-licensed project. You can use, inspect, modify,
and self-build it; there is no hosted account, billing service, or bundled AI quota.
AI requests use your own provider credentials and may incur provider charges.
Contributions and reproducible bug reports are welcome. Never include API keys,
private meeting transcripts, or credential-bearing network requests in issues.

Google Meet captions are the primary supported transcript source. Zoom and Teams
web tabs can use captured-tab speech recognition, but do not have caption adapters.
Multiple people sharing one meeting account appear under the same display name;
voice-based speaker separation is not implemented. This project is not yet a
production service or a guarantee of complete, accurate meeting minutes.

## How it works

1. Open a meeting (Meet / Zoom / Teams) — click the Earpiece AI toolbar icon to open the **side panel**.
2. Pick a **context** from the dropdown (e.g. _Team discussion_, _Technical interview_, _Behavioral interview_) so the AI knows how to help.
3. Click **Start listening** — the extension captures the tab's audio (`chrome.tabCapture`), so it hears the _other side_ only (your own mic is not duplicated).
4. Speech is transcribed in an offscreen document via the Web Speech API (free, no API key needed; supports `vi-VN`, `en-US`, `ja-JP`).
5. Keep **Auto suggest** enabled for automatic reply suggestions, or use **Ask AI** below a transcript turn to request one manually. **✨ Answer that** appears only when automatic suggestions are off and another speaker has a transcript turn. Requests use the provider and model configured in Settings.
6. Select transcript text to copy a passage, or use the clipboard button to copy a complete turn. Translation text is selectable too; selecting text does not request an AI suggestion.
7. Click **Pause Listening** to release audio capture, then **Resume Listening** to continue the same meeting and transcript. While paused, choose **End session** to finish; the next Start creates a new meeting. Pause/resume state is held in service-worker memory and does not survive a worker or browser restart.

## Features

- ✅ MV3 scaffold on [Jonghakseo's boilerplate](https://github.com/Jonghakseo/chrome-extension-boilerplate-react-vite) (React + Vite + Turborepo + Tailwind)
- ✅ English and Vietnamese UI labels for session and history controls
- ✅ Side panel opens on toolbar click (`openPanelOnActionClick`)
- ✅ Context dropdown — switch between _Team discussion_, _Technical interview_, _Behavioral interview_, etc.
- ✅ Live transcription (Web Speech API in offscreen document)
- ✅ Automatic reply suggestions and per-turn **Ask AI** controls (bring your own provider API key)
- ✅ Selectable transcript text, per-turn copy/translation, and pause/resume within the current session
- ✅ Audio waveform animation while waiting for speech
- ✅ Manifest locked to meeting platforms only (no `<all_urls>`)
- ✅ Local meeting library with searchable transcripts, AI meeting notes/chat, and CSV/Markdown export
- ✅ Markdown rendering for AI notes, including tables and code blocks

## Meeting library

Open **History** from the side panel or **Meeting library** from Settings. Each listening session saves recognized transcript turns locally, independently of the rolling AI context buffer. Select a meeting to search/read its transcript, generate notes, ask follow-up questions, or export CSV/Markdown containing both transcript and AI chat. Older calls from before this feature cannot be recovered.

Use the **pencil icon** beside the selected meeting title to rename it. Save or cancel the edit; titles must contain 1–200 characters after trimming whitespace. Renaming preserves the transcript and AI chat, updates the library list, and is saved locally.

Use the **trash icon** on a library item to delete it without opening its details, then confirm **Delete** or choose **Cancel**. The detail view also has a Delete action. Deletion removes the local meeting transcript, AI chat, and associated analysis job; any processing tab is canceled and closed. Listening and paused meetings cannot be deleted: pause, then choose **End session** first.

AI notes and chat use the provider/model configured in Settings. Clicking Send or Generate meeting notes sends that meeting's transcript and recent chat to the configured provider. Storage and export work without an AI key. Long meetings are analyzed in bounded sections and combined into a final answer, rather than dropping the beginning. This requires multiple API calls and can cost more and take longer. If a section fails, the job reports failure instead of presenting partial notes as complete.

Only recognized transcript text is archived: tab speech captures remote audio, while Google Meet captions can include your own speech and speaker names. This is not a full audio recording or offline transcription engine. Local extension storage is limited; export backups and delete old meetings when needed. Active or paused meetings must be ended before deletion.

## Privacy

- Audio is processed by Chrome's built-in speech engine (Web Speech API sends audio to Google's speech servers — see [Chrome docs](https://developer.chrome.com/docs/web-platform/speech-api)).
- Transcripts and questions are sent **only** to the API endpoint you configure (Anthropic by default). No telemetry, no third-party analytics.
- Recognized transcripts and AI chats are saved in `chrome.storage.local` in this browser profile, along with settings. No audio files are saved. History persists across browser restarts until you delete it or uninstall the extension.

## AI providers and background analysis

Use standard API credentials for your provider. Z.ai standard API and Coding Plan
credentials have different entitlements; the Coding Plan is restricted to supported
tools. Do not assume a Coding Plan subscription authorizes Earpiece usage. Existing
Coding Plan configurations are retained with a visible warning; choose the standard
API endpoint and matching credentials explicitly for normal API use.

Meeting analysis runs in a separate, inactive extension tab so closing History does
not interrupt its network requests. Keep that processing tab open until completion.
History shows progress and offers cancellation. Closing the processing tab or restarting
Chrome interrupts the job; retry explicitly after reopening History. Successful answers
are saved locally. In-flight provider requests cannot be resumed after browser shutdown.

## Testing a development build

After `pnpm build`, reload the unpacked extension at `chrome://extensions` and reload
the meeting tab. Use synthetic or consented test material. Check incremental captions,
caption corrections and scrolling, speaker changes, start/pause/resume/end and speech fallback,
translations, notes covering the start/middle/end of a long meeting, closing/reopening
History during analysis, cancellation/retry, and persistence after browser restart.
Also check text selection/copy without triggering suggestions, automatic/manual suggestion
controls, title editing with Save/Cancel and blank-title rejection, and trash-icon deletion
with confirmation. Verify resume retains the same transcript and archive entry, uses the
original meeting tab, and can be retried after capture or recognition startup fails.
Do not assume a passing build proves real meeting or browser lifecycle behavior.

## Ethics

Earpiece AI is built as a **meeting and interview assistance tool** — drafting help, recaps, and clarifying questions, like a coach in your corner. Using live AI assistance in graded, proctored, or explicitly AI-banned interviews may violate the other party's expectations and terms. You are responsible for how you use it.

## Permissions rationale

| Permission   | Why                                                                         |
| ------------ | --------------------------------------------------------------------------- |
| `storage`    | Save settings, API key, panel position, session transcripts                 |
| `tabCapture` | Capture meeting tab audio (the interviewer's side)                          |
| `offscreen`  | Run the Web Speech API — it needs a DOM, which the MV3 service worker lacks |
| `sidePanel`  | Chrome side panel UI (main interface)                                       |

Content scripts are injected **only** into `meet.google.com`, `zoom.us`, and `teams.microsoft.com`.

## Development

```bash
pnpm install
pnpm build        # production build → dist/
pnpm dev          # watch mode (reload the extension in chrome://extensions after changes)
pnpm zip          # pack dist/ → dist-zip/extension-*.zip
pnpm type-check   # tsc -b across all packages
```

**Load unpacked:** `chrome://extensions` → Developer mode → _Load unpacked_ → select `dist/`.

After rebuilding, click **Reload** on Earpiece in `chrome://extensions`, refresh the meeting tab, open the extension from that tab, and click **Start listening**. Play remote speech in the meeting: the transcript should follow the tab audio, not your microphone. Set the recognition language to match the call. Google Meet captions can take precedence when enabled.

If nothing appears, check the error shown in the panel and that the meeting tab is actually playing audio. Chrome's Web Speech service requires a working network connection. AI provider keys are needed for suggestions/translation, not basic transcription.

Run audio-routing regressions with `pnpm -F chrome-extension test`.

### Project structure

```
chrome-extension/        # manifest.ts + service worker (background)
pages/                   # extension pages (side-panel, options, content, content-ui, ...)
packages/                # shared libs (storage, i18n, ui, vite-config, ...)
```

See `AGENTS.md` for the full development guide and architecture conventions.

## Firefox

Not supported. `tabCapture` and offscreen documents are Chromium-only APIs.

## Credits

Made with ❤️ by [Lập Trình Là Cuộc Sống](https://www.youtube.com/@LapTrinhLaCuocSong)

## License

MIT
