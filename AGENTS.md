# AGENTS.md — Earpiece AI Development Guide

Instructions for coding agents and contributors. Keep this file aligned with the checked-in implementation; distinguish desired conventions from existing technical debt.

## Project and tooling

Earpiece AI is an experimental MIT-licensed open-source Chromium MV3 extension for meeting transcription, contextual reply suggestions, Vietnamese translation, and local meeting analysis. It uses user-supplied AI credentials; no hosted billing or bundled API quota is implemented. Forked from `Jonghakseo/chrome-extension-boilerplate-react-vite`.

- Repository: `github.com/ptit9x/earpiece`.
- Stack: React 19, TypeScript, Vite 6, Turborepo 2, Tailwind CSS 3, TanStack Query 5.
- Browser: Chrome >=135 for recognition from a captured audio track. Runtime: Node >=22.15.1; package manager: pnpm 10.11.0 (see root `package.json`).
- Workspace packages: `chrome-extension`, `pages/*`, `packages/*`, `tests/*`.
- Developer-facing docs, comments, and commits must be in English.
- UI localization convention: use typed keys in BOTH `packages/i18n/locales/en/messages.json` and `packages/i18n/locales/vi/messages.json`. Existing side-panel/options strings are partly hardcoded English; bilingual generated suggestions are separate from UI localization.

## Actual architecture

```text
chrome-extension/
  manifest.ts                    # Manifest source; reads chrome-extension/package.json
  src/background/index.ts        # Capture lifecycle, runtime messages, transcript and LLM pipeline
  public/offscreen/offscreen.html
  public/offscreen/offscreen.js   # Plain JS copied to dist; tab audio playback and track-based Web Speech
  public/content.css
pages/
  side-panel/src/                 # Main UI; toolbar opens panel; can also open as a tab
    features/session/useSession.ts # Panel runtime messaging and session state
    features/transcript/          # Transcript and per-turn actions
    features/suggestion/          # Reply options
  options/src/                   # Settings, #history library, and #history-worker/<meeting>/<job>
    features/history/            # Markdown chat and separate analysis processing tab
  content/src/matches/all/       # Google Meet caption DOM observer
  content-ui/src/matches/all/    # Injected shadow-DOM boilerplate UI, not the reply panel
  content-runtime/, new-tab/, devtools/, devtools-panel/ # Remaining boilerplate
packages/
  shared/lib/llm/                 # Config, caption parsing, conversation buffer, detection,
                                 # endpointing, ASR repair, prompts, clients and translation
  shared/lib/hooks/               # Config types and TanStack Query hooks
  shared/lib/query/               # Shared query client and keys
  shared/lib/meeting-history.ts   # Archive queue, exports, bounded multi-section AI analysis
  shared/lib/meeting-jobs.ts      # Durable job state and processing-tab ownership
  storage/lib/impl/               # Currently example theme storage; NOT the main settings store
  ui/                            # Shared components and design tokens
  i18n/locales/{en,vi}/           # Typed localization catalogs
 tests/e2e/                      # WebdriverIO browser tests, largely boilerplate
```

There is no `pages/offscreen`, `pages/popup`, or `packages/shared/lib/messages.ts` in the current tree. Do not implement against the old planned `IcMessage` / `IC_*` contract.

## Runtime flow and contracts

1. Toolbar click pre-captures the tab stream ID before opening the side panel. Keyboard capture follows the same user-gesture ordering.
2. The panel sends `start` with the active tab ID. The background requests a capture stream ID before storage/offscreen awaits, validates the meeting tab, creates the offscreen document, and starts tab capture and Web Speech before captions. Capture or recognition startup failures are returned to the panel.
3. `pages/content` observes Google Meet captions and sends `caption` snapshots with a stable per-DOM-block `blockId`, plus `caption-status`. It skips controls and reattaches if Meet replaces the region. Zoom and Teams are manifest targets, but their caption adapters are not implemented.
4. The offscreen document captures tab audio for remote voice activity and playback. Web Speech receives the live captured tab audio track through `recognition.start(track)`; it never requests microphone input. Speech recognition restarts on `end`.
5. Captions take precedence and stop Web Speech. A 25-second caption watchdog falls back to speech. Caption names identify speakers; tab speech transcripts are labeled `remote`.
6. Speech processing: noise gate → vocabulary repair → conversation buffer → settle/endpoint detection → target detection → provider call → suggestion broadcast. Captions bypass the noise gate: single-word updates are valid transcript data. `CaptionTracker` reconstructs rolling windows; `upsertCaption` replaces the matching block, including earlier blocks in a merged turn. Revisions update timestamps, invalidate translations even for equal-length edits, and reschedule evaluation. Do not append revised tails or gate caption deltas.
7. Providers dispatch through `packages/shared/lib/llm/llm.ts`: Anthropic, Gemini, OpenAI-compatible endpoints, and Z.ai. Use `providerBaseUrl` consistently for requests, model catalogs, and tests. Z.ai defaults to the standard API; legacy stored Zhipu configurations without `zhipuApiMode` retain Coding Plan routing with a visible warning. Never silently switch an existing key to a different entitlement/billing endpoint.

