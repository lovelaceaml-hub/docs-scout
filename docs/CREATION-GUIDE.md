# Docs Scout — creation guide

The approved plan lives at `~/.claude/plans/i-want-you-to-cozy-journal.md` and is the
authority on what gets built. This file records how the parts that exist actually work.

## The shape: two halves that do not touch

```
collector (no AI)                     writer (AI)
  fetch → diff → dedupe          →      triage → alerts → briefs → guide updates
        ↓                                        ↑
   numbered fact sheet  ──────────────────────────
```

The collector never summarises, never judges importance, and never calls a model. It emits
a numbered plain-text fact sheet. The writer half may state **only** what a numbered line
says, and cites the number. A claim that cannot cite a line is a hallucination by
definition, and the writer post-checks for it.

This is copied from the daily-brief system, which has run for months on the same rule. The
value is that when a brief says something surprising, there is a file that either backs it
up or does not.

## Language choice

Node ESM, `.mjs`, **zero dependencies**.

- Native `fetch` works on this Mac (proven by `church-data-backup`).
- Python was rejected: HTTPS from Python here fails with `CERTIFICATE_VERIFY_FAILED`
  because there is no CA bundle wired up — the Watchman shells out to `curl` for exactly
  this reason. A network-heavy project should not start on that footing.
- `curl` via `child_process` will still be used for the ntfy push (section 3), and `gh api`
  for authenticated GitHub queries (section 4).

## `collector/lib/`

| File | What it owns |
|---|---|
| `http.mjs` | the only way this project talks to the network |
| `xml.mjs` | nesting-aware tag walking + entity decoding, no parser dependency |
| `feeds.mjs` | Atom and RSS collapsed to one item shape |
| `scrape.mjs` | HTML → readable text, keeping headings and lists |
| `state.mjs` | per-source ETags, hashes, cursors |
| `ledger.mjs` | what has already been reported |
| `factsheet.mjs` | the numbered plain-text output |
| `docsindex.mjs` | reading an `llms.txt` index (section 2) |
| `mdpage.mjs` | normalising a markdown docs page and diffing it by section (section 2) |
| `catalog.mjs` | pulling a course list out of an HTML listing page (section 2) |
| `churn.mjs` | muting pages that change on every poll (section 2) |

### Three rules inside `http.mjs`

1. **Never trust HTTP 200.** Every call declares `expect: "xml" | "markdown" | "html" | …`
   and a wrong content-type is a hard failure, never a document to parse. This is not
   defensive theatre — a large share of the URLs surveyed for this project answer 200 with
   an HTML error page where markdown or RSS was advertised (`lmstudio.ai/feed.xml`,
   `docs.claude.com/en/release-notes/claude-code.md`, `stability.ai/news/rss.xml`).
2. **Conditional GET.** ETag and Last-Modified. The Vercel feed is 3 MB; polling it daily
   without this would be rude and slow. It answers 304 correctly.
3. **Retry with backoff**, honouring `Retry-After`, plus treating an empty 200 as a
   retryable failure — Reddit (section 4) does that under load.

### Dedupe lives in the runner, not in adapters

An adapter returns everything the source currently offers. `main.mjs` asks the ledger what
is new. This matters for testing: `--reset <source>` followed by a re-run reproduces the
same output exactly, which would be impossible if adapters filtered against their own
memory.

Adapters get `ctx.isNew(key)` as an **advisory** — the Supabase adapter uses it to avoid
spending a follow-up page fetch on an item that is about to be discarded — but they must
still return the full list.

## The five sources in section 1

| Source | Shape | The catch |
|---|---|---|
| `vercel-changelog` | Atom, full xhtml bodies | none — the easiest source in the project |
| `codex-changelog` | RSS, full markdown in `content:encoded` | 308-redirects to `learn.chatgpt.com`; we follow rather than hard-code, and log when the target changes |
| `claude-code-changelog` | a markdown docs page | not a feed — versions are `<Update label="2.1.219" …>` blocks. No conditional GET: the page returns `last-modified: now` on every request, so a body hash is the honest test |
| `github-releases` | Atom per repo | the prerelease filter is the whole point — `openai/codex` ships far more alphas than releases |
| `supabase-changelog` | RSS, titles and links only | follows each link to the page's `.md` twin for the real text; `<article class="prose">` is the fallback |

### Why `github-releases` filters twice

