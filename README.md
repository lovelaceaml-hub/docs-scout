# Docs Scout

## Quick links

- **Website:** none — it runs by itself on this Mac and writes files. Briefs land in [`digests/`](digests/), guides in [`guides/`](guides/).
- **Status:** In progress — sections 1–10 of 11 built. **Both jobs are live:** the daily alert check at 08:20 every morning, and the three Sunday briefs at 08:40. All five guides are written. The private archive now includes full text, local video transcripts and image OCR, mirrored to Google Drive and indexed in [ARCHIVE-TOC.md](ARCHIVE-TOC.md). Still to come: the finish-line review (11). The first signed-in Anthropic Academy lesson capture is verified; other auth-walled lessons remain queued without bypassing login.
- **Docs:**
  - [User Manual](docs/USER-MANUAL.md) — how to use it
  - [Setup Guide](docs/SETUP-GUIDE.md) — how to install or run it
  - [Creation Guide](docs/CREATION-GUIDE.md) — how it was built
  - [Handoff](docs/HANDOFF.md) — latest changes and what was verified
  - [Codex Handoff](docs/CODEX-HANDOFF.md) — earlier handoff notes from Codex sessions
  - [All documents →](docs/)

## What it is

One system that watches the official documentation, changelogs and academies behind the
tools Anthony builds with — Claude Code, Codex, Vercel, Supabase — plus the wider AI world
he follows, and tells him plainly what changed and what is worth adopting.

Three things come out of it:

1. **Three weekly briefs**, Sunday morning — AI tools, web stack, AI news.
2. **Five living guides** — best practice per tool, rewritten in place as things change,
   including a "worth adopting (you're not using this yet)" section in each.
3. **A content archive** — the full docs and academy courses, videos transcribed and images
   read, backed up and indexed.

Plus a same-day alert when something genuinely major lands. Silence the rest of the time.

## Where it runs

On Anthony's Mac, from two launchd jobs (the plists are in [`launchd/`](launchd/)):

- **Daily, 08:20** — `bin/run-daily.sh`, which runs `writer/daily.mjs` (the alert check).
- **Sunday, 08:40** — `bin/run-weekly.sh`, which runs `writer/weekly.mjs` (the three briefs,
  guide updates and the archive refresh).

The jobs call these scripts by path, so don't move or rename them. Archived text is written
to the separate private docs-scout-archive repository, not to this one. Setup and install
steps are in the [Setup Guide](docs/SETUP-GUIDE.md).

The same two jobs can also run in GitHub Actions (`.github/workflows/daily.yml` and `weekly.yml`) on the Claude subscription, first in a no-pings shadow mode next to the Mac and then live. The media leg and the Drive copies stay on the Mac. The cloud timers are off until the repository variable `SCOUT_SCHEDULE` is set to `on`, and they cannot work until the `scout-state` branch is seeded from the Mac. See [Setup Guide, Cloud](docs/SETUP-GUIDE.md#cloud-github-actions) and the [2026-11-03 review](docs/reviews/2026-11-03-review.md) for the move-off-the-Mac plan.

## Running the tests

The full suite (`npm test`) runs only when Anthony asks for it or approves it for that
run (see [AGENTS.md](AGENTS.md)). For a change, run the test files that cover it:

```bash
node --test tests/watchers.test.mjs    # one file, for example
```

The tests use saved fixtures and fake notifiers, so they don't need secrets and don't send alerts.

## What works today

The **collector** — the half that has no AI in it at all. It fetches, works out what is
actually new, and writes a numbered plain-text fact sheet:

```bash
node collector/main.mjs --mode daily --dry-run     # plain text
node collector/main.mjs --mode daily --read        # the same thing, as a page in your browser
```

Twenty of the twenty-one configured sources are live, covering all three briefs. Reddit is
switched off: its public feeds were retired in November 2026 (see [Handoff](docs/HANDOFF.md)).

**Every day** — the Vercel changelog, the Codex + ChatGPT changelog, the Claude Code
changelog, GitHub releases for Claude Code, Codex and Ollama (stable releases only, never an
alpha), the Supabase changelog with each entry's full text followed up, and the
documentation itself: 1,180 pages across Claude Code, Codex, Supabase and Vercel, reported
by which section of which page changed. Plus the AI world: Anthropic's news, engineering and
release-note pages, OpenAI news, the Google and Gemini blogs, the Firebase blog and release
notes, Midjourney, Stability, Black Forest Labs and LM Studio.

**Once a week** — Anthropic Academy, Vercel Academy, OpenAI Academy, Next.js Learn and the
Supabase YouTube channel, watching for courses and sessions that were not there before; the
community sweep (Hacker News, GitHub issues and discussions, curated lists); and for
the AI world, DeepMind, Simon Willison, Ars Technica, 9to5Mac filtered to AI, llama.cpp, and
Tibo's X timeline read through a public mirror.

Run it twice in a row and the second run reports nothing. That is the whole design goal.

## The daily alert (live)

Every morning at 08:20, unattended: fetch, then Claude triages what's new. On a normal day
that's the whole story — silence, no ping. On the rare day something is genuinely major (a
breaking change with a date, a security advisory, a price change on something Anthony pays
for, a flagship release) a second, independent Claude check has to name which of five
specific reasons applies and cite the actual sentence that proves it — or nothing gets sent.
A pass alerts both a Mac banner and a phone push.

