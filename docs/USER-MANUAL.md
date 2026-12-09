# Docs Scout — user manual

## What this will do for you when it is finished

Nothing to remember, nothing to open.

- **Sunday morning** your phone gets one ping: *"3 briefs ready: AI tools 9 · Web stack 5 ·
  AI news 12."* Three short markdown files land in `digests/`.
- **Any other day**, silence — unless something genuinely major happens (a breaking change
  with a date, a security advisory, a price change on something you pay for, a major release).
  Then you get one alert that day.
- **Five living guides** in `guides/` stay current on their own, each with a section on
  things worth adopting that you are not using yet.
- **A private content archive** of docs, public Academy pages, local video transcripts and
  image OCR, on Google Drive and in a private GitHub repo, with a table of contents. Large
  media stays only in Drive.

## What works right now

Sections 1–10 of 11. **Both jobs are live.** `com.anthony.docs-scout-daily` runs every
morning at 08:20 and stays silent unless something is genuinely major;
`com.anthony.docs-scout-weekly` runs **Sunday at 08:40** and writes the three briefs.
All five guides are written — [Claude Code](../guides/claude-code.md),
[Codex](../guides/codex.md), [Vercel](../guides/vercel.md),
[Supabase](../guides/supabase.md), and [Local & free AI](../guides/local-free-ai.md).
The [content archive table of contents](../ARCHIVE-TOC.md) is also live: 1,258 docs/Academy
items plus two verified video transcripts and one screenshot OCR item are versioned
privately and mirrored into Google Drive.

### How the guides stay current

On a daily run, any fact judged **PRACTICE** is placed in a small private inbox. Sunday groups
those facts by guide section and rewrites only that section; the associated weekly brief gets
a one-line “Guide updates this week” note. If something does not belong in a guide section, it
is copied exactly as found into **Recently noted (not yet filed)**. If the AI or an anchor check
fails, nothing is changed and the inbox stays for the next Sunday.

### Sunday morning

One ping: *"3 briefs ready: AI Tools 9 · Web Stack 5 · AI News 12."* Three files appear
in three places, all the same three briefs:

| Where | What it is | Best for |
|---|---|---|
| **Google Drive → Docs Scout** | Word documents, dated | reading on your phone in the Drive app |
| `digests/` in this project | markdown, committed to git | reading on the Mac, and the permanent record |
| GitHub | pushed automatically | every past week, searchable |

Each brief opens with two sentences — *if you read nothing else this week, this is it* —
then what changed, grouped by product, then a short "community worth a look". If a
source failed that week it is named at the bottom, so a quiet section is never a
mystery.

**Nothing in a brief is written from memory.** Every sentence had to point at a specific
numbered line in that week's fact sheet, and anything that pointed at nothing was deleted
before you saw it. The footer names the sheet, which lives in `data/facts/` if you ever
want to check a claim.

**If Claude is unavailable on a Sunday**, the brief still arrives — as the raw list of
what changed, with a line at the top saying so. It is less pleasant to read and it is
never missing.

**Something that already alerted you during the week** appears in Sunday's brief marked
*(alerted Tue)*, so you know you have seen it. Your phone is never buzzed twice for the
same thing.

**A week where genuinely nothing happened sends no ping at all** — the briefs are still
written and committed, but silence stays the healthy answer.

As of Section 5 the watcher covers the **wider AI world** as well as your build stack:
Anthropic, OpenAI/ChatGPT, Google Gemini, Firebase, the image generators, the local/free
model tools, and the two writers worth reading. See "About the AI news sources" below.

**Every day, silently:** it fetches the official sources, has Claude triage what's new, and
— on a normal day — does nothing at all. No "all quiet" ping. Silence is the healthy,
expected outcome.

**On the rare day something is genuinely major** (a breaking change with a real date, a
security advisory, a price change on something you pay for, or a flagship release), you get
one alert: a banner on the Mac, and a push to your phone if it's subscribed (see below). Two
independent Claude checks have to agree it's real before that happens — a fast first pass,
then a stricter second pass that has to name which of five specific reasons applies and
point at the actual sentence that says so. If it can't, nothing gets sent.