An unconditional prerelease pattern runs first, so a repo added later with no configuration
still cannot leak an alpha into a brief. An optional per-repo `tagPattern` then keeps stable
semver only, which also drops sibling tags that share a monorepo's release feed
(`rusty-v8-v150.4.0` appears in `openai/codex`'s feed). Against the live feed on
2026-07-31: 20 entries seen, 11 kept, 9 filtered.

## The six sources in section 2

| Source | Shape | The catch |
|---|---|---|
| `docs-pages` | four `llms.txt` indexes → per-page markdown | see below — this is the substantial one |
| `anthropic-academy` | Skilljar catalogue page | a bad slug wears the catalogue shell's `<title>`; the page is 1.2MB, so weekly with a rotating re-check |
| `vercel-academy` | HTML listing | the one Vercel page with **no** `.md` twin — `vercel.com/academy.md` answers 200 with 480KB of HTML |
| `openai-academy` | three overlapping HTML listings | anchor text is "Livestream · Builders", not a title; the real name is `og:title` on the item's own page |
| `nextjs-learn` | one HTML listing | courses and chapters are told apart by path depth; course links say "Start", so the slug is the better label |
| `supabase-youtube` | channel Atom feed | `media:description` (inside `media:group`, which the generic feed parser does not reach) carries the full description |

All five academies are **weekly only**. Courses do not launch daily and their pages are
large; polling them every morning would cost minutes for nothing.

### How `docs-pages` works

There is no "the docs changed" feed for any of these products. What each one publishes is
an `llms.txt` index of every page it has, and a markdown twin per page. So the watcher
works on two levels:

1. **The index, in full, every run** (one fetch each). A page appearing in the index is a
   feature being documented — the highest-signal event this source produces. A page leaving,
   or its one-line blurb being rewritten, is reported too. Cheap, and it covers everything.
2. **The page bodies, a rotating slice per run.** Vercel alone lists 838 docs pages under
   `/docs`; fetching all of them daily is out of the question. Each run polls
   `maxPagesPerRun` pages from where the last run stopped, so the corpus comes round every
   few days. Live timing: a full daily run including all of section 1 is about **2m15s**.

**Section hashes, not page hashes.** What is stored per page is one 32-bit hash per `##`
section, never the page itself. That buys the difference between "the hooks page changed"
and *"Hooks reference — new section PostToolUse, changed section PreToolUse"* with the new
prose of just those sections attached. State stays small and rule 5 (never store content)
holds.

**The first run is silent.** Seeding 1,180 pages would announce 1,180 "new" pages on day
one. An unseeded index is recorded with a note and reports changes from the next run.
`--reset docs-pages` re-seeds.

**Churn muting** (`lib/churn.mjs`, `data/state/churn.json`). A page that changes on three
consecutive polls is carrying a build id, not edits; it goes quiet for a fortnight. The
poll that trips the mute is still reported, with a sentence saying it is being muted — a
page never goes quiet unannounced. One unchanged poll clears the streak. The plan calls
docs-page churn this project's top false-positive risk; this is the answer, and the
thresholds are config, not code.

### Traps found live while building section 2

- **`vercel.com/docs/<anything>.md` answers HTTP 200 with `text/markdown` and a body reading
  "# Page Not Found".** Content-type assertion cannot catch this one — only the body can.
  `mdpage.looksMissing()` does, and a fixture proves it.
- **`developers.openai.com/codex/community/codex-for-oss.md` answers 200 with `text/html`**
  despite being listed as a markdown page in their own index. The content-type assert
  rejected it live on the first run and the other 137 Codex pages carried on.
- **Every academy page contains several `<title>` elements**, because each inline `<svg>`
  icon has one. `academy.openai.com`'s first `<title>` in document order reads "Arrow Nav
  Down". `catalog.headTitle()` reads `<head>` and nowhere else.
- **`code.claude.com` and `developers.openai.com` prepend an identical "fetch the complete
  documentation index" blockquote to every markdown page.** Left in, a reword of that
  boilerplate would look like every page in the docs changing at once. `stripPrelude()`
  removes it — and only it; a genuine callout blockquote survives.
- **`supabase.com/llms/js.txt` is a 160KB bundle, not an index.** It belongs to the guide
  build in section 8, not to a watcher.

## Failure behaviour

- Each source runs inside its own try/catch. One dead source never costs the others.
- A source that fails does **not** get its state written. A half-updated ETag would make the
  next run believe it had already seen something it never received.
- A run where *every* source failed exits non-zero; that is what the launchd wrapper and the
  Watchman will read.
- `claude-code-changelog` throws when the page fetches fine but contains no `<Update>`
  blocks. A source that has stopped looking like itself is news, not an empty result.

## The readable view

`--html` / `--read` render the fact sheet as a self-contained web page. Three rules:

- It is a **view, not a second artifact**. `renderFactSheetHtml()` takes the same in-memory
  facts as `renderFactSheet()` and never re-parses the text sheet, so the two cannot drift
  and say different things.
- **The plain sheet stays the machine copy.** It is what the writer half is fed. Feeding a
  model HTML would cost tokens for markup — the readable version exists for Anthony's eyes
  only, and costs nothing because no model is involved in either.
- **Feed content is untrusted.** Everything is HTML-escaped, and only `http:`/`https:` urls
  become clickable — a feed cannot put a `javascript:` link on the page. No scripts, no
  external fonts, no images: it has to still open in five years.

## One bug worth remembering

The first full dry run reported 65 facts and printed 38. The cause was `process.exit(code)`
after `process.stdout.write(sheet)` — a 160 KB write was still queued when the process was
killed. It now sets `process.exitCode` and lets Node exit on its own, which flushes first.
Any future entry point in this repo must do the same.

## Tests (sections 1–2)

98 tests at the end of section 2, `node --test`, no network. The HTTP tests run against a
throwaway `node:http` server on a random port, because the behaviour under test *is* HTTP
behaviour: what a wrong-content-type 200 does, what a 304 does, what a 429 does. Adapter
tests drive the real `collect()` through a fake `ctx` fed from fixtures in `tests/fixtures/`.

Some fixtures exist purely to prove a trap stays caught:

| Fixture | Proves |
|---|---|
| `github-releases.atom` | a release candidate can never reach a brief |
| `page-not-found.md` | a 200-plus-`text/markdown` "Page Not Found" is a missing page, not a rewritten one |
| `skilljar-soft404.html` | the catalogue shell wearing a course URL is never reported as a course |
| `skilljar-course.html` | `headTitle` finds "Claude Code in Action", not the SVG icon's "Arrow Nav Down" |
| `llms-index.txt` | `llms-full.txt` links are never followed, and nested entries are still pages |

## Section 3 — the writer half turns on

The collector was the whole story through section 2: it never judges, never calls a model.
Section 3 is where an AI opinion first enters the system, and everything here is built
around one worry — a same-day phone alert is the most interruptive thing this project can
do to Anthony, so the bar for sending one has to be genuinely hard to clear by accident.

```
writer/ai.mjs        — isolated claude/codex/agy spawns, model validation, runStructured()
writer/lib/criteria.mjs — the profile card + 5 MAJOR criteria, shared by triage AND the gate
writer/triage.mjs    — haiku classifies every fact: MAJOR / OFFICIAL / COMMUNITY / SKIP
writer/alert.mjs     — the double-gate (sonnet) + alert prose (sonnet)
writer/lib/alertsLedger.mjs — JSONL, what has ever been alerted (dedup)
notify.mjs           — osascript banner + ntfy curl push + heartbeat, each try/caught alone
writer/daily.mjs      — wires all of the above onto collector/main.mjs's collectAll()
bin/run-daily.sh      — launchd wrapper (PATH resolution, same pattern as church-data-backup)
launchd/com.anthony.docs-scout-daily.plist — daily 08:20, installed and kickstart-tested live
```

### `collectAll()` — the one refactor to sections 1–2's code

`collector/main.mjs`'s fetch-and-diff loop was previously private to its own CLI. It is now
exported as `collectAll({ config, mode, now, say, dataDir })`, returning
`{ facts, sourceRows, failures, notes }` in memory. `run()` (the CLI) is now a thin wrapper
around it. This is what lets `writer/daily.mjs` use the exact same facts the collector would
have written to a fact sheet, without shelling out to `main.mjs` or re-parsing the plain-text
sheet back into structured data — the fact sheet stays a *rendering* of those facts, never a
second source of truth. `item.key` is now also carried onto each fact (harmless — nothing in
sections 1–2 reads it) so `alert.mjs` has a stable dedup identity to key the alerts ledger on.

### Isolated AI spawns (`writer/ai.mjs`)

Copies the exact flags from `personal-plaud/app/ai.py`'s `run_claude`/`run_codex`/
`run_antigravity`, translated to Node, with `the-room/orchestrator/lib/child.js`'s
`buildChildEnv()` pattern for the environment: start from an **empty** object, copy in only
`HOME`/`USER`/`LOGNAME`/`TMPDIR`, and build `PATH` from a probed list of bin directories
(`writer/lib/cliPaths.mjs`, itself copied from `the-room/orchestrator/lib/cli-paths.js`).
This process may itself be running inside a Claude session carrying
`ANTHROPIC_API_KEY`/`CLAUDE_*` — if any of that leaked into a spawned `claude`, the CLI
would try to authenticate the wrong way and fail (this bit the-room for real).

Claude also gets personal-plaud's isolation flags (`--setting-sources ""`,
`--strict-mcp-config`, a tool denylist, `--no-session-persistence`) — without them, a global
CLAUDE.md or skill can make Claude answer conversationally instead of doing the actual task
(personal-plaud measured this: 647 characters of chat instead of a 14,897-character
document). Codex reads its answer from `--output-last-message`, never stdout (stdout is a
banner + the echoed prompt + a token count). **Codex's subscription is exhausted until
4 August 2026** — nothing in the daily critical path uses it; triage and alerts are both
Claude, per the plan's model-per-stage table.