Runtime messages currently use string `type` values, with optional `target: 'offscreen'` or `panel: true` routing. Request responses generally use `{ ok, ...result }` or `{ ok: false, error }`.

- History requests: `history-list` (searchable metadata), `history-get` (meeting plus durable job state), `history-rename` (`id`, trimmed `title` of 1–200 characters; returns the updated meeting), `history-chat` (enqueue, returning a job), and `history-delete`; handled by the background. `history-job-claim`, `history-job-progress`, and `history-job-finish` require the owning processing tab and matching job ID; `history-job-cancel` cancels and closes that tab. Update all consumers if changing these contracts.
- `#history` hosts the library; `#history-worker/<meetingId>/<jobId>` runs provider fetches in a separate inactive extension tab. Do not move archive fetches back into the MV3 worker or assume an idle port keeps it alive. Jobs heartbeat every 20 seconds, deduplicate starts per meeting, and save final chat plus completion state together through the archive queue. Closed, discarded, navigated, or stale processing tabs become interrupted on reconciliation; retry is explicit, not an automatic paid replay. Browser/extension shutdown does not resume in-flight requests.
- `askMeeting` partitions the entire transcript into bounded serialized sections, extracts evidence sequentially, and reduces notes before final synthesis. Chat context is bounded separately. Never drop older transcript turns to fit a request. Partial/empty/truncated provider output must not be presented as complete notes. Per-call timeout is 120 seconds; callers can cancel and receive progress. Multiple sections incur multiple provider calls.
- Panel/config requests include `get-state`, `set-config`, `start`, `pause`, `resume`, `stop`, `panel-ready`, `force-suggest`, `translate-turn`, `list-scenarios`, `test-connection`, and `clear-context`.
- Panel listening controls use `pause` to release capture while retaining the meeting ID and conversation buffer. `resume` restarts capture on the original meeting tab without creating an archive entry or broadcasting `session-reset`. `stop` finishes the meeting; the paused panel exposes it as End session. `get-state` and idle status events include `paused`. Pause/resume state is worker-memory-only; do not promise recovery across worker/browser restarts. Keyboard `Alt+L` still uses the start/stop lifecycle.
- Transcript bubbles are selectable content with a separate Ask AI button. Keep text selection and copying free of suggestion side effects. Answer That is visible only with automatic suggestions disabled and at least one non-`me` turn.
- History uses a pencil icon beside the detail title and a trash icon on each list item, with accessible labels and tooltips. Preserve Save/Cancel for renaming, delete confirmation/error display, query cache updates, and background rejection of deletion for both listening and paused meetings. Rename through the shared archive queue to preserve concurrent transcript/chat writes; deletion cancels the associated analysis job.
- Offscreen commands include `start-capture`, `stop-capture`, `start-stt`, and `stop-stt`.
- Background events include `status`, `turn`, `interim`, `suggestion`, `source`, `warning`, and `dismiss`; check the sender and receiver for full payloads.
- Update all senders and receivers together when changing a message. A typed shared contract remains future work; do not assume one already exists.

## Settings and UI state

- `packages/shared/lib/llm/config.ts` defines `DEFAULTS`, `getConfig`, and `setConfig`. Settings are individual keys in `chrome.storage.local`, including the runtime-supplied API key.
- `packages/shared/lib/hooks/use-config.ts` defines `EarpieceConfig`; keep types, defaults, settings controls, and background config mirrors aligned.
- Prefer existing hooks in `use-config-queries.ts` for config, models, scenarios, and connection testing. Maintain query invalidation/cache updates when adding mutations.
- Live context turns, capture state, and translation cache live in worker memory. Recognized transcript turns and AI chat are persisted per meeting in `chrome.storage.local` under `earpiece.meeting.<uuid>` through `packages/shared/lib/meeting-history.ts`. The archive is independent of the rolling context buffer. History and analysis-job mutations must use the shared background queue to prevent lost updates. Job records live under `earpiece.analysis.<meetingId>`; do not store provider keys in job records. Completing/canceling old job IDs must never append stale or duplicate answers.
- Several pipeline files use `@ts-nocheck` and disabled ESLint. A passing build does not prove those files are type-safe. Avoid expanding these suppressions.

## Hard rules and known limitations