### Is your phone actually subscribed?

Nobody has confirmed the ntfy push reaches your phone yet. To check without waiting for a
real major event:

```bash
cd ~/Projects/docs-scout && node writer/daily.mjs --test-alert
```

This sends one push clearly labelled `[TEST]` — it doesn't touch any real data. If you don't
see it on your phone within a few seconds but the Mac banner appeared, check two things: the
command's `ntfy:` line (if it says FAILED, the topic file `config/notify.json` is missing or
broken, and the line above it says which), then the phone-side subscription.

### Running the collector by hand

You can still run the fetch-only half and read what it found without triggering any alerts:

```bash
cd ~/Projects/docs-scout && node collector/main.mjs --mode daily --dry-run
```

That prints a **fact sheet** — a numbered list of everything new since the last time it
looked, with the full text of each item, not just a headline.

### The readable version

Add `--read` and it opens the same thing as a proper page in your browser instead:

```bash
cd ~/Projects/docs-scout && node collector/main.mjs --mode daily --read
```

Same facts, laid out to be read — headings, clickable links, dark mode, works on a phone.
It costs nothing extra: no AI is involved in either version, it is just the same list
written out twice. The plain-text one stays because that is the copy the AI half is fed
later, and feeding it a web page would cost more for no benefit.

What it currently watches, every day:

| What | Where it looks |
|---|---|
| Vercel changelog and blog | vercel.com/atom |
| Codex + ChatGPT changelog | developers.openai.com |
| Claude Code changelog | code.claude.com |
| Claude Code + Codex releases | GitHub — stable versions only, never alphas |
| Supabase changelog | supabase.com, following each link for the real text |
| The documentation itself | Claude Code, Codex, Supabase and Vercel — 1,180 pages |

And once a week, on top of that:

| What | Where it looks |
|---|---|
| Anthropic Academy | anthropic.skilljar.com — 22 courses |
| Vercel Academy | vercel.com/academy — 21 courses |
| OpenAI Academy | academy.openai.com — sessions and resources |
| Next.js Learn | nextjs.org/learn — courses and chapters |
| Supabase on YouTube | the channel feed, with each video's full description |
| Reddit (switched off) | was the week's top posts in 8 subreddits; Reddit retired its public feeds in November 2026 |
| Hacker News | 5 searches, only stories that got real attention |
| GitHub issues | the handful of issues per repo that hundreds of people reacted to |
| GitHub discussions | feature requests and design arguments that are actually live |
| Awesome lists | what got **added** to two big curated lists this week |
| openai/codex `docs/` | doc edits made in the repo before they reach the website |

### About the community sources

These are weekly only, and everything in them is marked **community** — meaning it is
what other people are saying, not what Anthony's tool vendors have announced. Nothing
from a community source can ever set off a same-day alert on your phone.

They are filtered hard before you ever see them, because the raw volume is absurd: one
Claude Code repo takes about 290 issues a day. Two things do the filtering:

- **A threshold.** A Hacker News story needs 30 points or 20 comments; a GitHub issue
  needs 20 reactions or 15 comments. Either one qualifies — a bug report everyone
  thumbs up and a design argument forty people join are both worth knowing about.
- **A cap** of five per subreddit, per repo, per list. The threshold keeps the quality
  up; the cap stops one viral week turning Sunday into forty bullets.

*Reddit has been switched off since December 4, 2026 (Reddit retired the public feeds this
source read). The two paragraphs below describe how it worked, and still apply if a
replacement feed appears and it is switched back on.*

**Reddit is the exception, and honestly so.** Reddit blocks everything except its plain
feed, and that feed does not publish a score — so instead of pretending to a number,
the tool asks Reddit for *this week's top posts* and takes the top five. Reddit does the
ranking. It also means a brief will never quote you a Reddit score, because there was
never one to quote.