`validateModel()` is deliberately unforgiving — an unrecognised model throws before a
process is ever spawned, rather than silently substituting a default. This is what makes
"someone typos a model id in config" testable: it fails loudly and immediately, and
`triage.mjs`'s own retry chain absorbs it as an ordinary failure.

`runStructured()` is generic, provider-agnostic JSON: two attempts (validated against a
hand-rolled JSON-Schema-shaped check, not a full schema engine — zero dependencies, and
the shapes this project needs are flat), then an optional pipe-delimited fallback the caller
supplies. No caller uses it yet — `triage.mjs` stays pipe-delimited on purpose (the plan
found that protocol more robust for a flat per-line classification) — it exists now because
the guide/course work in sections 7+ needs it, and it is fully unit-tested with an injected
`run` stub rather than waiting for a real consumer to prove it works.

### Triage and the double-gate

One prompt file, `writer/lib/criteria.mjs`, is the single source of truth for both the
profile card and the 5 MAJOR criteria — triage and the gate must agree on exactly what
"MAJOR" means, or a fact could clear triage's bar and then fail the gate's for no reason
other than the two prompts drifting apart.

**Triage** (`writer/triage.mjs`) is haiku, given every new fact, replying one pipe-delimited
line per fact: `<n>|<TIER>|<PRACTICE>|<reason>`. Parsing is defensive — code fences,
preamble, out-of-range or malformed lines are dropped, not fatal. A response with zero
parseable lines retries once on sonnet; if that also fails, `deterministicFallback()`
classifies every fact from its own already-known `tier` field (official/community) and
**never assigns MAJOR** — an AI outage degrades to "no same-day alerts today", never to a
false one.

**The double-gate** (`writer/alert.mjs`) is the second, independent check: sonnet is shown
the ONE candidate fact triage flagged and must reply `MAJOR|<criterion 1-5>|<justification
citing the fact's own text>` or `NOT_MAJOR|<reason>`. A `MAJOR` verdict that cites an
out-of-range or missing criterion number, or gives no justification, is parsed as
`NOT_MAJOR` — a claim without a citation does not count. If the gate call itself throws
(bad model, CLI down, timeout), that also resolves to `NOT_MAJOR`. The rule, in the plan's
own words: "skip, never a wrong alert."

A gate pass never gets suppressed by a prose failure — `writeAlertProse()` falls back to a
plain `title — url` line if sonnet's prose call fails, because by that point the fact is
already confirmed MAJOR and Anthony would rather get a plain sentence than nothing.

### Alerts ledger and dedup

