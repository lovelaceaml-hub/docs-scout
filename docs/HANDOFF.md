# Docs Scout: Handoff

## September 22, 2026 (Lane B, Unit B2: Drive Mirror and Video Leg)

### What Changed

1. **Drive mirror rsync reliability and safety floor (`archive/sync-drive.mjs`)**
   - Added `--whole-file` and `--ignore-times` to the rsync argument list. `--whole-file` is the load-bearing flag that disables the delta algorithm and stops openrsync from attempting to memory-map or read existing Google Drive placeholder files as delta comparison bases, fixing the `mmap: Resource deadlock avoided` failure.
   - Added `--ignore-times` to stop a file size and mtime quick-check from skipping a file that needs re-sending. Neither flag alone is sufficient. Effectiveness against real Drive placeholders is unverified until the first live weekly run because no test can create a real evicted file.
   - Added safety floor checks: rsync refuses to sync if the source archive is empty, or if the source archive entry count drops below the previous successful run count recorded in `data/state/drive-sync.json`.
   - Added `--max-delete=50` (configurable via `config.archive.maxDelete`) to guard against accidental massive deletions on the Drive mirror.
   - Atomic state file management ensures corrupted or unparseable state files default safely to empty rather than crashing.

2. **JavaScript runtime for yt-dlp in video leg (`archive/videos.mjs`)**
   - Added `resolveDenoRuntime` to pass `--js-runtimes deno` by default to yt-dlp, fixing the YouTube HTTP 403 failure.
   - If `deno` is not found on PATH, it falls back to the absolute path string `deno:/opt/homebrew/bin/deno`.
   - Added genuinely one-shot `requeueJsRuntimeFailures` function that runs on queue refresh. Any public item previously marked `needs-review` or `needs-manual` with a recorded last error matching HTTP 403 or JavaScript runtime missing signatures is reset to `status: "queued"`, `attempts: 0`, and stamped with `jsRuntimeRequeuedAt`. Items already carrying `jsRuntimeRequeuedAt` are excluded so that repeated failures (such as permanent 403s on removed or region-locked videos) do not enter an infinite requeue loop or starve the queue.
   - Extracted exported helper `isTerminalStatus` to deduplicate terminal-state checks across `archive/videos.mjs` and `archive/refresh.mjs`.
   - On successful video download and registration, the failure attempt counter is reset to 0. Manual retries (`--retry`) also reset attempts to 0.

3. **Terminal video aggregate signal and heartbeat reporting (`archive/refresh.mjs`, `writer/weekly.mjs`)**
   - Reused the existing four-attempt terminal state (`needs-review` / `needs-manual`) in `archive/videos.mjs` via `isTerminalStatus`.
   - Updated `archive/refresh.mjs` so a single long-standing terminal video stays quiet and does not cause the weekly refresh to report `ok: false`.
   - Added aggregate failure protection: if the count of terminal items increases during a run, or if more than one item is terminal in the queue, `refreshTextArchive` flags `ok: false` to alert on systemic or spreading failures.
   - The count of terminal videos is carried into the weekly heartbeat detail as a number (for example `; 1 video(s) need review`).

### Verification

- Ran full repo test suite via `node --test 'tests/*.test.mjs'`: all 385 tests pass cleanly with 0 failures.
- Tests cover:
  - `--whole-file`, `--ignore-times`, `--max-delete` in rsync argument list
  - Refusal to sync when source archive is empty or entry count drops
  - Resilience against unparseable state files
  - Deno resolution on PATH and fallback to `/opt/homebrew/bin/deno`
  - Reset of attempt counter to 0 on success
  - Idempotent and genuinely one-shot requeue of 403 / JS runtime failure items (sweep -> fail -> sweep does not requeue)
  - Unified `isTerminalStatus` helper across row objects and status strings
  - Single long-standing terminal item staying quiet (`ok: true`)
  - Increased terminal count or multiple terminal items setting `ok: false`
