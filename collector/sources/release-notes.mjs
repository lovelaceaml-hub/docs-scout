/**
 * Release-note pages — one long page per publisher, with a dated section per
 * release. See ../lib/datedpage.mjs for why they are split by date.
 *
 * Three pages, all verified live 2026-07-31:
 *
 *   claude-api    docs.claude.com/en/release-notes/api.md — clean markdown,
 *                 `### July 24, 2026` headings. NOTE: it 308-redirects to
 *                 platform.claude.com/docs/en/release-notes/overview.md. The
 *                 redirect is followed rather than hard-coded, and the new
 *                 target is logged when it changes.
 *   claude-app    support.claude.com/en/articles/12138966-release-notes — the
 *                 Claude apps (desktop, mobile, web). HTML with `<h3>` dated
 *                 headings under `<h2>` months. This is the ONLY working source
 *                 for Claude app news: docs.claude.com/en/release-notes/
 *                 claude-apps.md answers 200 with HTML and simply redirects
 *                 here, which is a trap the content-type assert catches.
 *   firebase      firebase.google.com/support/releases — 1.5MB of server-
 *                 rendered HTML with `<h2>` dated headings. It is big, and it
 *                 is the only place Firebase SDK releases are written down.
 *
 * THE FIRST LOOK IS SILENT. These pages carry two years of history; seeding one
 * would announce a hundred "new" releases on the day the adapter was written.
 *
 * A REVISED ENTRY IS REPORTED AGAIN. Publishers edit yesterday's notes, and that
 * edit is usually the correction that matters ("this is a breaking change").
 * The key carries the new hash so the ledger sees a genuinely new item, and the
 * title says "(revised)" so nobody thinks it shipped twice. `ctx.churn` guards
 * the case where a page rewrites itself on every poll.
 */
import { datedEntries } from "../lib/datedpage.mjs";
import { looksMissing } from "../lib/mdpage.mjs";
import { sinceDate } from "../lib/traction.mjs";

export const id = "release-notes";
export const title = "Release-note pages";
export const area = "ai-news";
export const brief = "ai-news";
export const tier = "official";
export const modes = ["daily", "weekly"];

export async function collect(ctx) {
  const pages = (ctx.cfg.pages || []).filter((p) => p.enabled !== false);
  if (pages.length === 0) throw new Error("release-notes has no `pages` configured");

  const windowDays = ctx.cfg.windowDays ?? 45;
  const cutoff = sinceDate(ctx.now, windowDays);
  const maxPerPage = ctx.cfg.maxPerPage ?? 6;
  const maxChars = ctx.cfg.maxChars ?? 3000;

  ctx.state.pages = ctx.state.pages || {};

  const collected = [];
  const notes = [];
  const failures = [];
  let seenCount = 0;

  for (const page of pages) {
    const pageState = (ctx.state.pages[page.id] = ctx.state.pages[page.id] || {});
    const format = page.format === "markdown" ? "markdown" : "html";

    let res;
    try {
      res = await ctx.fetchText(page.url, {
        expect: format,
        conditional: pageState,
        accept: format === "markdown" ? "text/markdown, text/plain;q=0.9" : "text/html",
      });
    } catch (err) {
      failures.push(`${page.id} (${err.kind || "error"}: ${err.message})`);
      continue;
    }

    if (res.notModified) {
      ctx.churn.observe(page.id, false);
      notes.push(`${page.id}: unchanged`);
      continue;
    }

    if (res.finalUrl && res.finalUrl !== page.url && res.finalUrl !== pageState.finalUrl) {
      // Following a redirect is fine; not noticing one moved is not.
      notes.push(`${page.id}: now served from ${res.finalUrl}`);
      pageState.finalUrl = res.finalUrl;
    }

    if (format === "markdown" && looksMissing(res.body)) {
      failures.push(`${page.id} (200 with a "not found" body — the URL has moved)`);
      continue;
    }

    const entries = datedEntries(res.body, format, { maxChars });
    seenCount += entries.length;

    if (entries.length === 0) {
      // Dated headings are the entire mechanism. None means the page was
      // restructured, and recording that as "no releases" would be a lie.
      failures.push(`${page.id} (found no dated headings in ${res.body.length} bytes — the page's shape has changed)`);
      continue;
    }

    const known = pageState.entries || {};
    const fresh = [];
    for (const e of entries) {
      if (!(e.date in known)) fresh.push({ ...e, revised: false });
      else if (known[e.date] !== e.hash) fresh.push({ ...e, revised: true });
    }

    const seeded = Boolean(pageState.seeded);
    const recent = fresh.filter((e) => e.date >= cutoff);

    // State keeps every date, so history cannot re-announce itself; only the
    // window decides what is worth telling Anthony about. The exception is an
    // entry past the per-run cap: it was not reported, so it is not recorded
    // as seen (a revised one keeps its old hash) and the next run reports it.
    const deferred = new Set(seeded ? recent.slice(maxPerPage).map((e) => e.date) : []);
    const nextState = {};
    for (const e of entries) if (!deferred.has(e.date)) nextState[e.date] = e.hash;
    pageState.entries = { ...known, ...nextState };
    if (deferred.size > 0) {
      // A 304 next run would hide the deferred entries, so the validators go.
      pageState.etag = null;
      pageState.lastModified = null;
    }

    if (!seeded) {
      pageState.seeded = true;
      notes.push(`${page.id}: first look — ${entries.length} dated entries recorded silently`);
      continue;
    }

    const churn = ctx.churn.observe(page.id, fresh.length > 0);
    if (churn.muted && !churn.justMuted) {
      notes.push(`${page.id}: muted — it has changed on ${churn.streak} consecutive polls`);
      continue;
    }
    if (churn.justMuted) {
      notes.push(`${page.id}: changes on every poll; muting it after this one`);
    }

    if (fresh.length > recent.length) {
      notes.push(`${page.id}: ${fresh.length - recent.length} entry(ies) older than ${windowDays} days ignored`);
    }

    for (const e of recent.slice(0, maxPerPage)) {
      collected.push({
        // The hash is in the key only for a revision, so a normal entry keeps a
        // stable id and cannot be re-announced by an invisible whitespace change.
        key: e.revised ? `release-notes:${page.id}:${e.date}#${e.hash}` : `release-notes:${page.id}:${e.date}`,
        title: `${page.label} — ${e.heading}${e.revised ? " (revised)" : ""}`,
        url: page.url,
        published: `${e.date}T00:00:00.000Z`,
        text: [
          e.revised ? `This entry was already reported and has since been edited. Full current text:` : null,
          e.text,
        ]
          .filter(Boolean)
          .join("\n"),
        area: page.area || area,
        brief: page.brief || brief,
      });
    }
    if (recent.length > maxPerPage) {
      notes.push(`${page.id}: ${recent.length - maxPerPage} entry(ies) over the cap of ${maxPerPage}`);
    }
  }

  if (failures.length === pages.length) {
    throw new Error(`every release-notes page failed — ${failures.join(" | ")}`);
  }
  for (const f of failures) notes.push(`FAILED ${f}`);

  return { items: collected, seenCount, notes };
}