`writer/lib/alertsLedger.mjs` is one JSONL file, `data/state/alerts.jsonl` — a handful of
lines a year, so reading it whole on every check is simpler than an index. `alert.mjs`'s
`alertKey()` prefers the source's own dedupe key, then the fact's URL, then
`source|title` — checked *before* spending a gate call, so a rerun (or, later, a Sunday
brief re-reading the same week's facts) costs nothing and never re-pings.

### `notify.mjs` — three independently-failing channels

Copies watchman.py's `notify()` doctrine exactly: the Mac banner **always** fires, not only
as a fallback when ntfy errors, because a 2xx from ntfy only proves the *server* accepted
the push — on 27 July 2026 Watchman had been reporting successful delivery to a phone that
was never subscribed. The ntfy topic is read from `the-room/config/config.json` **at
runtime** and is never stored in this repo. `curl --data-raw` (not `-d`) posts the body, so
alert prose that happened to start with `@` is never misread as a filename. Every exec
boundary (osascript, curl) takes an injectable `execImpl`, which is how `tests/notify.test.mjs`
proves the header/URL construction and 2xx-detection logic without ever popping a real
banner or hitting the real ntfy server during `npm test`.

### `writer/daily.mjs` — wiring, not new judgment

The orchestrator makes no decisions of its own; it sequences `collectAll → triage → (any
MAJOR? → dedup check → double-gate → prose → notify) → heartbeat` and wraps the entire body
in one try/catch. Every exit path — zero new facts, zero MAJOR, a downgraded gate, a real
alert, or a crash — writes exactly one heartbeat, so Watchman's view of "did today's job
work" never depends on which branch a given morning happened to take. `--dry-run` still
spends real AI calls (so you see the true decision) but never calls `notify()` or touches
the ledger; `--test-alert` is the opposite — it skips the whole pipeline and fires one real,
clearly-labelled push, which doubles as the way to check whether Anthony's phone is actually
subscribed to the ntfy topic.

### Live-fire verification actually performed

Beyond the dependency-injected test suite (below), the real chain was run end-to-end against
a fabricated breaking-change fixture, in an isolated `/tmp` data directory so production
files were never touched: haiku correctly triaged it MAJOR, sonnet's gate cited a valid
criterion with a real justification, sonnet wrote plain-language prose, and `notify()`
returned `{banner:true, ntfy:true}` — both a real Mac banner and a real phone push fired. A
second run of the identical fixture correctly skipped notifying (dedup). The daily launchd
job was bootstrapped and `launchctl kickstart -k`'d for real against live sources (exit 0,
clean heartbeat). `--test-alert` was also run for real, independent of that fixture, and
also returned both channels sent.

## Tests (section 3)

159 tests total (98 from sections 1–2 plus 61 new). Every AI/CLI/curl/osascript boundary is
dependency-injected — `tests/ai.test.mjs`, `triage.test.mjs`, `alert.test.mjs` and
`daily.test.mjs` pass in a stub `runModel`/`collect`/`notifyFn`/`heartbeatFn`, so `npm test`
spends no tokens, starts no subprocess, and sends no real notification. `tests/daily.test.mjs`
specifically proves: a fabricated MAJOR fixture alerts and writes one ledger line; rerunning
it does not duplicate; zero facts and zero-MAJOR are both total silence (no `notify()`
call); a downgraded gate does not alert; a fully broken triage model never throws and reports
`ok:false` on the heartbeat; an unexpected exception anywhere is caught and also reports
`ok:false` rather than crashing; `--dry-run` never touches the ledger, the fact-sheet file,
or the heartbeat.

## Section 6 — the three Sunday briefs

The two-halves architecture pays out here. The collector has spent five sections producing
numbered facts and refusing to interpret them; this section is the first time anything
writes prose Anthony reads, and the rule that makes it safe is the same rule the fact sheet
was designed for: **a sentence that cannot point at a numbered line is deleted before he
sees it.**

### The week problem, and why every run now saves a sidecar

The ledger hands out a fact exactly once. That is correct for the daily job — it is what
makes a rerun silent — but it means the Sunday fetch returns almost nothing, because the
week's news was already handed to Monday through Saturday. Brief C made this acute: most
AI-news facts arrive on a weekday, so a brief built only from Sunday's own fetch would be
empty of exactly the news it exists to report.

So every run (daily, weekly, and a hand-run `collector/main.mjs`) now writes a `.json`
sidecar next to its fact sheet holding the exact in-memory facts, and
`collector/lib/factsArchive.mjs` reads them all back. Two details earned their keep:

- **The plain `.txt` sheet is parsed as a fallback**, only for a run with no sidecar. That
  covers runs saved before this existed and a sidecar lost to a half-write. Parsing our own
  rendered text is a fallback, never the path — a parsed fact has no dedupe key and merges
  on its URL, which is the weaker branch.
- **The combined week sheet lives in the same folder** and would otherwise be read back as a
  run next Sunday, counting every fact twice. `readRunsSince()` only accepts filenames
  matching a run's exact `YYYY-MM-DD-HH-MM-SS-{daily,weekly}` shape.

`data/state/weekly-run.json` marks where last Sunday ended. A missing or corrupt marker
falls back to eight days, never to the beginning of time — a first run must not sweep three
months into one brief.

### One sheet, global numbers, three slices

The merged week is rendered as ONE combined sheet (`data/facts/week-YYYY-MM-DD-combined.txt`)
and the numbering is global across all three briefs. Each brief is then given only its own
slice. That has a useful property: a number belonging to another brief is not in this
brief's allowed set, so a bullet citing it fails the post-check exactly like an invented
one. Cross-contamination between briefs is caught by the same machinery that catches
hallucination, without a second mechanism.

(Section 3's build log warned that triage's internal `[n]` numbering is not a saved file's
numbering. That is still true and is why the briefs cite fresh from this sheet, which they
are handed directly, rather than from anything triage produced.)

### What the model writes, and what it is not allowed to write

`writer/digest.mjs` calls sonnet once per brief and then runs five deterministic passes over
what comes back:

1. **`enforceCitations`** — every bullet must carry a `[n]` from this brief's allowed set, or
   it is deleted and counted. If *every* bullet fails, that is treated as a failed call and
   the offline template ships instead.
2. **`checkLede`** — the opening two sentences are not a bullet, so pass 1 ignores them, but
   they are the one thing he is guaranteed to read. An uncited lede is replaced rather than
   deleted.
3. **`markAlerted`** — a bullet about something that already buzzed his phone gets
   `(alerted Tue)` appended, from the alerts ledger, in code. The prompt is told about it
   too, but the guarantee comes from the ledger, not from the model remembering.
4. **`stripCitations`** — the `[n]` markers come out. He wants a brief, not a citation
   apparatus; the footer names the sheet if he ever wants to check one. Markdown links are
   left alone (the regex refuses a `]` followed by `(`).