```bash
node writer/daily.mjs --dry-run       # see today's real decision, nothing is sent or saved
node writer/daily.mjs --test-alert    # fire one real, clearly labelled test push
```

## The three Sunday briefs (live)

Sunday at 08:40, unattended. It fetches the weekly sources, then reads back **every run
since last Sunday** — the ledger only hands out a fact once, so most of the week's news was
already collected on a weekday — merges them into one numbered sheet, and writes three
briefs from it: **AI Tools**, **Web Stack**, **AI News**.

Each brief lands in three places: markdown in [`digests/`](digests/) (committed and pushed
automatically), a Word copy in Google Drive → Docs Scout for reading on a phone, and one
notification for all three.

Every bullet had to cite a numbered line on that week's sheet; anything that cited nothing
was deleted before it shipped. If Claude is unavailable, the brief still arrives as the raw
list of what changed, with a line at the top saying so.

```bash
node writer/weekly.mjs --no-collect --dry-run   # rewrite the briefs from this week's saved
                                                #   facts — no fetch, no ping, no commit
```

## The living guides

All five are written: **[Claude Code](guides/claude-code.md)**,
**[Codex](guides/codex.md)**, **[Vercel](guides/vercel.md)**,
**[Supabase](guides/supabase.md)**, and **[Local & free AI](guides/local-free-ai.md)**.
Each one is your working guide to that tool — what it is,
how to drive it day to day, how to configure and extend it, what it costs, what to do when
it misbehaves — plus a **"Worth adopting (you're not using this yet)"** section and
**"Courses worth doing"**.

They are built, not written: the whole documentation corpus is downloaded, read in chunks
by three models in turn, and merged into one guide by Claude Opus. Every bullet had to cite
a specific finding, and **the source link on each line is looked up from that citation in
code** — a model never types a URL here, so a link can never point at the wrong page.

```bash
node archive/pull-docs.mjs --product claude-code   # download the docs corpus
node scripts/build-guide.mjs --product claude-code # read it and write the guide
```

Each guide carries invisible section anchors and a `.map.json` sidecar. The daily job queues
facts its triage marks useful; Sunday batches them by guide section, rewrites only that
section, adds a dated entry to **What changed**, and gives the matching brief a short update.
If the model or an anchor check fails, the guide stays byte-for-byte unchanged and the inbox
waits for the next Sunday. Facts that do not fit a section are kept verbatim in **Recently noted**.

## The content archive

[ARCHIVE-TOC.md](ARCHIVE-TOC.md) indexes every preserved item: **1,261 rows** — 1,258 docs,
Academy pages and catalogs plus two real video transcripts and one screenshot OCR check — across
Claude Code, Codex, Vercel and Supabase documentation plus their public Academy/learning
pages and generated course catalogs. Each row opens the private GitHub copy, names the
matching Google Drive path, links to the original, and records when it was captured and last
changed.

The text lives in the separate private
[docs-scout-archive repository](https://github.com/lovelaceaml-hub/docs-scout-archive), not
in this automation repo. Google Drive mirrors it under `My Drive/Automation/Docs Scout/Text Archive/`.
Every Sunday refreshes every indexed page, updates the TOC, mirrors Drive, and commits the
archive. A temporary source failure keeps the last verified page instead of deleting it.

```bash
npm run archive:verify   # from the repo folder
```

That command checks the TOC, local repository and Drive mirror byte-for-byte, including the
beside-media transcript/OCR copies and the Drive-only media files.

### Video transcript and OCR pipeline

`npm run videos:queue` refreshes the priority list: Anthropic Academy first, OpenAI Academy
second, then Supabase YouTube. Public videos download directly into
`My Drive/Automation/Docs Scout/Media/`; every descendant and final target is checked against symlink
and realpath escape, and large media never enters Git. Sunday attempts one public item at
most, with bounded retry backoff. Transcripts use the same
`mlx-whisper` large-v3 invocation and bundled ffmpeg as the live Personal Plaud pipeline,
then land in both the private text archive and beside their video in Drive only after passing
the readability gate. `npm run ocr`
uses macOS Vision locally and follows the same provenance path for images.

Auth-walled Academy content is deliberately different. The generated
`data/video-queue/WAITING-ON-ANTHONY.md` names the course link, every click only Anthony can
make, and the exact Drive watch folder. `npm run videos:import` picks up a finished
video/Markdown pair from the Video Transcriber extension on the next weekly run. Docs Scout
never reads browser cookies, accepts no cookie file, and never automates a sign-in. Captured
courses remain partial so another lesson sharing the same course URL stays actionable. Each
transcript archive path includes the final Drive media filename and a stable path hash, so even
two captures with the same course URL and lesson title remain separate files with separate hashes.
Anthropic Skilljar transcripts may name the exact numeric lesson URL while the queue names its
parent course; the importer accepts only that one strict parent-plus-numeric-lesson shape and
preserves the exact lesson URL as provenance.

## The rule that keeps it honest

The collector never summarises and never calls a model. Everything it finds becomes a
numbered line on a fact sheet. Everything written later — every brief bullet, every alert,
every guide edit — must point at one of those numbers. A sentence that cannot cite a fact
line does not get written.
