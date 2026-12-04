# Docs Scout: Handoff

## December 4, 2026 source refresh

- The Claude Code changelog now parses its current Markdown version headings and release dates as well as the older MDX `<Update>` blocks.
- The Supabase OpenAPI JSON schema and OAuth-protected MCP endpoint are excluded from the Markdown page poller. The Codex for OSS community page is HTML and is excluded from the Codex Markdown body poller. Codex Manual remains tracked because it is valid Markdown served as `application/octet-stream`, which is allowed only for that exact URL and only when the body has Markdown structure.
- Reddit's public RSS feeds were retired on November 13, 2026, with no replacement for unmoderated community feeds. The configured Reddit source is disabled. Its adapter and tests remain for historical reference.
- Verify with `node --test tests/sources.test.mjs tests/watchers.test.mjs`, `npm run weekly:dry`, and a single scheduled weekly run when checking the full writer and heartbeat.

## November 4, 2026 (follow-up refactors, Drive floor, archive remote check)

### What Changed

1. **Shared code.** `writer/lib/jobRunner.mjs` (entry block and fact-sheet save for daily and weekly), `writer/lib/exec.mjs` (execFileP), `collector/lib/text.mjs` (clip), `writer/lib/text.mjs` (clean). No change in what the jobs write or print.
2. **`scripts/build-guide.mjs` split** into `scripts/build-guide/` (common, surfaces, prompts, candidates, citations). The main file is 361 lines and re-exports the same 29 names.
3. **Drive floor.** A drop of up to `maxDelete` entries (default 50) is now allowed and becomes the new floor. A bigger drop is still refused; to accept one on purpose run `npm run archive -- --accept-drive-shrink` once.
4. **Archive remote check.** Before committing to the archive checkout, its `origin` must be `lovelaceaml-hub/docs-scout-archive` (from `repositoryWeb`). A different checkout is refused without adding anything.
5. **Proposal, not built:** a media-only Sunday run on the Mac, and the archive-deletions issue: [docs/reviews/2026-11-04-media-only-proposal.md](reviews/2026-11-04-media-only-proposal.md).

### Worth knowing

- If the Mac's docs-scout-archive checkout uses an unusual remote (an ssh host alias, for example), the remote check will refuse the archive commit and the weekly heartbeat goes red with "archive remote check failed". Fix by pointing `origin` at github.com.

## November 3, 2026 (review, cloud timers off, four small fixes)

Full review: [docs/reviews/2026-11-03-review.md](reviews/2026-11-03-review.md). Draft pull request, not merged.

### What Changed

1. **Workflows follow the 2026-10-17 testing rule.** The workflow part of the open pull request 4 never reached main, so `test.yml` and both cloud jobs still ran `npm test` automatically. Now they run a syntax check, and the full suite only on a manual run with `full_suite_approved`.
2. **Cloud timers are off until Anthony turns them on.** Every cloud run since Oct 6 failed within seconds because the `scout-state` branch was never seeded. The daily and weekly crons now skip unless the repository variable `SCOUT_SCHEDULE` is `on`. Manual runs are unchanged.
3. **Bug fixes:** Codex docs watcher no longer drops changes past its per-run limit; a failed guide update restores each `.map.json` with its guide; the collector command line exits 1 when every source fails to load; `build-guide.mjs` and `pull-docs.mjs` start correctly from a path with a space.
4. **Cloud-ready:** the Supabase YouTube fallback looks for yt-dlp and deno on PATH when the Mac paths are missing. The Mac paths still win.
5. **Later the same night, Anthony widened the task to making the changes:** capped sources keep their overflow for the next run; one fact per key per run; a corrupt sidecar falls back to its sheet; weekly exits 1 on a failed push; path-limited commits; the Drive fallback no longer names the account; Word copy italic fixes; cloud jobs on the Pacific clock with a pinned CLI and newer actions. Agent files were left alone (proposed wording is in the review).
6. **Docs:** Drive path is `My Drive/Automation/Docs Scout`; test instructions follow the approval rule; the Google account name is out of README, Setup Guide and User Manual. AGENTS.md and CLAUDE.md now exist (the Oct 1 note below is out of date).

### Verification