5. **`tidyMarkdown` + `dropEmptyHeadings`** — blank lines around headings (models reliably
   write `## Heading` straight into the first bullet), then any heading with nothing under
   it is removed. That is what the plan means by "empty section → dropped heading": there is
   never a heading saying "nothing this week".

Two sections are **not** written by a model at all: "Guide updates this week" (Section 8
hands them in already known) and "Sources that failed" (a list the collector produced).
Assembling those in code means they cannot be embellished.

### The offline fallback is not a stub

Any failure — the call, an empty answer, a response where nothing cited anything — produces
a deterministic markdown list of the same facts, grouped by area, with a plain line at the
top saying the write-up could not be produced and why. It is worse to read and it is never
missing. `runWeekly` still saves it, still sends the one ping, still commits, and reports
`ok:false` on the heartbeat so Watchman sees the degradation.

### Delivery: three places, none of them able to stop the others

- **`digests/*.md`** — the committed source of truth.
- **Word into Google Drive** — `scripts/md-to-docx.py` (python-docx 1.2.0; there is no
  pandoc on this Mac) writes `<date> <Brief Title>.docx` into the Drive mount, because the
  Drive app on a phone renders a Word file and shows a markdown file as raw hashes.
  `driveAvailable()` checks the **parent** exists, because an unmounted CloudStorage path
  looks exactly like an ordinary missing directory and creating it would silently write to
  the internal disk.
- **git** — `commitAndPush` stages only the named paths (never `-A`, in a job nobody is
  watching), sets `GIT_TERMINAL_PROMPT=0` so a credential problem fails in seconds instead
  of hanging until launchd gives up, and never throws.

The ping is one notification for all three briefs, and it only mentions Drive if a copy
actually landed there. A week with zero facts sends no ping at all — Watchman doctrine
survives the deliverable.

### Live-fire verification actually performed (section 6)

Three briefs were written twice for real, from facts genuinely accumulated by sections 1–5,
and read critically both times. The first pass found three real defects: the subtitle
claimed "N things changed" when N is the fact count rather than the bullet count, headings
ran straight into their first bullet, and the write-up referred to Anthony in the third
person because the profile card describes him that way. All three were fixed — two in code
(deterministic), one in the prompt. The Word conversion was verified by unzipping the
resulting `.docx` and confirming the hyperlink relationship and run properties, not just by
checking the file existed.

## Tests (section 6)

270 tests total (216 from sections 1–5 plus 54 new), still with no network, no `gh`, no
token, no subprocess and no real notification. `tests/digest.test.mjs` proves the citation
post-check on its own; `tests/weekly.test.mjs` proves the orchestration through injected
`collect`/`briefFn`/`notifyFn`/`driveFn`/`commitFn`/`heartbeatFn` — including that a week
built from three separate runs reads in chronological order, that the same item found twice
becomes one numbered fact, that a forced brief failure still saves and still notifies while
reporting `ok:false`, that a failed Drive copy never stops the ping or the commit, and that
`--dry-run` leaves the week marker exactly where it was. `tests/delivery.test.mjs` covers the
Word and git boundaries, including that `git add -A` is never reachable.

## Section 7 — the first two living guides

Two new things: `archive/pull-docs.mjs` (download a whole documentation corpus) and
`scripts/build-guide.mjs` (read it and write a guide). Plus
`writer/lib/guideStructure.mjs`, which is where the anchors live, because Section 8's
weekly updater needs to read them too.

### Why the corpus puller is separate from the docs watcher

Both start at an `llms.txt` index and both end up fetching markdown pages, so it is tempting
to make them one thing. They want opposite behaviour. The watcher polls a **rotating slice**
of pages looking for what changed, keeps only hashes, and must never grow; the puller wants
**every page, once**, keeps the text, and does not care what changed. One knob doing two
jobs would have meant a guide built from whichever 25 pages happened to be in the rotation
that morning. So `config.archive.corpora` is its own block.

Four rules inside `pull-docs.mjs`, each one paid for by a live trap:

1. **Drive from the index, never guess a path.** `developers.openai.com` advertises a
   `/codex/llms.txt` that is a dead redirect (Section 1 found this).
2. **Never fetch `llms-full.txt`.** `docsindex.isIndexUrl()` filters those out before
   anything is requested — they are 5–25 MB of the same content in one blob.
3. **A 200 is not a page.** `vercel.com/docs/<anything>.md` answers 200 with content-type
   `text/markdown` and a body reading "# Page Not Found"; only `mdpage.looksMissing()`
   catches it. And `developers.openai.com/codex/community/codex-for-oss.md` answers 200 with
   `text/html` despite being listed as markdown — the content-type assert rejects that, and
   it is **counted, never parsed**. The live Codex pull skipped 6 of 138 pages this way: five
   real 404s and that one wrong-type page. The other 132 carried on.
4. **Strip the prelude.** Both sites prepend an identical "fetch the complete documentation
   index at…" blockquote to every page. Left in, it is a paragraph of noise on every page of
   the corpus and it steers a summarising model toward the boilerplate.

### The academy is read as a whole page, not as an article

`readableText()` — which prefers `<article>`, `<main>` or `.prose` — returns the wrong thing
on a Skilljar course page: the data-and-privacy FAQ. The syllabus, the "what you'll learn"
list and every lesson name sit outside any such block. A 1.2 MB Skilljar page is under 7 KB
of text, so `pull-academy.mjs` takes the whole page and caps it. The soft-404 guard from the
Section 2 watcher comes along: a page answering 200 while wearing the catalogue's own title
is treated as missing.

### The truncation trap, and the tag that catches it

The plan said 400–500 KB chunks. Measured live: **`agy` silently truncates a prompt
somewhere between 200 KB and 300 KB.** It does not error. At 300 KB it happened to say "it
looks like your message was truncated" — but a model that does not notice would return
confident, well-formed findings drawn from half the pages, and nothing downstream could tell
the difference.