1. Run `pnpm build` as the full integration check, and before every commit. It cleans `dist`, runs workspace preparation (including TypeScript builds), and bundles the extension. Standalone `tsc --noEmit` is insufficient.
2. Manifest version comes from `chrome-extension/package.json`; keep the root version in sync when bumping. Review `pnpm update-version` before using it for workspace-wide changes.
3. Keep i18n catalogs synchronized. Search consumers before removing a key, including shared error-display keys.
4. Preserve user-gesture requirements around `tabCapture.getMediaStreamId`. Request the stream ID before storage reads, tab lookups, or offscreen creation. Capture failure must reach the panel; never silently substitute microphone input.
5. SpeechRecognition requires a DOM and stays in the offscreen document. Preserve restart behavior, live tab-track input, audio playback, and resource cleanup.
6. Chromium is the product target. Firefox scripts and manifest metadata remain from the template; do not add compatibility work without a request.
7. Content scripts and web-accessible resources must stay limited to the existing meeting origins: Google Meet, Zoom, and Teams. Never widen to `<all_urls>`.
8. Current host permissions cover Anthropic, Gemini, OpenRouter, and Z.ai. Custom OpenAI-compatible URLs need permission review; URL normalization helpers do not themselves grant host access.
9. Never commit keys, tokens, real meeting transcripts, or credential-bearing logs. API keys are supplied at runtime through Options.
10. Keyboard commands are `Alt+L` (toggle listening) and `Alt+D` (dismiss suggestion), as defined in the manifest.

## Commands and verification

```bash
pnpm install                         # Also copies env files and runs package postinstall scripts
pnpm build                           # Required full build → dist/
pnpm dev                             # Watch build; reload unpacked extension after changes
pnpm type-check                      # Supplemental workspace check
pnpm lint                            # Workspace ESLint
pnpm exec prettier --check AGENTS.md  # Check this guide
pnpm zip                             # Runs build, then writes dist-zip/ archive
pnpm e2e                             # Builds/zips, then runs WebdriverIO
pnpm module-manager                  # Interactive boilerplate module management
```

- `pnpm -F @extension/shared test` builds the package and runs Node tests for caption snapshots/revisions/rolling windows, archive writes, export escaping, quota recovery, provider dispatch, multi-section coverage/cancellation, and durable analysis job ownership/deduplication/interruption. There is no Vitest suite. `pnpm -F chrome-extension test` uses Node’s built-in test runner for offscreen track routing, restart/stop, and startup failure and pause/resume archive-preservation/retry regressions with mocked browser boundaries; it does not replace manual Chrome verification.
- For new pure logic tests, use the existing Node runner in shared or chrome-extension; wire a runner first only in packages without one. Prioritize caption deltas, buffer merging, target detection, endpointing, and provider response parsing.
- Existing E2E tests include legacy popup/template assumptions. Inspect the specs and configuration before treating them as product coverage.
- For capture/UI changes, manually load `dist/` in `chrome://extensions`, open an allowed meeting tab, and verify start/pause/resume/end, transcript selection/copy, automatic/manual suggestion controls, permissions, audio playback, captions and fallback, suggestion/dismiss, translation, and settings persistence. Check both service-worker and offscreen consoles.
- For history UI changes, verify pencil-icon title editing (Save/Cancel, blank and overlong titles, persistence), trash-icon confirmation/cancel, deleting the selected or last item, and rejection of deletion while listening or paused.
- For history analysis changes, test closing/reopening History while the processing tab remains open, cancellation/retry, browser/worker restart, stale results, long transcripts with facts at the start/middle/end, section failure and output truncation. Use synthetic transcripts and mocked providers for automated tests; do not spend user API credits without task authorization.
- Documentation-only changes need formatting and reference checks; do not claim runtime validation unless actually performed.

## Repo etiquette

- Work on `main` for small changes; use a `codex/` feature branch if touching more than three packages.
- Inspect `git status` before editing and preserve unrelated user changes.
- Use English conventional commit messages (`feat:`, `fix:`, `chore:`, `docs:`). The pre-commit hook runs lint-staged with Prettier and ESLint for staged JS/TS/JSON; Markdown needs a separate formatting check.
- Edit sources rather than generated `dist/`, package output, or ZIP archives.
- After renaming, search for old spellings in lowercase, uppercase, PascalCase, camelCase, and kebab-case where applicable.
- Postman CLI is installed and may be used for API engineering; avoid exposing runtime API keys in saved collections or command output.

## Repository skills

Project skills live in `.agents/skills/` and are available from the next turn. Read the relevant `SKILL.md` before use; install does not mean every workflow should run on every task.

| Skill                     | When to use                                                        | Source                               |
| ------------------------- | ------------------------------------------------------------------ | ------------------------------------ |
| `react-doctor`            | After React implementation changes or for a React review           | Copied from the existing local skill |
| `playwright`              | Browser UI inspection, screenshots, and interactive flow debugging | `openai/skills`, curated             |
| `security-best-practices` | Explicit JavaScript/TypeScript or React security review requests   | `openai/skills`, curated             |
| `gh-fix-ci`               | Requested diagnosis or repair of GitHub Actions PR checks          | `openai/skills`, curated             |

For the repo-local Playwright installation, use `PWCLI="$PWD/.agents/skills/playwright/scripts/playwright_cli.sh"` from the repository root instead of the skill's user-global path example. Playwright automation supplements the existing WebdriverIO suite; installing the skill does not add extension E2E coverage. Security references provide general web/React guidance, not a complete MV3 audit. GitHub workflows require an authenticated `gh` CLI when invoked.
