# Shared Package

This package contains code shared with other packages.
To use the code in the package, you need to add the following to the package.json file.

```json
{
  "dependencies": {
    "@extension/shared": "workspace:*"
  }
}
```

## Meeting archive mutations

`lib/meeting-history.ts` provides local meeting persistence, exports, and bounded
provider analysis. Runtime UI requests go through the background worker; all archive
mutations share `mutateMeetingData` so title edits, transcript revisions, and AI chat
writes cannot overwrite each other.

- `renameMeeting(id, title)` trims and validates a 1–200 character title, reads the
  latest meeting inside the queue, and returns the updated persisted record. It
  preserves transcript turns, chat, and timestamps.
- `deleteMeeting(id)` removes the archive record through the queue. The background
  `history-delete` handler also rejects active or paused meetings, cancels their
  analysis job, and removes the job record. UI consumers should use that handler.
- Pausing capture retains the existing meeting ID and rolling context in worker
  memory. Resume does not call `createMeeting`; ending the session calls
  `finishMeeting`. Persisted transcripts survive restarts, but pause/resume state
  does not.

Run `pnpm -F @extension/shared test` for archive mutation regressions, including
concurrent rename/transcript/chat writes and title validation. Capture lifecycle
regressions live in `chrome-extension/tests/background.test.cjs` and run with
`pnpm -F chrome-extension test`.