Two answers, both kept. Chunks are 180 KB, comfortably inside what was proven to arrive
whole. And every chunk prompt ends, **after** the documentation, with a short tag derived
from that chunk's own page numbers, which the answer has to carry back. A wrong or missing
tag means the model never saw the end of what it was sent, so that chunk falls through to
the next provider instead of being believed. That is the Section 6 rule applied again:
anything a model can get wrong belongs in code, not in the prompt.

### Three providers, per chunk

`config.guides.map` plus `mapFallbacks` is the plan's chain — Antigravity
(`gemini-3.1-pro-low`), then Codex Terra, then Claude Sonnet. The fall-through is **per
chunk**, so a provider having a bad afternoon costs one retry rather than the run. Two
things this section added to `writer/ai.mjs` to make that work:

- **Antigravity model discovery.** Its ids churn, so models are asked for by capability
  (`match:3.1+pro+low`) and resolved against a live `agy models` listing, cached for a day
  in `~/Library/Caches/docs-scout/` because that call pays ~40 seconds of Google start-up.
  `gemini-3.5-flash-high` is on a denylist — it returned empty answers in another project.
- **Codex's `--output-schema` is now exercised for real.** Section 3 built it and flagged it
  as plumbing-tested only. Confirmed against the live CLI: it really does enforce the shape,
  in about five seconds. OpenAI's strict mode wants every object to forbid extra keys and to
  list every property as required, so `strictSchema()` transforms the schema for that one
  leg; optional fields come back as empty strings and `sanitisePractices()` treats the two
  the same.

Each chunk's findings are cached to disk as they arrive, so a run interrupted at chunk 30 of
42 resumes rather than spending an hour again. That mattered twice in one night: Antigravity
returned `RESOURCE_EXHAUSTED` partway through the Claude Code read, and later the whole
process was killed while 38 of 42 chunks were done. Both times the work already paid for
survived. Its timeout is 240 seconds, not the 900 the fallback legs get — a healthy chunk
answers in 60–100 seconds, and one hung call cost 991 seconds sitting on the full 15-minute
timeout before the retry. Fall through sooner; the other two legs exist for this.

### The cache is keyed by which pages were read, not by position

It was `map-01.json`, `map-02.json`… by chunk index, which is only correct while the page set
never changes. Then the Agent SDK pages were excluded (below), Claude Code went from 42
chunks to 37, and an index-keyed resume would have loaded the first 37 files and **silently
thrown away the findings in the last five** — which were about real pages. Nothing
downstream could have noticed: the guide would simply have been missing whatever those pages
documented. No error, no warning, just a quieter guide.

So every cached answer records the page numbers it covers, a chunk is skipped only when all
of its pages are already covered, and new answers are named by content. A finding about a
page the guide no longer draws from is dropped in `mergeCandidates()` rather than left as an
unlinked bullet — which is also how a new exclusion reaches an old cache without re-reading
anything. On the rebuild after the exclusion: 42 cached answers reused, 0 chunks re-read, 74
candidates dropped.

The general lesson, and it is not only about this file: **a cache keyed by position is a bug
waiting for its input to change.** Key it by what it actually describes.

### Pages he cannot act on are left out, and that fixed four errors at once

`detectSurface()` works out from a page's URL and its own sentences whether it is about the
CLI, the desktop app, the cloud, an IDE, an admin console or an SDK. Two of those are left
out of a guide entirely:

- **admin console** — he has one personal subscription, no workspace, no admin console.
  Fifteen of Codex's 132 pages sit under `/enterprise/`, and two of them had taken bullets in
  the section he would actually act on.
- **Agent SDK** — he does not write code by hand and does not build applications on the SDK.
  This one came from the independent reviewer and it was not a matter of taste. The Claude
  Code corpus carries both `docs/en/agent-sdk/*` and `docs/en/*` for the same subjects, the
  map pass drew from whichever it met first, and **four of the guide's five worst factual
  errors traced to an SDK page being read where a CLI page existed** — including one that
  would have told Anthony that Shift+Tab enters plan mode, when it cycles into accept-edits
  first, the mode that auto-approves `rm`. The CLI page always exists for anything he can
  act on, so dropping those 33 pages costs nothing and removes the whole class of error.

Where a surface is worth naming rather than hiding, it is printed on the bullet — *(desktop
app)*, *(cloud)* — attached in code from the bullet's own citations, and only when every
source it cites agrees. A bullet drawn from a CLI page and a desktop page is about both, and
a badge claiming otherwise would be worse than no badge.

### Courses and dated cutoffs are lifted out in code, because the map pass missed both

The first real build returned **zero** course items from twelve archived course pages, and
missed an August 31 model retirement one month away. Neither was the model being careless: a
course landing page is not documentation, and a prompt asking for "practices and gotchas"
correctly finds none on a page that is a title, a blurb and a syllabus.

