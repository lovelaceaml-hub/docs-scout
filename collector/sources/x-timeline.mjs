/**
 * One X (Twitter) timeline, read through a Nitter mirror.
 *
 * WHY THIS EXISTS AND WHY IT IS THE ONLY X SOURCE. The plan excluded X outright
 * — "no reliable unauthenticated access" — and that is still true of x.com
 * itself: it answers 200 with a JavaScript shell and no post text in the HTML,
 * for every user agent. Anthony asked (2026-07-31) for Tibo, who runs Codex at
 * OpenAI and says things there before they reach any changelog, and supplied the
 * surface that works: xcancel.com, a Nitter instance that renders the timeline
 * server-side — full post text AND the engagement counts.
 *
 * Those counts matter more than they look. Reddit's Atom feed publishes no score
 * at all (Section 4), so its cap has to stand in for a traction filter. Here we
 * get real numbers back, so a genuine threshold applies again: a throwaway reply
 * with 40 likes stays out of the brief and a post with nine thousand does not.
 *
 * WHAT WILL GO WRONG, AND WHAT HAPPENS THEN. Nitter instances rate-limit, break
 * and disappear — that is the whole reason the plan avoided them. So:
 *   · `mirrors` is a LIST, tried in order, and the one that answers is used.
 *   · A handle that fails is a note, never a dead run. This source is weekly and
 *     community-tier; a missing week costs one section of one brief.
 *   · If the markup ever stops yielding posts, that is reported as a failure
 *     rather than recorded as a quiet week. A watcher that goes silent when it
 *     breaks is worse than no watcher.
 *   · The RSS path is deliberately not used: xcancel's /rss answers 200 with an
 *     "RSS reader not yet whitelisted!" feed, which is a 200 that means no.
 *
 * (istibosleeping.com, the other link Anthony sent, is a parody status page
 * built on this same public timeline. It is a joke about whether Tibo is awake,
 * and it carries no product news this source does not already have in full.)
 */
import { htmlToText } from "../lib/scrape.mjs";
import { decodeEntities } from "../lib/xml.mjs";
import { passesTraction, capPerGroup, describeTraction, sinceUnix } from "../lib/traction.mjs";

export const id = "x-timeline";
export const title = "X timelines";
export const area = "codex";
export const brief = "ai-tools";
export const tier = "community";
export const modes = ["weekly"];

const ITEM = /<div class="timeline-item[^"]*"[\s\S]*?(?=<div class="timeline-item|<div class="show-more|<\/div>\s*<\/div>\s*<\/div>\s*<footer)/g;

