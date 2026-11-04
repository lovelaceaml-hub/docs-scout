/**
 * The AI-news publishers who have no feed at all.
 *
 * Anthropic does not publish RSS — not for anthropic.com/news, not for
 * /engineering, not anywhere (checked in the plan, re-checked here). Black
 * Forest Labs has no feed either. What all three have is a listing page whose
 * posts are ordinary server-rendered links, which is enough: diff the list of
 * links, and when one appears, go and read it.
 *
 * This is deliberately the same shape as the academy watchers from Section 2 —
 * `catalogLinks` + `diffCatalog` + a follow-up fetch — because the problem is
 * the same problem. What differs is that a news post is worth reading in full,
 * so every new link is followed, and the cap is what keeps that bounded.
 *
 * THE FIRST LOOK IS SILENT (diffCatalog seeds), or day one announces fourteen
 * Anthropic posts going back three months.
 *
 * WHAT THE ANCHOR TEXT IS GOOD FOR. These cards render as "Jul 24, 2026Product
 * Introducing Claude Opus 5" — no separator, because the date, the category and
 * the title are three elements with no whitespace between them. That is enough
 * to recover a published date without a second fetch, and the title is cleaned
 * up from the article's own og:title when we follow the link.
 */
import { catalogLinks, diffCatalog, pageSummary } from "../lib/catalog.mjs";
import { readableText } from "../lib/scrape.mjs";
import { findDate, dateRegex } from "../lib/datedpage.mjs";

export const id = "ai-news-pages";
export const title = "AI news (no-feed publishers)";
export const area = "ai-news";
export const brief = "ai-news";
export const tier = "official";
export const modes = ["daily", "weekly"];

/**
 * `Jul 24, 2026Product Introducing Claude Opus 5` → `2026-07-24`, or null.
 *
 * The month has to be matched BY NAME. "AnnouncementsJul 9, 2026" has no space
 * before the month, so a "some letters, then a space" pattern happily matches
 * "sJul" and comes back with nothing. See lib/datedpage.mjs.
 */
export function dateFromLabel(label) {
  return findDate(label);
}

/** The anchor text with the date and the category chip taken off. */
export function cleanLabel(label, categories = []) {
  let s = String(label ?? "").replace(/\s+/g, " ").trim();
  s = s.replace(/^[-•\s]+/, "");
  s = s.replace(dateRegex(), " ");
  for (const c of categories) s = s.replace(new RegExp(`\\b${c}\\b`, "gi"), " ");
  return s.replace(/\s+/g, " ").trim();
}

export async function collect(ctx) {
  const sites = (ctx.cfg.sites || []).filter((s) => s.enabled !== false);
  if (sites.length === 0) throw new Error("ai-news-pages has no `sites` configured");

  const maxTextChars = ctx.cfg.maxTextChars ?? 6000;
  ctx.state.sites = ctx.state.sites || {};

  const collected = [];
  const notes = [];
  const failures = [];
  let seenCount = 0;

  for (const site of sites) {
    const siteState = (ctx.state.sites[site.id] = ctx.state.sites[site.id] || {});

    let res;
    try {
      res = await ctx.fetchText(site.url, { expect: "html", conditional: siteState });
    } catch (err) {
      failures.push(`${site.id} (${err.kind || "error"}: ${err.message})`);
      continue;
    }

    if (res.notModified) {
      ctx.churn.observe(site.id, false);
      notes.push(`${site.id}: unchanged`);
      continue;
    }

    const entries = catalogLinks(res.body, {
      base: site.url,
      include: new RegExp(site.include),
      exclude: site.exclude ? new RegExp(site.exclude) : undefined,
    });
    seenCount += entries.length;

    if (entries.length === 0) {
      failures.push(`${site.id} (found no post links in ${res.body.length} bytes — the page's markup has changed)`);
      continue;
    }

    const { seeding, appeared } = diffCatalog(siteState, entries);
    if (seeding) {
      notes.push(`${site.id}: first look — ${entries.length} posts recorded silently`);
      continue;
    }

    const churn = ctx.churn.observe(site.id, appeared.length > 0);
    if (churn.muted && !churn.justMuted) {
      notes.push(`${site.id}: muted — new links on ${churn.streak} consecutive polls`);
      continue;
    }

    if (appeared.length === 0) {
      notes.push(`${site.id}: no new posts`);
      continue;
    }

    const cap = site.maxPerRun ?? 4;
    const kept = appeared.slice(0, cap);
    if (appeared.length > kept.length) {
      notes.push(`${site.id}: ${appeared.length} new posts, reading the first ${kept.length}`);
      // diffCatalog has already recorded every new link as known. The ones past
      // the cap were not read, so forget them: the next run sees them as new.
      for (const entry of appeared.slice(cap)) delete siteState.entries[entry.url];
      // A 304 next run would hide them, so the validators go and the page is read again.
      siteState.etag = null;
      siteState.lastModified = null;
    }

    for (const entry of kept) {
      const label = cleanLabel(entry.text, site.categories || []);
      let title = label || entry.url;
      let text = "";

      try {
        const article = await ctx.fetchText(entry.url, { expect: "html", allow404: true });
        if (article.missing) {
          notes.push(`${site.id}: ${entry.url} 404'd on the follow-up`);
        } else {
          const summary = pageSummary(article.body, { maxChars: 400 });
          if (summary.title) title = summary.title;
          const full = readableText(article.body, { preferClass: "prose", preferTags: ["article", "main"] });
          text = full.length > maxTextChars ? `${full.slice(0, maxTextChars)}…` : full;
        }
      } catch (err) {
        notes.push(`${site.id}: could not read ${entry.url} (${err.kind || "error"}) — headline only`);
      }

      collected.push({
        key: `ai-news-pages:${entry.url}`,
        title: `${site.label}: ${title}`,
        url: entry.url,
        published: dateFromLabel(entry.text) ? `${dateFromLabel(entry.text)}T00:00:00.000Z` : null,
        text: text || `Listed on ${site.url} as "${label}". The post itself could not be read.`,
        area: site.area || area,
        brief: site.brief || brief,
        tier: site.tier || tier,
      });
    }
  }

  if (failures.length === sites.length) {
    throw new Error(`every no-feed publisher failed — ${failures.join(" | ")}`);
  }
  for (const f of failures) notes.push(`FAILED ${f}`);

  return { items: collected, seenCount, notes };
}