Both are now built from the corpus directly and handed to the write-up pass as candidates it
must consider. `courseCandidates()` reads the academy pages; `datedChangeCandidates()` scans
every page for a going-away word and a date **in the same sentence**, and keeps only dates
still ahead of us — "the context-1m beta is retired as of April 30, 2026" is history, not a
warning. Section 6 settled this for the briefs ("dated changes are the one thing that can
never be cut") and it holds here: everything else in a guide is optional reading.

### Every command is checked against the docs, and a mangled one is repaired

The first build shipped `--output-schema./schema.json`. The docs say `--output-schema
./schema.json`. A reader copies that and it does not run, and no amount of "copy commands
exactly" in a prompt catches a dropped space — the same guide reproduced it after being told.

So every backticked command in a finished guide is compared against the corpus text it was
written from, anything not verbatim is listed next to the build, and a small set of spacing
repairs is tried. A repair is applied **only when the result appears in the docs**, so it can
never invent a command. When the whole command is not in the docs — `claude
--plugin-dir./path/to/plugin`, where the flag is real but the example path is the model's
own — the check drops to the flag: if the docs carry `--plugin-dir` as its own token, the
space goes back, because a flag is always separated from its value. That is CLI syntax, not
a guess. An invented flag is left alone and stays on the report.

Placeholders and shortcuts stay on that report and that is correct — `codex mcp add <name>`
and `Cmd/Ctrl+G` are the guide explaining itself, not errors. The report says which is which.

### The cap that would have deleted the two sections he asked for

`mergeCandidates()` originally sorted by section then sliced at the cap. That is wrong in a
way that only shows up when the docs get big: the skeleton's last sections are **"Worth
adopting (you're not using this yet)"** and **"Courses worth doing"** — the two Anthony asked
for by name — so they would be the first to vanish. It now takes the best remaining item
from each section in turn, so the cap trims the fattest section instead. There is a test for
exactly that.

### Citations, and why a link here cannot be wrong

Same contract as the Sunday briefs. Every finding has a number; every bullet the Opus pass
writes must end with the numbers it used; a bullet citing nothing is deleted before the
guide is written. Then **the source link is looked up from those citations in code** — the
model is told explicitly not to write URLs or dates. A model that types links can attach the
right-looking URL to the wrong bullet; a lookup cannot. The opening paragraph is prose
rather than bullets, so it gets its own check: an uncited opener is dropped rather than kept.

### Anchors, and why an empty section is left out

A guide is edited, never regenerated — regenerating would throw away every correction
Anthony makes. So each section is wrapped in a matched comment pair with the id on **both**
tags:

```
<!-- section: daily-use -->
## Using it day to day
…
<!-- /section: daily-use -->
```

`parseGuide()` throws on anything structurally wrong — unclosed, mismatched, nested, or the
same id twice — and `spliceSection()` parses before it edits, so a damaged guide fails
loudly and is left untouched rather than spliced blind. A section with nothing to say is
**omitted from the file** (an empty heading is noise, the same rule the briefs follow) but
stays in the `.map.json` with `present: false` and its position, so the updater knows
exactly where to insert it the day there is something to file.

### The independent reviewer earned its place, twice

Section 6's build log said not to skip the fresh-eyes agent in Sections 7 and 8. Both guides
got one — a separate Opus agent, given a different rubric from the one that wrote them, told
to grep the corpus and argue against the guide.

It found things three careful readings had not. On Codex: a credit multiplier attached to the
wrong feature, an "or" where the docs say two settings are both required, "silently rerouted"
where the docs say the CLI shows a notice, and a wrong menu name. On Claude Code: the
Shift+Tab error above, a list of what accept-edits auto-approves that kept `mkdir` and `mv`
and dropped `rm` and `rmdir`, a memory file path that does not exist, and a $15–25 cost
warning on a Team-and-Enterprise product while the feature that actually bills him carried
none.

**Every accepted finding became a rule or a pass, never "be more careful".** The prompts now
say: keep every qualifier; never invert a default; keep the destructive entries when
shortening a list; say so when a key combination cycles, and say where it lands first; never
write "silently" unless a page says the tool gives no indication; never merge two numbers
into one claim. The rest became the code above. That is the whole point of running the
reviewer this early — the same rules protect Section 8's three remaining guides, which
nobody will read as closely.

### The offline guide is not a stub

If the Opus pass fails for any reason, the guide still ships: every finding, grouped by
section, with its real link, and a header saying plainly that it was not written up. The
footer never claims work that did not happen — Section 6's rule, applied here.

### Section 8 — five guides and a safe weekly updater

The other three guides use the same corpus-to-candidates pipeline as Claude Code and Codex.
Vercel is drawn from its `/docs` corpus plus Vercel Academy. Supabase adds its JavaScript
reference bundle; its YouTube feed was unavailable during the initial pull, so the guide does
not claim to cover a course catalogue that could not be fetched. Local & free AI is deliberately
mixed-source: Ollama, LM Studio and llama.cpp are official; the awesome-local-llm list and the
weekly LocalLLaMA feed are community material and must remain identifiable from their links.

Daily triage writes a JSONL inbox record only for a fact marked `PRACTICE`, using the fact’s own
stable key to deduplicate it. Sunday batches records per guide section. It first asks which
section’s documented `belongs` sentence fits; then it shows the writer only that current section
and its new facts. The result must return a source marker for every new fact, which code replaces
with the original fact URL. Unmappable facts go verbatim into **Recently noted**.

No guide is written until every mapping, rewrite and anchor check has completed in memory. A
present section whose anchor pair has been deleted is a loud error, not a silent recreate. A
dry run writes only `data/guide-preview/`; a real run moves successfully filed records to
`processed.jsonl` only after the guides are written. The weekly brief receives the resulting
`{ guide, summary, section }` updates, so it can tell Anthony what changed in the guides.

## Section 9 — the durable text archive

Guide corpora used to stop at `data/corpus/`: useful, but gitignored and regenerable. Section
9 turns the same normalised source text into a separate durable product without mixing two
repositories or putting large media in Git.

```
live llms.txt + Academy pages
          ↓ force-refresh (weekly)
data/corpus/<product>/manifest.json
          ↓ archive/export-text.mjs
/Users/anthony/Projects/docs-scout-archive/<product>/{docs,academy}/
          ├─ private GitHub history
          ├─ archive/toc.mjs → docs-scout/ARCHIVE-TOC.md
          └─ archive/sync-drive.mjs → My Drive/Docs Scout/Text Archive/
```

`export-text.mjs` owns a deterministic `archive-manifest.json`. A source URL always maps to
the same readable path; unchanged bytes preserve their capture/change dates; public learning
pages receive a generated `academy/CATALOG.md`. Cleanup may remove only paths the previous
manifest said the exporter owned, so a hand-written note in the archive cannot be swept up.

`toc.mjs` renders the manifest, not a second scan. Each of its 1,258 rows carries the private
GitHub link, exact Drive text path, original source, captured date and last-changed date.
`verify.mjs` regenerates the expected TOC in memory, checks every manifest hash locally and
in Drive, compares both full file lists, and checks the Drive TOC byte-for-byte.

### Failure boundaries paid for during the live run

- A forced weekly fetch that temporarily fails keeps the last verified docs page in the
  manifest. Network failure can make the heartbeat unhealthy; it cannot become a deletion.
- Academy catalog failure also keeps the last verified course pages. The first live run
  caught this: OpenAI Academy had removed `/en` from canonical URLs and added direct plus
  club-nested content shapes. The adapter and archive config now accept both generations.
  The corrected live pull found 49 public items and captured 44 readable pages.
- A formerly manual Supabase page that appears in `llms.txt` is deduplicated by source URL,
  so the JavaScript reference no longer lands twice.
- `rsync --delete` is allowed only against the basename `Text Archive` under the configured
  mounted Docs Scout folder. Broad or ambiguous targets fail before `rsync` starts.
- The Sunday orchestration delivers briefs first. Archive failure is isolated and reported
  in the weekly heartbeat; it cannot erase or delay the reading Anthony already received.

### Evidence

The real pull archived Claude Code (174 docs + 22 Academy), Codex (132 docs + 44 Academy),
Vercel (830 docs + 21 Academy), and Supabase (30 docs + 1 learning-feed page), plus one
generated catalog per product: **1,258 indexed text items**. `npm run archive:verify` checked
1,258 local and Drive entries with zero failures. The full suite is **356/356**. A focused
integration test changes a fixture docs page between two weekly refreshes and proves the same
archive file is rewritten from version one to version two.

## Section 10 — video transcripts and image OCR

The media pipeline extends the same manifest instead of inventing a second index:

```
Academy manifests + Supabase YouTube feed
          ↓ archive/videos.mjs (priority queue)
public yt-dlp ──────────────┐
signed-in extension click ──┴─→ My Drive/Docs Scout/Media/<product>/
                                  ↓ archive/transcribe.mjs
                        private archive transcript + beside-media copy
image → macOS Vision OCR ─→ private archive OCR + beside-image copy
                                  ↓
                    archive-manifest.json → ARCHIVE-TOC.md
```

`archive/media.mjs` enforces the privacy boundary. The configured folder must resolve to
the exact mounted `GoogleDrive-*/My Drive/Docs Scout/Media` leaf; every existing boundary,
product-directory and final-target component is rejected if it is a symlink or its real path
escapes Media. Large media is never staged in either Git repository. The text
archive exporter carries `transcript` and `ocr` rows forward on every docs refresh; a
missing manifest-owned media text file fails loudly rather than being dropped.

The queue is deterministic and append-safe. It reads the already verified local Academy
manifests: all 22 Anthropic courses are priority 1, the 8 current OpenAI `/videos/` pages are
priority 2, and 10 current Supabase feed videos are priority 3. A listing that temporarily
drops a page cannot erase an in-progress/completed record. Public yt-dlp runs have no
browser-cookie or cookie-file path. Sunday consumes at most one eligible public item; failures
use bounded 1-hour, 4-hour and 12-hour backoff before `needs-review`. Account pages use only
the Video Transcriber watch-folder path. After each lesson import, their queue row remains
`partial` and the generated instructions stay visible so several videos sharing one course URL
are never hidden. Anthropic Skilljar reports a parent course URL in its catalog but an exact
numeric lesson URL in the transcript. The importer accepts only that strict same-origin,
parent-plus-one-numeric-segment relationship, rejects broader prefix matches, and keeps the exact
lesson URL in archive provenance. Transcript archive filenames include the final Drive media filename plus a
stable hash of that final media path. `upsertArtifact()` rejects a repo-path collision before it
writes any text, so repeated course URLs and repeated lesson titles cannot overwrite each other.

`archive/transcribe.mjs` copies Personal Plaud's live invocation: Video Transcriber's Python
environment, its `ensure_ffmpeg_on_path()` helper, `mlx-community/whisper-large-v3-mlx`,
`condition_on_previous_text=False` and `verbose=None`. This resolved the plan's ffmpeg
question without Homebrew: the exact bundled imageio-ffmpeg binary is configured by absolute
path. Timestamped Markdown groups six Whisper segments per paragraph. A deterministic
readability check rejects tiny output and repetition loops before any Drive Markdown, private
archive text, manifest or TOC write; it never rewrites the words. The media remains in Drive and
the queue records `needs-review` for a deliberate retry.

`archive/vision-ocr.swift` uses `VNRecognizeTextRequest` at accurate recognition level with
language correction. `archive/ocr.mjs` copies an input image into the Drive-only media tree
when needed, versions its extracted text, and records both paths plus the engine and source.
`archive/verify.mjs` now checks the Text Archive mirror, beside-media text hash and the
existence of each Drive-only media file.

### Section 10 evidence

The real public Supabase video “Stop wasting tokens — Rules, Skills and MCP” completed the
whole path: a 24 MB public YouTube download into Drive, 125 large-v3 segments, a readable
1,702-word timestamped transcript in both private locations, one manifest row and one TOC
row. The repetition share was 0.8%, and the transcript was read manually for coherence.

A Quick Look screenshot of Docs Scout's README was then read by real macOS Vision: 51 text
lines were written to the private archive and beside the Drive image, with matching TOC
provenance. Manual-assist integration tests move matched video/Markdown pairs out of
`Manual Inbox`, keep the course row partial, and preserve multiple lessons with the same source
URL. A regression imports two captures with the same source URL and the same transcript title,
then proves separate archive files, manifest paths, content hashes and a green archive verification.
Video Transcriber now has exact-domain Anthropic/OpenAI Academy content-script support,
and the signed-in Anthropic Academy course was verified in Chrome. Its **Steering Long Sessions**
lesson completed the real 3:45 video → 77-segment local mlx-whisper transcript → Manual Inbox →
Drive/archive/TOC path. The course remains `partial`, the exact numeric lesson URL is preserved,
and the queue's deterministic readability result is stored with the capture.