/** "1,688" → 1688. Nitter writes "1.6K" once a count passes a thousand on some skins. */
export function parseCount(raw) {
  const s = String(raw ?? "").trim().replace(/,/g, "");
  const m = s.match(/^(\d+(?:\.\d+)?)([KMkm])?$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const mult = m[2] ? (m[2].toLowerCase() === "k" ? 1000 : 1000000) : 1;
  return Math.round(n * mult);
}

/**
 * Pull the posts out of a Nitter profile page.
 *
 * Retweets and pinned posts are dropped: a retweet is somebody else's words
 * arriving without their context, and a pinned post is permanently at the top
 * and would be "new" only once but present forever.
 *
 * @returns {Array<{id, url, text, published, metrics, isReply}>}
 */
export function parseTimeline(html, { handle, mirror }) {
  const src = String(html ?? "");
  const out = [];

  for (const block of src.match(ITEM) || []) {
    if (/class="retweet-header"/.test(block)) continue;
    if (/class="pinned"/.test(block)) continue;

    const link = block.match(/<a class="tweet-link" href="\/([^/]+)\/status\/(\d+)/);
    if (!link) continue;
    const [, author, statusId] = link;

    const contentMatch = block.match(/<div class="tweet-content[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const text = contentMatch ? htmlToText(contentMatch[1]) : "";
    if (!text) continue;

    const dateMatch = block.match(/<span class="tweet-date"><a[^>]*title="([^"]+)"/);
    let published = null;
    if (dateMatch) {
      // "Jul 31, 2026 · 4:53 AM UTC"
      const t = Date.parse(decodeEntities(dateMatch[1]).replace("·", ""));
      if (Number.isFinite(t)) published = new Date(t).toISOString();
    }

    const stat = (icon) => {
      const m = block.match(new RegExp(`<span class="icon-${icon}"[^>]*></span>\\s*([\\d.,KMkm]+)`));
      return m ? parseCount(m[1]) : null;
    };

    out.push({
      id: statusId,
      author,
      url: `https://x.com/${author}/status/${statusId}`,
      mirrorUrl: `${mirror}/${author}/status/${statusId}`,
      text,
      published,
      isReply: author.toLowerCase() !== String(handle).toLowerCase(),
      metrics: {
        comments: stat("comment"),
        score: stat("heart"),
        reposts: stat("retweet"),
      },
    });
  }

  return out;
}

export async function collect(ctx) {
  const handles = (ctx.cfg.handles || []).filter((h) => h.enabled !== false);
  if (handles.length === 0) throw new Error("x-timeline has no `handles` configured");

  const mirrors = ctx.cfg.mirrors || ["https://xcancel.com"];
  const thresholds = ctx.cfg.thresholds || {};
  const cap = ctx.cfg.maxPerHandle ?? 3;
  const windowDays = ctx.cfg.windowDays ?? 8;
  const since = sinceUnix(ctx.now, windowDays) * 1000;
  const maxChars = ctx.cfg.maxChars ?? 1500;

  const collected = [];
  const notes = [];
  const failures = [];
  let seenCount = 0;

  for (const entry of handles) {
    const handle = String(entry.handle).replace(/^@/, "");

    let html = null;
    let usedMirror = null;
    const tried = [];
    for (const mirror of mirrors) {
      try {
        const res = await ctx.fetchText(`${mirror}/${encodeURIComponent(handle)}`, { expect: "html" });
        html = res.body;
        usedMirror = mirror;
        break;
      } catch (err) {
        tried.push(`${mirror} (${err.kind || "error"})`);
      }
    }

    if (!html) {
      failures.push(`@${handle}: no mirror answered — ${tried.join(", ")}`);
      continue;
    }
    if (usedMirror !== mirrors[0]) {
      notes.push(`@${handle}: served by the fallback mirror ${usedMirror}`);
    }

    const posts = parseTimeline(html, { handle, mirror: usedMirror });
    seenCount += posts.length;

    if (posts.length === 0) {
      failures.push(
        `@${handle}: ${usedMirror} answered ${html.length} bytes with no readable posts — ` +
          `either the mirror is rate-limiting or its markup has changed`,
      );
      continue;
    }

    const recent = posts.filter((p) => {
      if (entry.includeReplies !== true && p.isReply) return false;
      if (!p.published) return true;
      return Date.parse(p.published) >= since;
    });

    const passed = recent
      .filter((p) => passesTraction(p.metrics, thresholds))
      .sort((a, b) => (b.metrics.score ?? 0) - (a.metrics.score ?? 0));

    const { kept, dropped } = capPerGroup(passed, () => handle, cap);
    notes.push(
      `@${handle}: ${posts.length} posts, ${passed.length} cleared the threshold` +
        (dropped > 0 ? `, kept the top ${kept.length}` : ""),
    );

    for (const p of kept) {
      collected.push({
        key: `x:${p.id}`,
        title: `${entry.label || `@${handle}`}: ${p.text.split("\n")[0].slice(0, 90)}`,
        url: p.url,
        published: p.published,
        text: [
          p.text.length > maxChars ? `${p.text.slice(0, maxChars)}…` : p.text,
          describeTraction(p.metrics),
          `Posted on X by @${handle}${entry.who ? ` (${entry.who})` : ""}. Read without an account: ${p.mirrorUrl}`,
        ]
          .filter(Boolean)
          .join("\n\n"),
        area: entry.area || area,
        brief: entry.brief || brief,
      });
    }
  }

  if (failures.length === handles.length) {
    throw new Error(`every X timeline failed — ${failures.join(" | ")}`);
  }
  for (const f of failures) notes.push(`FAILED ${f}`);

  return { items: collected, seenCount, notes };
}
