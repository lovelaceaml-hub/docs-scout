/**
 * Hacker News, through the Algolia search API.
 *
 * https://hn.algolia.com/api/v1/search_by_date?query="claude code"&tags=story
 *   &numericFilters=created_at_i%3E<unix>&restrictSearchableAttributes=title
 *
 * FOUR DETAILS, EACH OF WHICH BREAKS THE SOURCE IF DROPPED:
 *
 *   1. `%3E`, NEVER a raw `>`. A literal `>` in numericFilters is answered with
 *      HTTP 400 (verified 2026-07-31). Every URL here is built with
 *      URLSearchParams, which encodes it correctly and cannot be forgotten.
 *   2. `restrictSearchableAttributes=title`. Without it Algolia matches the
 *      story text and comments too, and "vercel" starts returning every thread
 *      where somebody mentioned deploying something.
 *   3. `search_by_date`, not `search`. Relevance ranking would keep handing back
 *      the same famous 2023 thread every week; we want this week's stories and
 *      then our own traction filter.
 *   4. THE THRESHOLD IS APPLIED HERE, NOT IN THE QUERY. Algolia can filter on
 *      points, but a story's score climbs for a day or two after it is posted —
 *      filtering server-side would permanently miss anything we happened to see
 *      early. Fetching the week and thresholding locally means a story that
 *      crosses 30 points on Wednesday still arrives on Sunday.
 *
 * Volumes at the configured thresholds, measured live 2026-07-31 over one week:
 * "claude code" 67 hits → 5 kept, "codex" 41 → 2, "vercel" 2 → 1,
 * "supabase" 3 → 1, "next.js" 3 → 0. Roughly ten items a week, which is what
 * a community section should cost.
 */
import { passesTraction, capPerGroup, describeTraction, sinceUnix } from "../lib/traction.mjs";
import { htmlToText } from "../lib/scrape.mjs";

export const id = "hn-algolia";
export const title = "Hacker News";
export const area = "community";
export const brief = "ai-tools";
export const tier = "community";
export const modes = ["weekly"];

const ENDPOINT = "https://hn.algolia.com/api/v1/search_by_date";

/**
 * Build one query URL. `numericFilters` goes through URLSearchParams so the
 * `>` is percent-encoded — the single most important line in this file.
 */
export function buildUrl(phrase, sinceSec, { hitsPerPage = 100, extraFilters = [] } = {}) {
  const filters = [`created_at_i>${sinceSec}`, ...extraFilters];
  const params = new URLSearchParams({
    query: `"${phrase}"`,
    tags: "story",
    numericFilters: filters.join(","),
    restrictSearchableAttributes: "title",
    hitsPerPage: String(hitsPerPage),
  });
  return `${ENDPOINT}?${params.toString()}`;
}

export async function collect(ctx) {
  const queries = (ctx.cfg.queries || []).filter((q) => q.enabled !== false);
  if (queries.length === 0) throw new Error("hn-algolia has no `queries` configured");

  const days = ctx.cfg.windowDays ?? 8;
  const since = sinceUnix(ctx.now, days);
  const cap = ctx.cfg.maxPerQuery ?? 5;
  const defaults = ctx.cfg.thresholds || {};

  const collected = [];
  const notes = [];
  const failures = [];
  let seenCount = 0;

  for (const q of queries) {
    const url = buildUrl(q.phrase, since, { hitsPerPage: ctx.cfg.hitsPerPage ?? 100 });

    let res;
    try {
      // No conditional GET: the query embeds a moving timestamp, so every run
      // is a different URL and an ETag would never match anyway.
      res = await ctx.fetchText(url, { expect: "json", accept: "application/json" });
    } catch (err) {
      failures.push(`"${q.phrase}" (${err.kind || "error"})`);
      continue;
    }

    let hits;
    try {
      hits = JSON.parse(res.body).hits || [];
    } catch (err) {
      failures.push(`"${q.phrase}" (unparseable JSON: ${err.message})`);
      continue;
    }
    seenCount += hits.length;

    const thresholds = { ...defaults, ...(q.thresholds || {}) };
    const passed = hits
      .map((h) => ({ h, metrics: { score: h.points ?? 0, comments: h.num_comments ?? 0 } }))
      .filter(({ metrics }) => passesTraction(metrics, thresholds))
      .sort((a, b) => b.metrics.score - a.metrics.score);

    // A query may carry its own cap. The unfiltered ones (ollama, llama.cpp,
    // midjourney — phrases too rare on HN to clear 30 points) take a tighter
    // one, since for them the cap IS the whole filter.
    const queryCap = q.maxPerQuery ?? cap;
    const { kept, dropped } = capPerGroup(passed, () => q.phrase, queryCap);
    if (dropped > 0) notes.push(`"${q.phrase}": ${dropped} over the cap of ${queryCap}`);

    for (const { h, metrics } of kept) {
      const discussion = `https://news.ycombinator.com/item?id=${h.objectID}`;
      collected.push({
        // objectID is HN's own story id and never changes.
        key: `hn:${h.objectID}`,
        title: h.title || h.story_title || "(untitled HN story)",
        // The link people actually want is the article; the discussion is in the text.
        url: h.url || discussion,
        published: h.created_at || null,
        text: [
          describeTraction(metrics),
          h.url ? `Link: ${h.url}` : null,
          `Discussion: ${discussion}`,
          h.author ? `Posted by ${h.author}` : null,
          // Ask HN / Show HN bodies arrive as HTML with escaped entities, and
          // HN separates paragraphs with a bare <p> that is never closed — so
          // the opening tag has to become the break, or sentences run together.
          htmlToText(String(h.story_text || "").replace(/<p>/gi, "\n\n")) || null,
        ]
          .filter(Boolean)
          .join("\n"),
        area: q.area || area,
        brief: q.brief || brief,
      });
    }
  }

  if (failures.length === queries.length) {
    throw new Error(`every HN query failed — ${failures.join(", ")}`);
  }
  for (const f of failures) notes.push(`FAILED ${f}`);

  return { items: collected, seenCount, notes };
}
