# Docs Scout — Codex handoff

Date: August 3, 2026 · Status: Sections 1–10 built; Section 11 remains

This began as the Section 8 takeover handoff. Sections 8–10 have since shipped. Read the
current-state note below and the plan Build log before Section 11; the long Section 8–10
requirements are retained as historical acceptance criteria, not unfinished instructions.

## What this project is

One system that watches the official documentation, changelogs and academies behind the tools
Anthony builds with — Claude Code, Codex, Vercel, Supabase — plus the wider AI world he
follows, and tells him plainly what changed and what is worth adopting.

Anthony is a **solo, non-programmer** who builds real software by directing AI agents. He is
the only user. Nothing here is deployed to the web: it runs unattended on his Mac under
`launchd` and writes files.

Three deliverables:

1. **Three weekly briefs**, Sunday 08:40 — AI Tools, Web Stack, AI News. **LIVE.**
2. **Five living guides** in `guides/` — best practice per tool, each with a "Worth adopting
   (you're not using this yet)" section. **LIVE and updated by the Sunday job.**
3. **A content archive** — full docs and academy courses, videos transcribed, images OCR'd,
   mirrored to Google Drive and a second private repo. **LIVE: 1,260 indexed items; the
   auth-walled Academy backlog waits for Anthony's own signed-in extension clicks.**

Plus a same-day alert when something genuinely major lands, and silence otherwise. **LIVE.**

- Repo: <https://github.com/lovelaceaml-hub/docs-scout> (private)
- Local: `/Users/anthony/Projects/docs-scout`
- No website. No hosting. No npm dependencies, by design.

## Current state

### VERIFIED — proven by a real run, not by reading the code

| What | How it was verified |
|---|---|
| **21 sources collect cleanly** | Full `--mode weekly --dry-run`: 52 facts, 17 sources, 0 source-level failures, 5m34s (Section 4); 21 sources, 5m40s after Section 5. Daily run 38s. |
| **Second run reports nothing** | Every source re-run immediately → 0 new. This is the core design goal and it holds. |
| **Daily alert job is live** | `launchctl bootstrap gui/501` + `kickstart -k` against live sources: exit 0, clean heartbeat, correctly found 0 MAJOR and stayed silent. A fabricated breaking-change fixture produced a real Mac banner **and** a real phone push; rerunning it correctly deduped. |
| **Sunday brief job is live** | End-to-end `kickstart -k`: 110 facts, three briefs, 0 uncited bullets, 0 fallbacks, three Word copies into Google Drive, banner + ntfy both true, committed and pushed, heartbeat `ok:true`. |
| **Briefs survive an AI outage** | Forced-failure run with a bogus model: both briefs fell back to the raw fact list, still saved, and the real banner and phone push still fired. |
| **Corpora are downloaded** | `data/corpus/claude-code/` = 174 docs pages + 22 Anthropic Academy courses (6.8 MB). `data/corpus/codex/` = 132 docs pages + 12 OpenAI Academy courses (1.5 MB). 6 Codex pages skipped and counted: 5 real 404s, 1 served as `text/html` despite being listed as markdown. |
| **Two guides are written** | `guides/claude-code.md` and `guides/codex.md`, each with `.map.json`. **All 78 distinct URLs in the Codex guide were fetched: every one HTTP 200 + `text/html`.** |
| **Test suite** | `npm test` → **364 passing, 0 failing.** No network, no `gh`, no tokens, no real notifications. |
| **Archive + Drive** | `npm run archive:verify` → 1,260/1,260 manifest entries, TOC, local archive, Drive Text Archive, beside-media text and media paths all verified. |
| **Real media path** | Public Supabase YouTube video downloaded to Drive, transcribed with mlx-whisper large-v3 (125 segments, 1,702 readable words), copied to the private archive and indexed. Real Vision OCR extracted 51 lines from a rendered README screenshot and followed the same path. |
| **Watchman would notice either job dying** | Both registered in `/Users/anthony/Projects/watchman/config.json` (daily 30h, weekly 200h) with `job_to_label` entries. |

### ASSUMED — believed, not proven

- **The phone actually receives the ntfy push.** Everywhere this document says "a real phone
  push fired", it means **the ntfy request was accepted** — `notify()` returned `ntfy:true`,
  which proves the curl succeeded and nothing more. Anthony's phone is **not confirmed
  subscribed** to the topic, so no delivery to his hand has ever been witnessed. This is a
  **known Section 11 item** and the only thing that closes it is Anthony saying his phone
  buzzed. The macOS banner, by contrast, is genuinely seen and does fire.
- **Traction thresholds are right.** Every threshold and cap in `config/config.json` was set
  from a single week of measurement. The plan explicitly expects a tuning pass after two live
  Sundays. Config, never code.
- **Brief C's volume.** Measured at ~60–70 AI-news facts a week against the plan's guessed
  ≤25. The plan's number was wrong, not the build. See Section 5's build log.

### In progress, and exactly where it stops

Sections 8 and 9 are complete. Section 10 implementation and live public-media/OCR checks
are complete; the first fresh read-only review found five blockers, all now corrected in the
working tree. A second fresh read-only review remains the final gate before commit/push.
Thirty auth-walled queue entries remain intentionally manual (22 Anthropic courses, then 8
OpenAI videos). Video Transcriber now supports both exact Academy domains without forwarding
their cookies. The first real signed-in Anthropic course capture still needs Anthony's own
Chrome sign-in and click; Docs Scout does not bypass login or accept cookie files. Section 11 is the only build
section after that.

## Remaining work

> **Current note (August 3):** Items 1–3 below are preserved historical requirements and
> have been implemented. Do not rebuild them. Continue with item 4, Section 11, only after
> Section 10's fresh reviewer reports no unresolved high-impact finding.

Work these **in order**. Each is one section of the plan at
`/Users/anthony/.claude/plans/i-want-you-to-cozy-journal.md` — **read the whole plan and its
Build log first**; the build log records deviations that outrank the plan's own prose.

Anthony builds in **Steps mode**: one section per fresh chat, and each section ends by
appending to the plan's Build log. Do not run several sections in one session.

1. **Section 8 — the other three guides, plus the weekly updater.**
   - Guides for `vercel`, `supabase` and a new `local-free-ai` guide (Ollama, LM Studio,
     llama.cpp, what runs on his Mac).

   **`vercel` and `supabase` corpora are already configured** in `config.archive.corpora` —
   pull and build them exactly as Section 7 did. Neither has an `academy` block yet; the plan
   wants academy material mined into every guide, so add one (`vercel.com/academy` and
   `nextjs.org/learn` for Vercel; the Supabase YouTube feed already watched by
   `collector/sources/supabase-youtube.mjs` for Supabase) or record why you did not. Note that
   `vercel.com/academy.md` answers 200 with HTML — see footgun 3.

   **`local-free-ai` has NO corpus entry and no llms.txt anywhere**, so it is a different job
   from the other four. `scripts/build-guide.mjs` refuses a product that is not in
   `config.archive.corpora`. Options, in the order to try them: give `pull-docs.mjs` a
   config-driven "page list" mode (an explicit list of doc URLs rather than an index) for
   Ollama, LM Studio and llama.cpp; feed in the `awesome-local-llm` list and the top
   `r/LocalLLaMA` posts the collector already gathers; and state plainly in the guide what
   actually runs on his Mac rather than what the projects claim. Record the choice in the
   plan's Build log.
   - `writer/guide-update.mjs`, wired into the Sunday run: PRACTICE items land in
     `data/guide-inbox/`, a Sonnet call rewrites **only the mapped section**, the result is
     spliced between that section's anchors, and a dated line is added to "What changed".
     Unmappable items go verbatim into "Recently noted (not yet filed)".

   **The inbox does not exist yet, and nothing writes to it.** `writer/triage.mjs` already
   returns a `practice` flag per fact, and `writer/daily.mjs` currently discards it.
   `writer/weekly.mjs:runWeekly()` accepts a `guideUpdates` array and its CLI passes the
   default empty one. Section 8 must decide and record: **which job writes the inbox** (the
   recommendation is the daily run, appending one JSON line per PRACTICE fact, because that is
   where triage already runs and where most facts arrive — the same reason Sunday reads back
   the week's sidecars), the inbox record shape, the dedup key (use the fact's own `item.key`,
   which every adapter now sets), and how a processed item is marked so it is not applied
   twice.

   Decisions Section 8 must make explicitly rather than discover:
   - How a fact maps to a guide **and** a section. `guides/<product>.map.json` carries each
     section's `belongs` sentence for exactly this; a fact's `area` already names the product.
   - Whether one fact can touch several guides, and whether several facts for one section are
     batched into one rewrite (recommended: batch — one model call per section, not per fact).
   - What the model is shown: the current section's text plus the new items, and nothing else.
   - Failure behaviour: an AI failure must leave every guide **byte-identical**, and a
     multi-guide run must not half-apply. Write to a temp file and rename, or apply all
     sections for one guide in memory and write once.
   - What `--dry-run` does: it must not consume the inbox and must not touch `guides/`.
     Follow `writer/weekly.mjs`'s existing preview-directory pattern.
   - The `guideUpdates` element shape `runWeekly()` already expects: `{ guide, summary,
     section }` — see `writer/digest.mjs:guideSection()`.

   - **Done when:** five guides exist, each passing the same gates Section 7's did — every
     recommendation carries a source URL attached from its citation, **every distinct URL in
     each guide fetched live and returning 200 with the right content type**, no guide shipped
     from the offline fallback path, and an **independent reviewer with a distinct rubric**
     has read all three new guides and its accepted findings folded in (Section 6's build log
     is explicit: do not skip this agent in Sections 7–8; Section 7's reviewer found ten
     factual errors three careful readings had missed). Plus: a fixture inbox item changes
     exactly **one content section plus the `what-changed` log** and nothing else; an
     unmappable item lands verbatim in "Recently noted"; a corrupted-anchor fixture fails
     loudly and leaves the guide byte-identical; and `runWeekly()` receives a populated
     `guideUpdates` so the briefs' "Guide updates this week" heading stops being empty.

   **Two anchor edge cases to settle in Section 8.** `parseGuide()` throws on malformed,
   nested, duplicate and mismatched anchors (all five shapes are tested), but a **deleted**
   anchor pair reads as a missing section, and `spliceSection()` will happily recreate it.
   Decide whether a section that `map.json` records as `present: true` but the file no longer
   carries is a loud failure or a silent recreate — and keep `map.json` and the guide
   consistent after every write.

2. **Section 9 — the content archive: text corpora, GitHub and Drive, and a table of contents.**
   - Create `~/Projects/docs-scout-archive` and a **private** GitHub repo
     `lovelaceaml-hub/docs-scout-archive`. Full text corpora for all four products plus
     academy lesson text, organised `<product>/{docs,academy}/`.
   - `archive/toc.mjs` builds `ARCHIVE-TOC.md`; `archive/sync-drive.mjs` rsyncs the text and
     the TOC into Google Drive.
   - **Done when:** the archive repo is pushed and verified private; a script confirms every
     TOC row matches a file on disk **and** in Drive; a changed docs page flows through to an
     updated archive file on the next weekly run.

   Settle these in Section 8's style — decided and written down, not discovered:
   - **The tree.** The plan fixes `archive-repo/<product>/{docs,academy}/`, which is what
     `pull-docs.mjs` already writes under `data/corpus/<product>/`. Keep them identical so the
     sync is a copy, not a transform.
   - **TOC columns.** The plan fixes them: what it is, repo path, Drive path, captured date.
   - **A page that disappears or is renamed.** `manifest.json` already records every page's
     `url` and `sha256`; decide whether a vanished page is deleted from the archive (git holds
     it) or kept with a note, and say which in the TOC.
   - **Ordering, and partial failure.** Refresh the corpus first, then the TOC, then Drive —
     so a Drive outage leaves a correct repo rather than a TOC describing files that are not
     there. Neither GitHub nor Drive being available may stop the briefs; both are best-effort,
     exactly as `writer/lib/driveCopy.mjs` already treats the Word copies.
   - **Testing "a page changed" without waiting for the public site.** Edit a file under
     `data/corpus/<product>/docs/` and clear that page's `sha256` in `manifest.json`; the
     refresh must pick up exactly that page. This is the same tamper test Sections 2, 4 and 5
     used, and it is the honest substitute for waiting on someone else's publishing schedule.
   - **Commit shape.** One commit per weekly refresh in the archive repo, message naming what
     changed. Never `git add -A`.

3. **Section 10 — video download, transcription and OCR.**
   - `archive/videos.mjs`, `archive/transcribe.mjs` (`mlx_whisper`), `archive/ocr.mjs` (macOS
     Vision).
   - **Done when:** one public YouTube video goes download → transcribe → TOC row → Drive; one
     auth-walled course video goes through the manual-assist path; one screenshot is OCR'd;
     the transcripts are readable. Anything Anthony must click himself is listed for him. Two
     captures sharing both a source URL and title must still have distinct repo paths and hashes;
     `upsertArtifact()` must reject a repo-path collision before writing archive text.

   **Start by reading the LIVE Plaud pipeline and copying its exact invocation** rather than
   inventing one. It is at `/Users/anthony/Projects/personal-plaud` (see its
   `docs/HANDOFF.md`), plus the transcription LaunchAgent described in
   `/Users/anthony/.claude/skills/anthony-mac-environment/`. Verified on this Mac: `yt-dlp` is
   at `/Library/Frameworks/Python.framework/Versions/3.13/bin/yt-dlp`, `mlx_whisper` is
   installed, and **`ffmpeg` is NOT on PATH** — find out how the Plaud pipeline feeds audio
   before installing anything; downloading an audio-only single format may make the question
   moot. "Readable" means: a human can follow it, speaker changes are not merged into one
   block, and the church/AI vocabulary is not garbled — the same bar the `education-recap`
   skill sets.

   Section 10 also needs Anthony to pick the auth-walled course to test with, and to do the
   clicking himself. **Do not automate a login and do not use his browser cookies without him
   saying so** — the plan's manual-assist queue plus a watch folder is the honest path.

   **Reviewer corrections (August 3):** Video Transcriber 1.7 adds exact Anthropic/OpenAI
   Academy manifest/content-script support without Academy cookie forwarding; Media rejects
   descendant and final-target symlinks/realpath escapes; unreadable text is stopped before
   persistence; Docs Scout's cookie-file option was removed; Sunday attempts one public item
   with bounded backoff; manual courses remain partial after every capture.

4. **Section 11 — adversarial review and the finish line. NOT BEFORE AUG 4, 2026** per the
   plan (Codex's subscription was expected to be exhausted until then; **it reset early and
   was confirmed working on July 31** — see Open questions).
   - Codex Sol argues against all five guides; Sonnet adjudicates.
   - Then: `docs/USER-MANUAL.md`, `SETUP-GUIDE.md`, `CREATION-GUIDE.md` final pass, README
     quick links, refresh the master-index row in `/Users/anthony/Projects/README.md`, push
     both repos, **check Anthony's phone is subscribed to the ntfy topic**, and rehearse both
     `launchctl kickstart` runs.
   - **Done when:** each guide has at least one accepted objection or an explicit "none
     survived"; both heartbeats are fresh; Watchman is quiet; the TOC spot-checks clean.

   The acceptance details, so they are not argued about at the finish line:
   - **Rejected objections are logged in the plan's Build log**, with one line each saying why
     — not silently dropped. Accepted ones become guide edits plus a dated "What changed" line.
   - **"The TOC spot-checks clean"** means a script walks **every** row, not a sample: each
     one's repo path exists on disk and its Drive path exists in the mount. A sample is what
     Section 7 did for URLs because they are someone else's servers; the TOC is our own files,
     so check all of them.
   - **"Watchman is quiet"** means `/Users/anthony/Projects/watchman/` runs and reports nothing
     about `docs-scout-daily` or `docs-scout-weekly` — and that both heartbeat lines in
     `/Users/anthony/Automation/heartbeats.jsonl` are inside their configured windows (30h and
     200h) with `ok:true`.
   - **The ntfy check is Anthony's, not a green HTTP status.** `notify()` returning
     `ntfy:true` only proves the curl was accepted. Run `node writer/daily.mjs --test-alert`
     and ask him whether his phone buzzed. If it did not, the fix is subscribing the phone to
     the topic, not changing code.

## How to work it

```bash
cd /Users/anthony/Projects/docs-scout

npm test                                          # 364 tests, no network, no tokens

node collector/main.mjs --mode daily --dry-run    # the fetch half only
node collector/main.mjs --mode weekly --dry-run
node collector/main.mjs --reset <source-id>       # make one source forget, then re-test it

node writer/daily.mjs --dry-run                   # real triage + gate, no notification
node writer/weekly.mjs --no-collect --dry-run     # rewrite briefs from saved facts only

node archive/pull-docs.mjs --product vercel       # download a corpus (Section 8 needs this)
node scripts/build-guide.mjs --product vercel     # read it and write the guide
node scripts/build-guide.mjs --product vercel --map-only    # reading pass only, no Opus spend
node scripts/build-guide.mjs --product vercel --preview     # write to data/guide-preview/
```

- **Branch:** `main`. There is no other branch. Commit and push normally.
- **`npm test` must stay offline.** Every AI, CLI, `curl`, `osascript`, `git` and network
  boundary is dependency-injected. A test that needs a network or spends a token does not
  belong in this suite.
- **Never run `git add -A`.** `data/` is gitignored, but stage deliberately:
  `git add guides digests docs config collector writer archive scripts tests README.md`.

### Footguns — the "don't undo this" list

Each of these cost a real debugging session. They are all recorded in
`docs/CREATION-GUIDE.md` with the evidence.

1. **`process.exit()` truncates large stdout writes.** A full fact sheet is ~160 KB and the
   first run printed 38 of 65 facts. Every entry point sets `process.exitCode` and lets Node
   exit on its own. Do not "tidy" this into `process.exit()`.
2. **`agy` silently truncates a prompt between 200 KB and 300 KB.** No error — it answers
   about the part it received. `guides.chunkBytes` is 180000 for that reason, and every map
   chunk carries a tag the answer must return. Do not raise the chunk size, and do not remove
   the tag check.
3. **Never trust HTTP 200.** Several sources answer 200 with an HTML error page where markdown
   or XML was promised. `fetchText()` requires an `expect` and treats a wrong content-type as
   a failure. Separately, `vercel.com/docs/<anything>.md` answers 200 + `text/markdown` +
   "# Page Not Found" — only `mdpage.looksMissing()` catches that. **Section 8's Vercel guide
   will hit this.**
4. **Never fetch `llms-full.txt`.** 5–25 MB of the same content in one blob.
   `docsindex.isIndexUrl()` filters it out before anything is requested.
5. **Always run archived pages through `mdpage.normalise()`.** `code.claude.com` and
   `developers.openai.com` prepend an identical boilerplate blockquote to every markdown page.
6. **Reddit has no score, anywhere.** Every Reddit JSON host answers 403; only Atom is open,
   and it carries no score, no comment count and no stickied flag. `/top/.rss?t=week` plus a
   cap is the substitute. **A brief must never quote a Reddit score — there is none.** Also:
   Reddit rate-limits by IP cumulatively, so do not probe it repeatedly and then judge the
   source by the next run.
7. **GitHub GraphQL `search(type: DISCUSSION)` silently returns zero** when given `created:`
   or `comments:` qualifiers. `github-discussions` lists and filters in code instead.
8. **A raw `>` in Hacker News `numericFilters` is HTTP 400.** It must be `%3E`.
9. **`writer/weekly.mjs --dry-run` writes to `data/digests-preview/`, never `digests/`.** It
   once overwrote three delivered briefs with "nothing new this week". Any new flag that
   regenerates a deliverable needs the same guard.
10. **Dated changes can never be cut from a brief or a guide.** An anti-padding rule once
    dropped three of five dated deadlines. Both rules now live in the prompts, with the
    deadline rule stated as absolute. `datedChangeCandidates()` lifts upcoming cutoffs out of
    the corpus in code so a guide cannot miss one.
11. **The ledger hands out a fact exactly once**, so Sunday's own fetch returns almost nothing
    — the week's news went to the daily runs. `writer/weekly.mjs` reads back every run since
    last Sunday from the `.json` sidecars in `data/facts/`. Do not "simplify" this away.
12. **Anything a model can get wrong twice belongs in code, not the prompt.** Source links,
    publication dates and surface labels are attached deterministically from each bullet's own
    citations. The models are explicitly told **not** to write links or dates.

### The AI layer

Every model call shells out to a CLI Anthony is already logged into — **no API keys anywhere
in this project**. `writer/ai.mjs` spawns each child with an empty environment plus an
explicit allowlist, because this process may itself be running inside a Claude or Codex
session carrying `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`, and leaking that into the child makes
the CLI authenticate the wrong way and fail.

- **Claude:** `-p --model <m> --setting-sources "" --strict-mcp-config --no-session-persistence
  --no-chrome --disallowed-tools "…"`. The isolation flags are not optional: without
  `--setting-sources ""` a global CLAUDE.md and skills answered a task as Anthony's assistant
  instead of doing the work.
- **Codex:** `exec -m <m> --sandbox read-only --ephemeral --ignore-user-config --ignore-rules`,
  answer read from `--output-last-message` (stdout is a banner, not the answer).
  `--output-schema` is real, enforced, and **confirmed against the live CLI on 2026-07-31**.
- **Antigravity (`agy`):** prompt on ARGV, model asked for by capability (`match:3.1+pro+low`)
  and resolved against a cached `agy models` listing, because its ids churn.
  `gemini-3.5-flash-high` is on a denylist — it has returned empty answers. `agy` is the least
  reliable leg: **one-time builds only, never a scheduled job.**

## Everything to reference

| Path or link | What it is / why it matters |
|---|---|
| `/Users/anthony/.claude/plans/i-want-you-to-cozy-journal.md` | **The plan. Read it and its Build log first.** Sections 8–11 are your work; the build log records every deviation, and it outranks the plan's prose. |
| `/Users/anthony/Projects/docs-scout/docs/CREATION-GUIDE.md` | Why the code is shaped the way it is, section by section, with the live traps that forced each decision. |
| `docs/USER-MANUAL.md` | What Anthony reads. Update it when behaviour he sees changes. |
| `docs/SETUP-GUIDE.md` | Commands, flags, scheduling, where things live, what needs logging in. |
| `config/config.json` | Every source, threshold, cap, model choice and path. **No secrets, ever.** Tuning happens here, not in code. |
| `collector/sources/INTERFACE.md` | The adapter contract. Seven rules. Read before writing any new source. |
| `collector/lib/` | `http` (content-type assert, conditional GET, retry) · `docsindex` · `mdpage` · `catalog` · `feeds` · `scrape` · `state` · `ledger` · `churn` · `traction` · `gh` · `datedpage` · `factsheet` · `factsArchive` |
| `writer/ai.mjs` | The isolated CLI spawns and `runStructured()`. |
| `writer/lib/guideStructure.mjs` | **Section 8's main dependency.** The section skeleton, the anchor parser, `spliceSection()`, `appendChangeLog()`, `buildMap()`. |
| `scripts/build-guide.mjs` | The map→reduce guide builder. Section 8 runs it for three more products. |
| `archive/pull-docs.mjs`, `archive/pull-academy.mjs` | Corpus download. Section 9 builds on these. |
| `guides/*.md` + `guides/*.map.json` | The living deliverables. `.map.json` tells the updater which sections exist and what belongs in each. |
| `/Users/anthony/Projects/watchman/config.json` | Both jobs registered (30h / 200h). **Edited and pushed in watchman's own repo, not this one.** |
| `/Users/anthony/Projects/README.md` | Master project index. Docs Scout's row is under "Things that run by themselves". |
| `/Users/anthony/Library/LaunchAgents/com.anthony.docs-scout-{daily,weekly}.plist` | The installed jobs. `launchd/` in this repo is the source of truth — edit there, copy, reload. |
| `/Users/anthony/Library/Logs/docs-scout/{daily,weekly}.log` | Job logs. |
| `/Users/anthony/Automation/heartbeats.jsonl` | One line per run. `ok:false` means degraded, and says why. |
| `/Users/anthony/Library/CloudStorage/GoogleDrive-lovelace.aml@gmail.com/My Drive/Docs Scout/` | Word copies of the briefs. Section 9 mirrors the archive here. **Never `git init` inside the Drive mount.** |
| `data/` | Gitignored and regenerable: `state/`, `ledger/`, `facts/`, `corpus/`, `guide-build/`. Deleting it costs one noisy run. |
| Skill: `/Users/anthony/.claude/skills/anthony-projects-map/` | Every project in `~/Projects` — stack, URL, branch warnings. |
| Skill: `/Users/anthony/.claude/skills/project-lifecycle/` | Canonical owned-project build, documentation, backup, and handoff workflow. |
| Skills: `/Users/anthony/.claude/skills/project-lifecycle/` and `/Users/anthony/.claude/skills/finish-and-verify/` | The required start and end of owned-project work. |
| Skill: `/Users/anthony/.claude/skills/steps/` | **The build mode this project uses.** One section per fresh chat. |
| `/Users/anthony/.claude/skills/anthony-mac-environment/` | This Mac's quirks: the npx cache workaround, live LaunchAgents, TCC gotchas, where `yt-dlp` and `mlx_whisper` are. **Section 10 needs this.** |
| `/Users/anthony/Projects/personal-plaud/` (start at `docs/HANDOFF.md`) | The LIVE `mlx_whisper` transcription pipeline **Section 10 must copy rather than reinvent**, and the measured model guide behind this project's Antigravity choices (`docs/MODEL-GUIDE.md`). |
| `/Users/anthony/.claude/policy/SHARED-INSTRUCTIONS.md` | Anthony's operating policy, including the ADHD reply rules. |
| <https://github.com/lovelaceaml-hub/docs-scout> | This repo, private. **`git log origin/main..main` before you start** — the local branch is occasionally ahead, and the GitHub copy alone is not guaranteed to be a complete takeover copy. The authority is the local working tree at `/Users/anthony/Projects/docs-scout`. |

**Historical missing-path note.** Codex's first review correctly listed these as absent at
the time; they now exist as Sections 8–10 outputs: `guides/{vercel,supabase,local-free-ai}.md` (+
their `.map.json`), `writer/guide-update.mjs`, `data/guide-inbox/`,
`/Users/anthony/Projects/docs-scout-archive/`, `ARCHIVE-TOC.md`, `archive/toc.mjs`,
`archive/sync-drive.mjs`, `archive/videos.mjs`, `archive/transcribe.mjs`, `archive/ocr.mjs`.

**Credentials: no secrets are STORED here, but authentication IS required.** Those are two
different statements and the distinction matters.

| Needed for | Where it lives | How to check |
|---|---|---|
| GitHub (weekly community sources, pushes) | `gh` CLI, macOS keyring | `gh auth status` |
| Claude (triage, alerts, briefs, guide reduce) | `claude` CLI session | run `claude` once |
| Codex (map fallback, Section 11 review) | `codex` CLI session | `codex exec -m gpt-5.6-sol -` with a trivial prompt |
| Antigravity (guide map pass) | `agy` CLI session | `agy models` |
| Google Drive (Word copies, Section 9 mirror) | the CloudStorage mount being signed in | `ls "/Users/anthony/Library/CloudStorage/GoogleDrive-lovelace.aml@gmail.com/My Drive/"` |
| ntfy phone push | topic read **at runtime** from `/Users/anthony/Projects/the-room/config/config.json` (`.ntfy`) | never copy it into this repo |
| Auth-walled academy videos (Section 10) | Anthony's own browser session | the plan's manual-assist path; do not automate a login |

**Never write any of those values into this repository, its docs, its logs or a commit
message.** `config/config.json` says so at the top; keep that true.

**If a CLI is logged out**, the failure is loud and per-leg: the guide build falls through to
the next provider, and the daily/weekly jobs degrade to their offline templates and record
`ok:false` in the heartbeat. Fix the cause — re-run the CLI and sign in — rather than working
around it.

## Boundaries

- **No secrets in this repo, ever.** No tokens, no ntfy topic, no API keys — pointers only.
  `config/config.json` says so at the top; keep that true.
- **Do not send anything on Anthony's behalf.** The only outbound messages this project makes
  are its own ntfy push and macOS banner, to Anthony himself. Do not add email, Signal,
  GroupMe or any other channel.
- **Do not spoof a browser user agent to get past a block.** `openai.com` article pages answer
  403 to every non-browser client; the honest answer, already implemented, is a fact that says
  the body could not be read. Several sources are excluded for exactly this reason.
- **Ask Anthony before:** changing either job's schedule, adding a source that pings him more
  often, publishing anything anywhere public, or creating the second GitHub repo in Section 9
  (creating a repo is fine; confirm the name and that it is private).
- **Never republish archived content.** The archive is a personal-use copy of material from
  Anthony's own accounts. It goes to a **private** repo and his own Drive, nowhere else — no
  public repo, no gist, no pasting lesson text into an issue or a brief. The scope the plan
  authorises is: public documentation pages, academy lesson text and course catalogues from
  accounts he holds, video and audio he can already access, his own transcripts and OCR
  output. If a source's terms would be strained by any of that, or a video is only reachable
  by defeating an access control, **stop and ask Anthony** — the manual-assist queue exists
  precisely so he makes that call himself, one video at a time.
- **Out of scope for this handoff:** a web dashboard (the Watchman doctrine forbids it), X or
  Discord sources beyond the one Nitter mirror already built, auto-fixing anything it reports,
  and "nothing new" pings. All four are deliberate omissions, listed in the plan.
- **Section 11 is last on purpose** — it is the finish line, and it needs Sections 8–10 done.

## Open questions

1. **For Anthony — is Section 11's Aug 4 date still binding?** The plan says "NOT BEFORE AUG 4,
   2026" because Codex's subscription was exhausted. It **reset early**: `codex exec` was run
   for real on July 31 and answered, and `--output-schema` was confirmed working. The date was
   a proxy for "Codex works again", which is now true — but the ordering reason still holds
   (Section 11 reviews all five guides, and three of them do not exist yet). *Suggested
   answer: keep the ordering, drop the date.*
2. **For the first work session — does `vercel.com` need `--force` on its corpus pull?**
   `archive/pull-docs.mjs` reuses pages already on disk. No Vercel or Supabase corpus has been
   pulled yet, so the first run downloads everything regardless; `--force` matters only on a
   re-pull.
3. **Settled: `/llms/js.txt` IS required for the Supabase guide.** The plan says so directly
   ("Supabase via root llms.txt + `/llms/js.txt`"), and the plan outranks this document. The
   reason it is not already wired in: Section 2 established it is a **160 KB bundle, not an
   index**, so it belongs to the guide build, not to the docs watcher. Supabase's root
   `llms.txt` lists only ~31 guides against Claude Code's 174, so the bundle is where the
   substance is. Feed it to the guide build as one extra corpus page.
4. **For Anthony — should `r/ClaudeAI` be dropped?** Section 4 measured its top-of-week as
   largely memes while `r/ClaudeCode` is technical. This is the config-only tuning pass the
   plan already anticipated after two live Sundays. Not urgent, and it belongs to the tuning
   pass rather than to Section 11's finish line — do not let it block completion.

5. **For Anthony — is the archive scope he wants the scope the plan describes?** Sections 9
   and 10 copy documentation, academy lesson text, course videos and their transcripts into a
   private repo and his own Drive. The plan authorises it as personal use of material from his
   own accounts, and it is never republished. Confirm before Section 9 creates the repo, and
   again before Section 10 downloads any auth-walled course video. See Boundaries.

## Handoff review log

### Round 1 — July 31, 2026 · `codex exec -m gpt-5.6-sol` (effort high, read-only)

Codex read this document against the repository and argued against readiness. It verified a
great deal independently — the plan, manuals, config, `INTERFACE.md`, the libraries, both pull
scripts, the Watchman config, both installed plists (byte-identical to the repo copies, both
loaded, both last exit code 0), the log and heartbeat files, the Drive folder, the shared
policy, the skills directory and the-room's config all exist — and then listed what it could
not answer. Its closing recommendation was correct and was followed: **finish Section 7 before
another review round**, because `guides/claude-code.md` did not exist yet.

| Codex raised | Where the answer went |
|---|---|
| How is `local-free-ai` built? No corpus entry, no llms.txt, and `build-guide.mjs` rejects an unknown product | Remaining work §1 — a new paragraph naming the three options in the order to try them |
| Is `/llms/js.txt` mandatory for Supabase? The plan and this doc conflicted | Open questions §3 — settled in the plan's favour; the plan outranks this document |
| Must the Vercel and Supabase guides mine academy material? | Remaining work §1 — yes, with the specific sources named, or record why not |
| Nothing writes the PRACTICE inbox; which job creates it? | Remaining work §1 — a new paragraph: triage already returns the flag, `daily.mjs` discards it, and the daily run is the recommended writer |
| The updater contract is underspecified (nine sub-questions) | Remaining work §1 — a "decisions to make explicitly" list covering mapping, batching, failure atomicity, `--dry-run`, and the `guideUpdates` shape |
| "Exactly one section's bytes change" is self-contradictory | Remaining work §1 — restated as "one content section plus the `what-changed` log" |
| A **deleted** anchor pair is treated as a missing section and silently recreated | Remaining work §1 — called out as an edge case Section 8 must settle, with `map.json` consistency |
| The Section 8 quality gate is too weak — "five guides exist" would accept an offline fallback | Remaining work §1 — the full Section 7 gate written out: citations, live link check, no fallback, independent reviewer |
| Section 9 lacks operational detail (tree, TOC schema, deletions, ordering, outages, how to simulate a changed page) | Remaining work §2 — six decisions listed, including the tamper test used in Sections 2/4/5 |
| Section 10 lacks the exact Plaud invocation, watch folder, and a definition of "readable" | Remaining work §3 — start from the live pipeline, absolute paths given, `ffmpeg` question flagged, "readable" defined |
| The credentials statement is misleading — no secrets stored ≠ no authentication needed | How to work it — replaced with a table of what needs auth, where it lives, how to check |
| The archive's content-terms scope is unconfirmed | Boundaries — scope spelled out; Open questions §5 escalates it to Anthony before Section 9 and again before Section 10 |
| Section 11's acceptance is unanswered (TOC sample size, where rejected objections go, what proves Watchman quiet, does an ntfy 200 count) | Remaining work §4 — all four answered; the ntfy check is explicitly Anthony's, not an HTTP status |
| "Real phone push" conflicts with the admission that the subscription is unconfirmed | Current state → ASSUMED — rewritten to say plainly that only request acceptance was ever witnessed |
| Several external references used `~` or gave no path | Everything to reference — all made absolute; `anthony-mac-environment` and `personal-plaud` added, which Section 10 needs |
| The GitHub link could not be verified as current; local `main` was one commit ahead | Everything to reference — the local working tree named as the authority, with the command to check |
| The master-index row in `/Users/anthony/Projects/README.md` was stale | Fixed in that file: the two written guides are now named and linked |
| Missing paths: `guides/vercel.*`, `writer/guide-update.mjs`, `archive/toc.mjs`, … | Everything to reference — listed explicitly as things to create, not to look for |

**Not accepted:** none. Every question Codex raised was either answered from the files or
escalated to Anthony in Open questions.

### Round 2 — pending

Runs after Section 7 is committed complete, per Codex's own recommendation.