Reddit is also the flakiest thing here: it hands out refusals at random even to a
polite caller. Requests are spaced fifteen seconds apart and retried, and any subreddit
that still fails is skipped with a note while the rest carry on. A subreddit that fails
three weeks running says so and names the setting to switch it off — it never switches
itself off, because a source going quiet on its own is how a watcher starts lying to you.

### About the AI news sources

This is the third brief — the wider AI world, not your build stack. Twenty-odd publishers,
grouped by how they let themselves be read:

- **Feeds** — Midjourney, OpenAI news, the two Google blogs, DeepMind, the Firebase blog,
  Stability, LM Studio, and for commentary Simon Willison, Ars Technica's AI section and
  9to5Mac. Most of these publish a headline and two sentences, so the tool goes and reads
  the article itself rather than summarising a headline.
- **Release-note pages** — the Claude Platform notes, the Claude apps notes (desktop,
  mobile, web) and Firebase's release page. These are one long page each, so they are split
  at their dated headings and every date becomes its own item. If a publisher later *edits*
  an entry you already saw, it comes back marked **(revised)** — that edit is usually the
  correction that matters.
- **Publishers with no feed at all** — Anthropic's news and engineering pages and Black
  Forest Labs. Anthropic publishes no RSS anywhere, so the tool watches the list of links
  and reads any post that appears.
- **Local and free models** — Ollama and llama.cpp releases, LM Studio, r/LocalLLaMA. This
  feeds the local-free-ai guide in Section 8.
- **Tibo from OpenAI Codex** — his X timeline, read through a public mirror, top three posts
  a week by engagement. He announces things there before they reach any changelog; his post
  about Codex usage limits being reset is exactly the sort of thing this catches.

**Three things worth knowing.** OpenAI's article pages refuse every non-browser reader, so
its items carry the headline and the feed's own blurb and say so plainly rather than
pretending. 9to5Mac is filtered to AI-related posts by keyword, because it publishes about a
hundred posts a week mostly about hardware. And llama.cpp ships roughly ten builds a *day*,
so it is checked weekly and reports only the newest build number.

**How much this adds up to.** Around 60–70 items a week reach the fact sheet. That is more
than the plan first guessed, because the plan guessed before anyone measured how often these
publishers actually post. It is not what you read: the fact sheet is the raw material, and
Claude's triage pass drops the irrelevant ones before a brief is written. If Sunday still
reads long after a couple of live weeks, every dial is in `config/config.json` — the
`maxItems` on each feed and the `thresholds` on Hacker News — and none of it needs code.

### About the documentation watcher

There is no feed for "the docs changed", so this reads each product's index of every page
it has, and then reads the pages themselves a few dozen at a time — the whole set comes
round every few days without hammering anyone's servers.

When a page changes you are told **which part** of it changed, by heading, with the new
wording attached. Not "the hooks page changed" — *"Hooks reference: new section
PostToolUse, changed section PreToolUse"*, and then the actual new text.

A handful of docs pages change every single time anyone looks at them, because they carry
a build number rather than real edits. After three polls in a row like that, a page is
muted for a fortnight — and the poll that mutes it says so, so nothing goes quiet behind
your back. One calm poll and it is listening again.

**The first time it sees a new source it stays silent on purpose.** Announcing 1,180 "new"
pages on day one would be noise, not news. It records what is there and reports changes
from the next run.

## The guides

All five are written: **[Claude Code](../guides/claude-code.md)**,
**[Codex](../guides/codex.md)**, **[Vercel](../guides/vercel.md)**,
**[Supabase](../guides/supabase.md)**, and **[Local & free AI](../guides/local-free-ai.md)**.
Open any one and read it top to bottom — it is written for you, not for a programmer, and
it explains each term the first time it appears.

Each guide runs in the same order every time, so you always know where to look:

