# Docs Scout — setup guide

## What is needed

Node (verified on v24.18.0), and — for the writer half (triage and alerts) — the `claude`,
`codex` and `agy` CLIs already installed and logged in on this Mac. No API keys: every AI
call shells out to one of those CLIs in headless mode, so it runs on subscriptions Anthony
already pays for. `writer/lib/cliPaths.mjs` probes `~/.local/bin` first (where all three
live), then the usual system locations — the same probe order as the-room's
`orchestrator/lib/cli-paths.js`, because launchd starts jobs with a near-empty PATH.

**Claude goes through the shared runner.** On this Mac every Claude call (triage, alerts,
briefs, guide updates) runs `~/Automation/bin/claude-run` from
[automation-scripts](https://github.com/lovelaceaml-hub/automation-scripts/blob/main/claude-runner/README.md)
instead of `claude` directly. The runner owns the sign-in (the long-lived token in Keychain
item `claude-unattended` when it exists, otherwise the normal `claude` login), the clean
environment, the isolation flags and the timeout. A failure is logged as `signed-out`,
`limit-reached`, `timeout` or `failed` with Claude's one-line reason, so a dead sign-in
reads as "signed-out" in `daily.log` instead of `exit 1:`. When the runner is missing
(GitHub Actions) `claude` is called directly as before. Set
`DOCS_SCOUT_CLAUDE_RUNNER=off` to skip the runner, or to a path to use another copy.

The weekly run also needs the **`gh` CLI, logged in** — the GitHub community sources
(issues, discussions, awesome lists, the `openai/codex` docs folder) go through it rather
than through raw HTTPS. That way no token is ever stored, read or logged by this repo:
`gh` holds it in the macOS keyring. It also raises GitHub's rate limit from 60 requests an
hour to 5,000, which is the difference between working and not.

```bash
gh auth status
```

If that says logged out, run `gh auth login`. Without it the four GitHub sources fail
loudly on the Sunday run and every other source carries on as normal.

There are **no npm packages** to install — no `npm install` step, no `node_modules`. That is
deliberate: this job runs unattended for years, and a dependency tree is a thing that rots.
Everything uses Node's own `fetch`, and the fact sheet, feed parsing and HTML handling are
written in this repo.

Phone alerts need **`config/notify.json`**, the one file that holds the private ntfy topic.
It is gitignored and owner-only, so a fresh clone does not have it:

```bash
cp config/notify.example.json config/notify.json
chmod 600 config/notify.json
```

Then replace the placeholder topic with the real one (Watchman's `config/notify.json` uses
the same topic). Without the file, every alert still shows the Mac banner, and the job log
gets a `docs-scout: phone push skipped: ...` line saying which file is missing. Docs Scout
used to read The Room's config for this; it no longer does.

## Running it by hand

```bash
cd ~/Projects/docs-scout
node collector/main.mjs --mode daily --dry-run
```

| Flag | What it does |
|---|---|
| `--mode daily` / `--mode weekly` | which run this is |
| `--dry-run` | print the fact sheet on screen instead of saving one |
| `--source <id>` | run one source only, for testing an adapter |
| `--reset <id>` \| `--reset all` | make a source forget everything it has reported, then stop |
| `--quiet` | no per-source progress lines |
| `--html [path]` | also write a readable web-page version of the same facts |
| `--read` | write that page and open it in the browser |

**`--dry-run` still remembers what it saw.** It does not save a fact sheet file and will not
notify, but it does record the items, because the point of a dry run here is to prove the
second run is silent. Use `--reset` when you want to genuinely start over.

## Where things live

| Path | What |
|---|---|
| `config/config.json` | which sources run, and their settings — including every traction threshold and cap, so tuning the community sources never means editing code. **No secrets, ever.** |
| `data/state/` | ETags and page hashes — how a source knows nothing changed |
| `data/ledger/` | what has already been reported — how the second run stays silent |
| `data/state/churn.json` | docs pages that change on every poll, and are muted for a fortnight |
| `data/facts/` | saved fact sheets from real (non-dry) runs |
| `digests/`, `guides/` | the things you actually read. Committed to git. |
| `data/guide-inbox/` | useful daily facts waiting for Sunday; `pending.jsonl` is not yet filed and `processed.jsonl` is the no-duplicate record. |

Everything under `data/` is gitignored and safe to delete; deleting it only causes one
noisy run.

## Running the daily writer by hand

```bash
cd ~/Projects/docs-scout
node writer/daily.mjs                # the real thing: fetch, triage, maybe alert
node writer/daily.mjs --dry-run      # same pipeline, but writes and sends nothing
node writer/daily.mjs --test-alert   # skip the pipeline; one real, clearly labelled test push
node writer/daily.mjs --quiet        # suppress progress lines
```

`--dry-run` still spends real AI calls (triage, and the double-gate if something looks
MAJOR) so you can see the true decision, but it saves and sends nothing: no seen-state, fact
sheet, guide inbox, alerts ledger, notification or heartbeat. It prints a `[DRY-RUN] would
...` line for each instead, and the 08:20 run afterwards still sees the same facts as new.
(This differs from the collector's own `--dry-run` above, which does record what it saw.)
`--test-alert` is the opposite: it skips AI and the fetch entirely and only proves
the banner/ntfy wiring itself works, which is also how to check whether the phone is
actually subscribed to the ntfy topic (see USER-MANUAL.md).

## Running the weekly writer by hand

```bash
cd ~/Projects/docs-scout
node writer/weekly.mjs               # the real Sunday job
node writer/weekly.mjs --dry-run     # preview the briefs into data/digests-preview/,
                                     #   no Word copies, no ping, no commit, and the
                                     #   week marker stays put
node writer/weekly.mjs --no-collect  # skip the fetch; write from what the week already saved
```

**`--dry-run` writes to `data/digests-preview/`, not to `digests/`.** That matters: after a
real Sunday run the week marker has already advanced, so a dry run started afterwards sees
an empty week — and if it wrote to `digests/` it would replace three delivered briefs with
"nothing new this week". A brief Anthony has already received is never overwritten by a
preview.

`--no-collect` is the fast way to iterate on the briefs themselves: the weekly fetch takes
five to six minutes, and the writing does not need it if the week's runs are already on
disk. Combine the two (`--no-collect --dry-run`) to rewrite the briefs as often as you like
without touching Drive, git or the phone.

The Sunday job also updates the five living guides before it writes the briefs. A dry run
creates guide previews in `data/guide-preview/` but never changes a guide or consumes its
inbox. A real run writes all validated guide edits together; a failed AI call or damaged anchor
leaves every guide and inbox row unchanged.

## Building a guide by hand

Two steps, and the first one is not an AI call at all.

```bash
cd ~/Projects/docs-scout
node archive/pull-docs.mjs --product claude-code       # download the whole docs corpus
node scripts/build-guide.mjs --product claude-code     # read it and write guides/claude-code.md
```

| Flag | What it does |
|---|---|
| `pull-docs --product <id>` \| `--all` | which corpus, from `config.archive.corpora` |
| `pull-docs --force` | re-fetch pages already on disk (otherwise they are reused) |
| `pull-docs --limit <n>` \| `--dry-run` | a quick look rather than a corpus |
| `build-guide --map-only` | run the reading pass and stop — fills the cache, spends no Opus |
| `build-guide --preview` | write to `data/guide-preview/`, leave `guides/` alone |
| `build-guide --chunks <n>` | only the first n chunks, for a cheap smoke test |
| `build-guide --no-resume` | ignore the cached reading pass and redo it |

**The reading pass is cached and resumable.** Each chunk's findings are written to
`data/guide-build/<product>/map-<tag>.json` as they arrive, so an interrupted run picks up
where it stopped rather than paying for the whole read again. The file name comes from the
pages that answer covers, not from its position in the run — so if the page set changes, a
resume still reuses every answer that is still about pages the guide uses, and re-reads only
what is genuinely new. Delete the folder (or pass `--no-resume`) to start over.

Timings measured 2026-07-31/08-01: Claude Code is 162 usable documentation pages plus 22
academy courses (33 Agent-SDK and admin pages are left out; see below), which is 35 chunks
and roughly 45 minutes of reading. Codex is 116 pages plus 12 courses, 9 chunks, about 12
minutes. The Opus pass that writes the guide is one call of about three minutes.

**Some pages are deliberately left out.** Anything under an `/enterprise/` or admin path —
Anthony has one personal subscription and no admin console — and anything under
`agent-sdk`, which is for people writing applications against the SDK rather than driving
the tool. The run prints how many were left out. This is not tidiness: the Claude Code docs
carry both an SDK and a CLI page for the same subjects, and reading the wrong one produced
four wrong facts in the first build, including one that would have put you in the mode that
auto-approves `rm` while telling you nothing could be modified.

**Every command in a finished guide is checked against the documentation it came from.**
Anything not appearing there verbatim is listed in
`data/guide-build/<product>/unverified-snippets.txt`, and a command with a space missing is
repaired automatically — but only when the repaired version appears in the docs, so the
check can never invent one. Placeholders the guide made up to explain a command (`codex mcp
add <name>`) stay on the list and are normal; the file says what to look for.

**Three models, in a fixed order.** Each chunk goes to Antigravity (`gemini-3.1-pro-low`)
first, then Codex Terra, then Claude Sonnet — whichever answers first wins, per chunk, so
one provider having a bad afternoon costs one retry instead of the run. `agy models` is
cached for a day in `~/Library/Caches/docs-scout/`, and models are asked for by capability
(`match:3.1+pro+low`) rather than by exact id, because Antigravity's ids change.

**Why the chunks are 180 KB.** Measured, not guessed: `agy` silently truncates a prompt
somewhere between 200 KB and 300 KB — no error, it just answers about the part it received.
Every chunk therefore ends with a short tag the model has to hand back, and an answer with
the wrong tag is thrown away rather than believed. If a chunk ever reports "it did not
receive the whole chunk", lower `guides.chunkBytes` in the config.

### How a brief knows what happened on a Tuesday

The ledger only ever hands out a fact once, so anything the daily job found is not offered
again on Sunday. Every run therefore saves a structured copy of its facts next to its fact
sheet in `data/facts/`, and the Sunday job reads back **every run since the last Sunday**,
merges them (the same item found twice becomes one), and renders one combined sheet —
`data/facts/week-YYYY-MM-DD-combined.txt`. Those are the numbers the briefs cite.

`data/state/weekly-run.json` is the marker for "last Sunday". Delete it and the next run
falls back to the previous eight days, which is the safe answer rather than the whole
history.

## Scheduling

| Job | When | Status |
|---|---|---|
| `com.anthony.docs-scout-daily` | daily 08:20 — official sources, alert or silence | **live** (Section 3) |
| `com.anthony.docs-scout-weekly` | Sunday 08:40 — everything, three briefs, one ping | **live** (Section 6) |

Both are installed at `~/Library/LaunchAgents/com.anthony.docs-scout-{daily,weekly}.plist`,
copied from `launchd/` in this repo — that copy is the source of truth; edit it here, then
re-copy and reload. Logs go to `~/Library/Logs/docs-scout/{daily,weekly}.log`. To reinstall
or pick up a plist edit:

```bash
cp launchd/com.anthony.docs-scout-weekly.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/501 ~/Library/LaunchAgents/com.anthony.docs-scout-weekly.plist
launchctl kickstart -k gui/501/com.anthony.docs-scout-weekly   # run it right now, to test
```

Every run appends one line to `~/Automation/heartbeats.jsonl` (`job: "docs-scout-daily"` or
`"docs-scout-weekly"`), and both jobs are registered in `~/Projects/watchman/config.json` —
the daily at a 30-hour expected interval, the weekly at 200 hours. If a morning or a Sunday
is missed, Watchman says so.

## Refreshing or restoring the text archive

The durable text repository is `/Users/anthony/Projects/docs-scout-archive`, with the private
remote [lovelaceaml-hub/docs-scout-archive](https://github.com/lovelaceaml-hub/docs-scout-archive).
Google Drive mirrors it at `/Users/anthony/Library/CloudStorage/GoogleDrive-<your Google account>/My Drive/Automation/Docs Scout/Text Archive/`.
Never initialize Git inside the Drive mount.

Run a complete live refresh and verification:

```bash
cd /Users/anthony/Projects/docs-scout && npm run archive
cd /Users/anthony/Projects/docs-scout && npm run archive:verify
```

`npm run archive` refreshes every indexed docs page and public Academy page, exports the
normalised text, rebuilds `/Users/anthony/Projects/docs-scout/ARCHIVE-TOC.md`, mirrors the
separate repository with `rsync`, and commits/pushes the archive repo. `archive:verify`
compares the TOC, manifest, every local hash, every Drive hash, and both full file lists.

To restore after replacing the Mac, clone the private archive beside this project, mount
Google Drive, then run the refresh. The Drive mirror is generated from the private Git repo;
it is not a second Git checkout.

## What the weekly job needs that the daily one does not

- **`git`**, and a working push. The briefs, guides and archive TOC are committed from the
  main repo; archive text is committed from its own private repo. Only those named paths are
  staged — never `git add -A`. `GIT_TERMINAL_PROMPT=0` is set,
  so a credential problem fails in seconds with a readable message instead of hanging.
- **python-docx**, for the Word copies that land in Google Drive. It is installed in the
  python.org 3.13 framework build (`/Library/Frameworks/Python.framework/Versions/3.13/bin/python3`),
  which is what `writer/lib/driveCopy.mjs` probes for first. There is no pandoc on this Mac
  and none is needed — `scripts/md-to-docx.py` handles the markdown the briefs actually use.
- **Google Drive mounted**, at `~/Library/CloudStorage/GoogleDrive-<your Google account>/My Drive/`.
  The destination folder is `output.driveFolder` in `config/config.json`. If the mount is
  missing the Word step is skipped with a note and the markdown still ships — the code checks
  that the *parent* exists before creating anything, so an unmounted Drive can never turn
  into a folder of orphaned files on the internal disk.
- **`rsync`**, provided by macOS at `/usr/bin/rsync`, mirrors only into the dedicated
  `Docs Scout/Text Archive` folder. `--delete` reconciles that controlled mirror; it never
  targets `My Drive`, `Docs Scout`, or another broad folder.
- **Video Transcriber's existing local environment**, not a new installation. Docs Scout
  calls `/Users/anthony/Projects/video-transcriber/.venv/bin/python3`, the bundled
  `imageio-ffmpeg` binary and `mlx-community/whisper-large-v3-mlx` by absolute path. There is
  no Homebrew dependency and no system ffmpeg requirement.

None of these is fatal. A failure in any of them is reported in the run's heartbeat as
`ok:false` and the briefs still exist.

## Video queue, manual watch folder and OCR

Refresh or inspect the queue without downloading anything:

```bash
cd /Users/anthony/Projects/docs-scout && npm run videos:queue
cd /Users/anthony/Projects/docs-scout && npm run videos:list
```

Download/transcribe one public queue item by its printed id:

```bash
cd /Users/anthony/Projects/docs-scout && node archive/videos.mjs --download ITEM_ID
```

The output boundary is fixed at
`/Users/anthony/Library/CloudStorage/GoogleDrive-<your Google account>/My Drive/Automation/Docs Scout/Media/`.
The validator refuses another subfolder, a broad Drive target, a symlinked boundary, a
symlinked product folder, or a symlinked final media/text file. Every existing descendant is
checked by both lexical path and real path before it is used. Public downloads never read
browser cookies, and Docs Scout has no cookie-file option. Account-authenticated content uses
only the manual Video Transcriber flow in the [User Manual](USER-MANUAL.md).

Sunday consumes at most one eligible public queue item. Failed attempts move to `retry-wait`
with 1-hour, 4-hour and 12-hour backoff; after the bounded attempts they move to
`needs-review`. To deliberately requeue one:

```bash
cd /Users/anthony/Projects/docs-scout && node archive/videos.mjs --retry ITEM_ID
```

Unreadable Whisper output also becomes `needs-review`. The downloaded media is kept, but no
Drive Markdown, private archive text, manifest row or TOC row is written.

Video Transcriber 1.7 explicitly supports `anthropic.skilljar.com` and
`academy.openai.com` without forwarding Academy cookies. The extension writes finished video
+ `.md` pairs into `Media/Manual Inbox/`. Sunday calls
the same importer as this command:

```bash
cd /Users/anthony/Projects/docs-scout && npm run videos:import
```

OCR is local macOS Vision; no AI model or network call is used:

```bash
cd /Users/anthony/Projects/docs-scout && npm run ocr -- --image /absolute/screenshot.png --product codex --title "Screenshot title" --source-url https://original-page.example
```

## Adding a source

One file in `collector/sources/`, one entry in `config/config.json`. The contract is
`collector/sources/INTERFACE.md`. Add them **one at a time**, and dry-run each one on its
own before moving to the next:

```bash
node collector/main.mjs --mode daily --source my-new-source --dry-run
```

A source with a config entry but no file is reported as a failure rather than skipped, so a
typo cannot quietly turn a source off. A test asserts both directions — every config entry
has a file, every file has an entry.

**Some sources hold a list rather than a single target.** `ai-news-feeds` holds a dozen
feeds, `ai-news-pages` three listing pages, `release-notes` three dated pages, `reddit` its
subreddits, `hn-algolia` its search phrases. Adding one of those is a config edit and no new
file. Each entry can carry its own `modes`, its own cap, and `enabled: false` to switch just
that one off — the surrounding source keeps working.

**Turning the AI-news volume down.** Every dial is in config, none of it is code:

| What reads long | The dial |
|---|---|
| Too many items from one publisher | `sources.ai-news-feeds.feeds[].maxItems` |
| A publisher you stop caring about | that feed's `enabled: false` |
| Hacker News noise | `sources.hn-algolia.queries[].thresholds` (`minScore` / `minComments`) |
| A subreddit that is mostly memes | `sources.reddit.subs[].maxPerSub`, or `enabled: false` |
| A daily publisher you would rather see on Sunday | move it to `"modes": ["weekly"]` |

## Running the tests

The full suite (`npm test`) needs Anthony's explicit approval for that run (rule of
2026-10-17 in `AGENTS.md`). For a change, run only the test files that cover it, for example:

```bash
cd ~/Projects/docs-scout && node --test tests/guide-update.test.mjs
```

No test touches the network or a model: every AI/CLI/curl/osascript/Vision boundary is
dependency-injected, so a test never spends a real model call or fires a real
notification. Live behavior against the real CLIs is checked by hand (see
`writer/daily.mjs --dry-run` / `--test-alert` above), not by the test suite.

## Cloud (GitHub Actions)

The daily alert check and the Sunday briefs can run in GitHub Actions on Anthony's Claude subscription (no API key). The media leg (yt-dlp, mlx-whisper, Apple Vision OCR) and the Google Drive copies stay on the Mac.

**Workflows** (`.github/workflows/`):

- `daily.yml`: 15:20 UTC every day (08:20 PDT, 07:20 PST). Collector, triage, alert gate, alert.
- `weekly.yml`: 15:40 UTC Sundays (08:40 PDT, 07:40 PST). Briefs, guide updates, text archive refresh.
- `test.yml`: a syntax check on every push to main and every pull request. The full `npm test` runs only from a manual run with `full_suite_approved` ticked, and only when Anthony asked for it.

**Timers are off by default.** The daily and weekly crons skip unless the repository variable `SCOUT_SCHEDULE` is `on` (Settings, Secrets and variables, Actions, Variables). Manual runs (Actions, Run workflow) always work. Until the `scout-state` branch is seeded (below), every run stops at the state step.

Both jobs end with an ops heartbeat (`scripts/ops-beat.mjs`, jobs `docs-scout-daily` and `docs-scout-weekly`, host `gha`). Without `OPS_BEAT_URL` and `OPS_TOKEN_CLOUD` the beat step prints one line and does nothing.

**What is different in the cloud** (`DOCS_SCOUT_PROFILE=ci`, which merges `config/profiles/ci.json` over `config/config.json`):

- No Word copies to Drive and no Drive text mirror: the committed Markdown and the private docs-scout-archive repository are the copies.
- No media leg (`archive.media.enabled` is false).
- Only Claude runs (`DOCS_SCOUT_PROVIDERS=claude`); `claude -p` signs in with `CLAUDE_CODE_OAUTH_TOKEN`, the only credential `buildChildEnv()` lets through.
- Phone pings go through the ops notify relay (`OPS_NOTIFY_URL`, or `OPS_BEAT_URL` with `/beat` replaced by `/notify`, plus `OPS_TOKEN_CLOUD`), so the ntfy topic is never in GitHub. `DOCS_SCOUT_NTFY_TOPIC` is an optional fallback only.
- Run state lives on the `scout-state` branch, checked out at `data/` by `scripts/ci/state.sh` (state, ledger, guide inbox, 30 days of facts). The docs corpus is kept in the Actions cache.

**Modes** (repository variable `SCOUT_MODE`, or the `mode` input when run by hand; default `shadow`):

- `shadow`: the parallel week. No pings at all, Sunday briefs go to `ci/digests/`, guide edits are computed but not written, the archive is left to the Mac, and only `ci/` is committed.
- `live`: the real thing. Briefs to `digests/`, guide edits committed, archive refreshed into docs-scout-archive (needs the `ARCHIVE_PUSH_TOKEN` secret), pings sent.

**Secrets** (Settings, Secrets and variables, Actions): `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token` on the Mac), `OPS_BEAT_URL`, `OPS_TOKEN_CLOUD`, optional `OPS_NOTIFY_URL`, `ARCHIVE_PUSH_TOKEN` (fine-grained token, Contents read and write on docs-scout-archive only; live mode), optional `DOCS_SCOUT_NTFY_TOPIC`.

**Seeding the state** (once, before the first cloud run, from the Mac checkout): `bash scripts/ci/seed-state-from-mac.sh` shows what it would push; `--push` creates `scout-state`. It reads `data/` and never changes it. A run with no `scout-state` branch stops with a clear message instead of treating every source as new.

**Paths**: `config/config.json` uses `${HOME}` and `${PROJECTS_ROOT}` (default `$HOME/Projects`), expanded by `collector/lib/config.mjs`, so the Mac resolves exactly the same folders as before.