- `node --check` on every changed file. `node --test` on `tests/community.test.mjs`, `tests/guide-update.test.mjs` and `tests/watchers.test.mjs`: 62 pass, 0 fail. The new tests fail on the old code.
- Full suite not run (needs Anthony's approval). No live run, no Mac checks.

## October 14, 2026 (weekly heartbeat red for 10 runs: four causes fixed)

### What Changed

Watchman reported the last 10 `docs-scout-weekly` heartbeats as `ok:false`. Watchman (updated Oct 14) now alerts after two red weeklies in a row, so this had to be fixed. Causes, in order of how long they lasted:

1. **X timeline mirrors dead (`config/config.json`).** `x-timeline` failed in every weekly in weekly.log since Aug 23, except Sept 6 (that one failed on the Drive mirror): xcancel.com answers HTTP 451 and nitter.poast.org no longer connects. One failed source is enough to make the heartbeat red. The mirrors are now `nitter.tiekoetter.com` (returns readable posts, checked Oct 14), then xcancel as a fallback. nitter.net answers but serves no posts, so it was not added.
2. **Mac checkout diverged from GitHub.** PR #3 (GitHub Actions, merged Oct 6) landed on GitHub while the Mac committed the Oct 11 briefs. The Oct 11 push was rejected. The Mac's commit was rebased onto GitHub's main (no conflicts, `npm test` 425/425) and pushed. Nothing was lost. The code from #3 already rebases once and retries a rejected push.
3. **YouTube channel feeds down (`collector/sources/supabase-youtube.mjs`).** Since early October, youtube.com/feeds/videos.xml answers 404 for every channel, on and off. Many projects reported this; it is YouTube's problem, not the channel id. On a status, network or timeout failure, the source now lists the channel's /videos tab with the archive's yt-dlp (`--flat-playlist`, about 1 to 25 seconds). It fetches description and date only for videos the ledger has not reported. Keys and URLs match the feed, so nothing is reported twice. A wrong-type 200 still fails loudly. Without yt-dlp (the CI profile), the feed error is thrown as before. 3 new tests.
4. **Transcription broken by PR #3 (`archive/transcribe.mjs`).** #3 put the `loadConfig` import inside the embedded `PYTHON_HELPER` string, so every transcription since Oct 6 failed with a Python SyntaxError. The Oct 14 run moved the "Skills barely helped AI agents" video to needs-review because of it. The import is back with the module's imports. A new test parses the helper as Python, and that test fails on the old code. That queue item was put back to `queued` (its downloaded media is kept and reused).

Not a code problem, but it hit the same run: the Mac's Claude CLI sign-in died at 2026-10-14 23:49Z. The ai-usage-dashboard refresh job timed out mid-refresh, and the saved credentials were left with no refresh token. Every `claude -p` failed with "OAuth session expired and could not be refreshed", so the first Oct 14 run shipped raw-list briefs. Anthony signed the CLI back in the same evening.

Earlier notes about yt-dlp lacking a JavaScript runtime and the Drive `archive-manifest.json` deadlock are already handled: `--js-runtimes deno` and the Sept 30 placeholder-safe Drive replace. The Oct 11 403 on one video was transient: the same download succeeded by hand on Oct 14.

### Verification

- `npm test`: 429 pass, 0 fail (4 new).
- x-timeline run in isolation against each mirror: tiekoetter 3 posts, nitter.net "no readable posts", xcancel HTTP 451.
- supabase-youtube fallback run live against the real channel with the feed forced to 404: 15 videos, newest with full description and date.
- Weekly job run twice through its LaunchAgent (`launchctl kickstart`). Run 1 (Oct 14, 17:38 PT) had x-timeline green, but supabase-youtube failed before the fallback existed, and the write-ups fell back (CLI signed out). For run 2, `data/state/weekly-run.json` was set back to `2026-10-11T15:40:05.486Z`, so it rebuilt the whole week. The 2026-10-15 briefs (256 facts) were rewritten with real AI write-ups, replacing run 1's raw lists. Heartbeat `2026-10-14 18:19:27` `ok:true` ("256 fact(s) this week -> AI Tools 146 · Web Stack 67 · AI News 43"). Every source was green, no brief fell back, the archive and briefs commits pushed, and the requeued video transcribed (queue status `complete`). Afterwards `git status` was even with origin/main.

### Worth knowing

- The weekly cursor now sits at the proof run, so Sunday Oct 18's briefs cover Oct 15 to 18 only. The 2026-10-15 briefs hold Oct 11 to 15.
- In the Oct 15 Web Stack brief the model wrote its own section heading dated "October 19, 2026". The header line above it is right. The prompt does not give the model the date; worth a look if it repeats.
- Nitter mirrors keep dying. If x-timeline goes red again, test candidates with the same isolated call and update `mirrors`, or set `"enabled": false`.

## October 1, 2026 (own phone-alert config, no longer reads The Room)

### What Changed

1. **Phone push topic now lives in Docs Scout (`notify.mjs`, `config/notify.example.json`, `.gitignore`)**
   - Cause: the 2026-10-01 git cleanup audit found `notify.mjs` read the ntfy topic at runtime from `~/Projects/the-room/config/config.json`. The Room has been mothballed since 2026-08-16 and may be archived (moved to `~/Projects/Archive/the-room`), which would have silently turned off phone alerts for both loaded LaunchAgents (`com.anthony.docs-scout-daily`, `com.anthony.docs-scout-weekly`), leaving only the Mac banner.
   - Docs Scout now reads its own `config/notify.json` (same `{ "ntfy": { enabled, server, topic } }` shape as Watchman's `config/notify.json`). It is gitignored and `chmod 600`; `config/notify.example.json` is the committed template with a placeholder topic. The live checkout's copy was made from The Room's file on 2026-10-01 (same topic as Watchman's), and the topic was never printed.
   - No fallback to The Room or any other project, same choice Watchman made. A missing, unreadable, malformed or topic-less file still degrades to banner only, but now writes one `docs-scout: phone push skipped: ...` line to stderr (the job log) naming the file and how to fix it. The JSON parser's message is never passed on, because newer Node quotes part of the file in it. `"enabled": false` stays silent as a deliberate off switch.
   - The option is renamed `roomConfigPath` to `notifyConfigPath`. `--test-alert`, `config/config.json`'s comment, SETUP-GUIDE and USER-MANUAL now point at `config/notify.json`.
   - The only remaining mentions of the-room in code are two comments (`writer/ai.mjs`, `writer/lib/cliPaths.mjs`) that cite it as history; nothing reads its files. Archiving The Room no longer affects Docs Scout. Whether to archive it is Anthony's decision.

### Verification

- `npm test`: 400 pass, 0 fail (4 new in `tests/notify.test.mjs`: clear missing-file warning; warning never contains the topic even for broken JSON around it; banner-only with no curl call when the file is missing; default path is this repo's `config/notify.json`, it is in `.gitignore`, and the template holds only the placeholder). No warning text leaks into the test run's output.
- Against the real `config/notify.json`, with a stand-in for curl (nothing sent): enabled, topic present, no warnings, and the push URL is identical to the one built from The Room's config before the change.
- `git check-ignore` confirms `config/notify.json` is ignored; it never appeared in `git status`.

### Not done

- This repo has no top-level `AGENTS.md` (the per-repo contract the project-lifecycle skill expects) or `CLAUDE.md`. Recorded here as a gap; not created in this change.

## September 30, 2026 (daily --dry-run made side-effect free)

### What Changed

1. **`node writer/daily.mjs --dry-run` writes and sends nothing (`writer/daily.mjs`, `collector/main.mjs`)**
   - Cause: `runDaily` called `collectAll` without the dry-run flag, so the collector saved the seen-ledger, per-source state and churn as usual, while the dry run skipped the fact sheet and its `.json` sidecar. The day's facts were marked seen but saved nowhere, so the real run that day found nothing new and Sunday's briefs never got them.
   - `collectAll` now takes `dryRun`: it still reads state, ledger and churn, but saves none of them. `runDaily` passes it through. A dry run now skips the seen-state, fact sheet, sidecar, guide inbox, alerts ledger, notification and heartbeat, and prints a `[DRY-RUN] would ...` line for each instead. Triage, the double gate and alert prose still run (real model calls), so the output shows what the real run would decide.
   - `stateStore` and `ledgerStore` now create their folders on first write instead of when opened, so a dry run on a fresh data folder leaves nothing behind.
   - Not changed: the collector's own `node collector/main.mjs --dry-run` (and `npm run daily:dry` / `weekly:dry`, which call it) still records what it saw on purpose (see that file's header), so it still uses up that run's facts without saving them for Sunday. `writer/weekly.mjs --dry-run` also consumes the ledger, but it saves its sidecar, so those facts still reach the briefs.

### Verification

- `npm test`: 396 pass, 0 fail (2 new). The two new tests in `tests/daily.test.mjs` run the real `collectAll` over a temp data folder with a stand-in source. One proves a dry run leaves every file under the data folder byte- and mtime-identical (no heartbeat or notify calls) and that the real run afterwards still finds the fact and saves it where Sunday reads it. The other proves a dry run on an empty data folder creates nothing. With the old `collect` call put back, the first test fails.

### Known issue (external, not fixed)

- **Weekly `x-timeline` source fails, keeping the `docs-scout-weekly` heartbeat red.** Both configured Nitter mirrors are unreachable: `https://xcancel.com` answers HTTP 451 and `https://nitter.poast.org` gives no connection (seen Sept 30). With no mirror answering, the source reports a failure, and `runWeekly` sets the heartbeat `ok:false` whenever any source failed. This is outside the repo; nothing was changed. Options when someone picks it up: add a working Nitter mirror to `config.sources["x-timeline"].mirrors`, or disable the source (`"enabled": false`) if X coverage is not worth a red heartbeat.

## September 30, 2026 (daily triage timeouts, weekly Drive mirror and video leg)

### What Changed

1. **Daily triage runs in chunks (`writer/triage.mjs`, `config/config.json`)**
   - Cause: on Sept 29 (58 facts) and Sept 30 (78 facts) one `claude -p` call over the whole sheet timed out at 120s on haiku and again on sonnet, so triage fell back and the alert path was off. Haiku in this CLI thinks by default (`--output-format json` showed 3,395 of 3,462 output tokens were thinking for a 3-fact prompt), so latency is large and varies; 78 facts took 85s even off-peak.
   - Facts now go out in chunks of `ai.triage.batchSize` (25), one call and one timeout (now 180s) per chunk, merged back in sheet order. A chunk that fails on both models falls back for its own facts only. If both models fail to *run* on a chunk, later chunks skip the model so a bad morning costs one chunk of timeouts, not four.

2. **Drive mirror no longer reads placeholders (`archive/sync-drive.mjs`)**
   - Cause: 461 of 464 mirror files were cloud-only (`ls -lO`: `compressed,dataless`). macOS `/usr/bin/rsync` is openrsync, whose receiver `mmap()`s the existing destination file of anything it updates, `--whole-file` or not; `--ignore-times` made that every file. The mmap of a dataless file fails with EDEADLK and aborts the run, so the Sept 22 fix did not work (Sept 27 failed the same way). Every weekly since Sept 6 failed here, and because it throws before the archive commit, docs-scout-archive has not committed since Aug 30.
   - Out-of-date files whose Drive copy exists are now replaced first by temp file + rename (the old copy is never opened), carrying the source mtime. `--ignore-times` is dropped, so rsync's size+mtime check skips unchanged placeholders. That is safe because export-text writes a file only when its content changes. rsync still handles new files, deletions (floor and `--max-delete` unchanged) and metadata. The TOC copy uses the same replace.

3. **yt-dlp format (`archive/videos.mjs`)**: `best[ext=mp4]/best` matches only pre-muxed files, which YouTube no longer offers for either queued Supabase video ("Requested format is not available"). Now `--format "bv*+ba/b" --format-sort "res:1080,ext:mp4:m4a" --merge-output-format mp4` (merged by the configured ffmpeg). yt-dlp 2026.08.19 is the newest release, so it was not updated.

4. **weekly.log**: the final stdout line now carries a compact archive summary instead of every pulled page, the manifest (twice) and the TOC body (~927KB to ~1.8KB per run).

### Verification

- `npm test`: 394 pass, 0 fail (7 new tests).
- Live triage (real `claude -p`, no notify) on the saved Sept 29 and Sept 30 sheets: all facts classified by haiku, line numbers correct, 4 chunks at 44-77s each (Sept 30) and 3 at 59-67s (Sept 29).
- Live Drive sync step in isolation: 292 placeholders replaced, 62 new files, 0 deletions, no error; a second run was a no-op with 171 placeholders still present. `node archive/verify.mjs`: `{"ok":true,"checked":521,"failures":[]}`.
- yt-dlp: the old selector reproduces the error on both queued videos; the new one selects 1080p + original-language audio. A real download to a scratch folder merged to mp4 (video + AAC) with the configured ffmpeg.

### Not changed, worth knowing

- `node writer/daily.mjs --dry-run` is not side-effect free: `collectAll` records the ledger regardless, and dry-run skips the facts sidecar, so that day's facts are consumed and never reach Sunday's brief. (Fixed later the same day; see the entry above.)
- The weekly heartbeat stays red while `x-timeline` fails: both mirrors were down on Sept 30 (xcancel HTTP 451, nitter.poast.org no connection).
- The Drive floor refuses any drop in entry count, so a week where more pages are removed upstream than added will block the mirror until `data/state/drive-sync.json` is reset.
- `runCodex`'s default model `gpt-5.6-sol` is never used (the only caller, `scripts/build-guide.mjs`, passes `gpt-5.6-terra` from config).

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
