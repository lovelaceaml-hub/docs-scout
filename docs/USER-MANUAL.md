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
- **A full archive** of the docs and academy courses, videos transcribed, on Google Drive
  and in a private GitHub repo, with a table of contents.

## What works right now

Sections 1–3 of 11. The **collector** works, and the **daily job is now live** —
`com.anthony.docs-scout-daily` runs every morning at 08:20 on its own. Weekly briefs
(Section 6) are not built yet, so Sunday morning is still quiet; what runs today is the
same-day alert.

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
see it on your phone within a few seconds but the Mac banner appeared, the ntfy topic in The
Room's config is fine and the phone-side subscription is what's missing.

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
  with `"job":"docs-scout-daily"`. `"ok":true` means it ran cleanly (silence or an alert
  both count as clean); `"ok":false` means the AI triage step failed and fell back to a safe
  default — Watchman will flag it.
- *"I want to see today's full run without waiting for 08:20"* — `node writer/daily.mjs
  --dry-run` runs the real thing (fetch, triage, the double-gate) but never sends a real
  notification, so it's safe to run any time.
