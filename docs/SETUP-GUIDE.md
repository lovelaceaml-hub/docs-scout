# Docs Scout — setup guide

## What is needed

Node (verified on v24.18.0), and — for the writer half (triage and alerts) — the `claude`,
`codex` and `agy` CLIs already installed and logged in on this Mac. No API keys: every AI
call shells out to one of those CLIs in headless mode, so it runs on subscriptions Anthony
already pays for. `writer/lib/cliPaths.mjs` probes `~/.local/bin` first (where all three
live), then the usual system locations — the same probe order as the-room's
`orchestrator/lib/cli-paths.js`, because launchd starts jobs with a near-empty PATH.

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

Everything under `data/` is gitignored and safe to delete; deleting it only causes one
noisy run.

## Running the daily writer by hand

```bash
cd ~/Projects/docs-scout
node writer/daily.mjs                # the real thing: fetch, triage, maybe alert
node writer/daily.mjs --dry-run      # same pipeline, but never notifies or touches the ledger
node writer/daily.mjs --test-alert   # skip the pipeline; one real, clearly labelled test push
node writer/daily.mjs --quiet        # suppress progress lines
```

`--dry-run` still spends real AI calls (triage, and the double-gate if something looks
MAJOR) so you can see the true decision — it only skips the notification and the alerts
ledger. `--test-alert` is the opposite: it skips AI and the fetch entirely and only proves
the banner/ntfy wiring itself works, which is also how to check whether the phone is
actually subscribed to the ntfy topic (see USER-MANUAL.md).

## Scheduling

Both launchd jobs, once both exist:

| Job | When | Status |
|---|---|---|
| `com.anthony.docs-scout-daily` | daily 08:20 — official sources, alert or silence | **live** (Section 3) |
| `com.anthony.docs-scout-weekly` | Sunday 08:40 — everything, three briefs, one ping | not built yet (Section 6) |

The daily job is installed at `~/Library/LaunchAgents/com.anthony.docs-scout-daily.plist`
(copied from `launchd/` in this repo — that copy is the source of truth; edit it here, then
re-copy and reload). Logs go to `~/Library/Logs/docs-scout/daily.log`. To reinstall or pick
up a plist edit:

```bash
cp launchd/com.anthony.docs-scout-daily.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/501 ~/Library/LaunchAgents/com.anthony.docs-scout-daily.plist
launchctl kickstart -k gui/501/com.anthony.docs-scout-daily   # run it right now, to test
```

Every run appends one line to `~/Automation/heartbeats.jsonl` (`job: "docs-scout-daily"`),
and the job is registered in `~/Projects/watchman/config.json` at a 30-hour expected
interval — if a morning is missed, Watchman says so.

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

```bash
cd ~/Projects/docs-scout && npm test
```

159 tests, no network and no subprocess — every AI/CLI/curl/osascript boundary is
dependency-injected, so `npm test` never spends a real model call or fires a real
notification. Live behavior against the real CLIs is checked by hand (see
`writer/daily.mjs --dry-run` / `--test-alert` above), not by the test suite.
