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