| Section | What is in it |
|---|---|
| What this is, in one minute | the shortest true answer |
| Using it day to day | the habits that make it work |
| Setup and configuration | the files and settings you set once |
| Extending it | skills, subagents, plugins, MCP, hooks |
| Running it without you | headless, scheduled and CI use |
| Permissions, safety and what it can touch | what it is allowed to do |
| Cost, limits and models | which model for what, and what it costs |
| When it goes wrong | the failure modes worth recognising |
| **Worth adopting (you're not using this yet)** | the section you asked for |
| Courses worth doing | official courses, and what each covers |
| Recently noted | things the Sunday run found that do not fit above yet |
| What changed | a dated log of edits **to this guide** — not product release notes |

**Every line ends with a link to the page it came from.** Those links are attached by the
program from the finding each line cites, not typed by a model, so a link can never point at
the wrong page. If a sentence could not point at a real finding, it was deleted before you
saw it.

A section you do not see is a section that had nothing to say. It is left out rather than
left empty — the same rule the briefs follow.

To rebuild a guide from scratch:

```bash
node archive/pull-docs.mjs --product claude-code      # re-download the docs (a few minutes)
node scripts/build-guide.mjs --product claude-code    # re-read them and rewrite the guide
```

Add `--preview` to write to `data/guide-preview/` and leave the real guide alone.
**Rebuilding overwrites your edits**, so from Section 8 onward the Sunday run will change
one section at a time instead, and git holds every previous version either way.

## Browsing and checking the content archive

Open **[ARCHIVE-TOC.md](../ARCHIVE-TOC.md)**. It has one row per archived text item, grouped
by product. **Private text copy** opens the versioned GitHub file; **Drive copy** gives the
exact path under `My Drive/Automation/Docs Scout/Text Archive/`; **Original** opens the publisher.

The archive currently covers Claude Code, Codex, Vercel and Supabase docs plus Anthropic,
OpenAI and Vercel learning pages and the Supabase learning feed. The OpenAI Academy catalog
changed shape during the live build; Docs Scout now accepts both its old and current URLs
and captured 44 current public pages. Sign-in-only video content is queued for your own
browser click, never silently claimed as captured and never reached by bypassing login.

Every Sunday refreshes the archive after the three briefs are delivered. A changed page
rewrites the same archive file, so Git shows the exact words that changed. If one page or an
Academy catalog temporarily fails, the last verified copy stays in place and the next Sunday
tries again.

To check all 1,260 current items against the local archive and Drive:

```bash
cd /Users/anthony/Projects/docs-scout && npm run archive:verify
```

An `ok:true` result means every TOC row exists locally and in Drive with the expected hash,
and the entire Drive file list matches the local archive.

## Capturing Academy videos in Chrome

Docs Scout has queued 22 Anthropic Academy courses first, then 8 current OpenAI Academy
video pages. The first recommended course is
[Claude Code 101](https://anthropic.skilljar.com/claude-code-101).
The first signed-in capture is already complete: **Steering Long Sessions** from Claude Code
in Action is stored in Drive and indexed in the [archive TOC](../ARCHIVE-TOC.md). Use the same
steps below whenever you want another lesson preserved.

Before the first Academy capture after this update, type `chrome://extensions` into Chrome,
find **Video Transcriber**, and click its circular **Reload** button once. This loads version
1.7's two exact Academy domains; it does not grant Docs Scout a cookie-file path.

1. Open that course in the Chrome profile where you use Anthropic Academy and sign in yourself if it asks. OpenAI's public video pages may not require sign-in.
2. Start the first lesson video. Click Chrome's puzzle-piece button, then **Video Transcriber**.
3. In **Saving into**, choose this exact folder:
   `/Users/anthony/Library/CloudStorage/GoogleDrive-<your Google account>/My Drive/Automation/Docs Scout/Media/Manual Inbox`.
4. Select the lesson video and click the extension's download/transcribe button.

That is the entire part Docs Scout cannot do for you: your own sign-in when required and one
deliberate capture click per lesson. The next Sunday run imports the finished video + Markdown pair, copies the
readable transcript into the private archive, and adds its source, media path, engine and
capture date to [ARCHIVE-TOC.md](../ARCHIVE-TOC.md). It does not copy cookies, store a
password, accept a cookie file, or automate authentication. A course stays marked **partial**
after the first capture, so its other lessons remain visible and actionable. The private archive
uses the final media filename plus a stable path hash, so two captures with the same course URL
and lesson title remain separate instead of overwriting one transcript.

Sunday also attempts no more than one eligible public Supabase video. A temporary failure waits
1 hour, then 4 hours, then 12 hours before retrying. An unreadable transcript keeps the video but
writes no transcript, archive row or TOC row; its queue status becomes **needs-review**. Requeue a
public item deliberately with `node archive/videos.mjs --retry ITEM_ID`.

The full waiting list is at
`/Users/anthony/Projects/docs-scout/data/video-queue/WAITING-ON-ANTHONY.md` on this Mac.

## Reading a fact sheet

```
[7] brief=web-stack  area=supabase  tier=official  source=supabase-changelog
    date=2026-07-23
    title=Migration of the Management API logs.all endpoint
    url=https://supabase.com/changelog/48235-migration-…
    text:
      The logs.all Management API endpoint is being removed on 23rd September 2026 …
```

- The number in brackets is the point. Every sentence in a future brief will point at one
  of these, so you can always check where something came from.
- `brief` says which of the three Sunday briefs it will end up in.
- The bottom of the sheet lists any source that failed. If a source dies, it says so — it
  does not quietly go missing.

## The one thing to know

**Silence means healthy.** This system never pings to tell you nothing happened. If it is
quiet on a weekday, that is the correct outcome, not a broken job.

## When something looks wrong

- *"It printed nothing new but I know Vercel shipped something"* — run it again with
  `--reset vercel-changelog` first, and it will forget and look again from scratch.
- *"A source says FAILED"* — that is the honest answer, and one dead source never stops the
  others. If the same one fails for a week, its adapter needs a look.
- *"Did today's run actually happen?"* — check `~/Automation/heartbeats.jsonl` for a line
  with `"job":"docs-scout-daily"` (or `"docs-scout-weekly"` on a Sunday). `"ok":true` means
  it ran cleanly (silence or an alert both count as clean); `"ok":false` means something
  degraded — a failed source, a brief that fell back to the raw list, a push that did not
  go through — and the line says which. Watchman flags a job that stops running at all.
- *"Sunday came and went with no ping"* — either nothing changed anywhere (possible, but
  unlikely across twenty-one sources) or the job did not run. The briefs are written either
  way, so look in `digests/` first: if this week's three files are there, the run worked and
  the week really was quiet.
- *"The Word copies did not appear in Drive"* — the markdown always ships regardless; the
  Word step is best effort. Check that Google Drive is actually mounted (open
  `~/Library/CloudStorage/`), then run `node writer/weekly.mjs --no-collect` to rebuild
  from what the week already saved, without re-fetching anything.
- *"The text archive looks incomplete"* — run `npm run archive:verify`. If it names a Drive
  mismatch, make sure Google Drive is mounted and run `npm run archive` from
  `/Users/anthony/Projects/docs-scout`; the last verified local and GitHub copies remain safe.
- *"A course video is still waiting"* — open
  `/Users/anthony/Projects/docs-scout/data/video-queue/WAITING-ON-ANTHONY.md`; it names the
  signed-in page and four clicks. Leave the finished video and matching `.md` transcript in
  the exact Manual Inbox folder, then the next Sunday run imports it. The course remains listed
  as partial so you can repeat the same four steps for another lesson.
- *"A public video says needs-review"* — the media is still safe in Drive, but no unreadable
  text was indexed. Inspect or replace the media, then run
  `cd /Users/anthony/Projects/docs-scout && node archive/videos.mjs --retry ITEM_ID`.
- *"I want to see today's full run without waiting for 08:20"* — `node writer/daily.mjs
  --dry-run` runs the real thing (fetch, triage, the double-gate) but never sends a real
  notification and saves nothing, so it's safe to run any time; the 08:20 run still sees
  the same facts.
