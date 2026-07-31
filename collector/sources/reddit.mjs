/**
 * Reddit — the flakiest source in the project, and worth the trouble anyway.
 *
 * THREE THINGS ABOUT REDDIT THAT DECIDE THIS FILE'S SHAPE.
 *
 * 1. THERE IS NO SCORE. Reddit's JSON API — every host of it — answers 403 to
 *    anything that is not a logged-in browser (www, old, and api.reddit.com all
 *    verified 2026-07-31). Only the Atom feed is open, and Atom carries no
 *    score, no comment count and no stickied flag. So the plan's "≥50 score or
 *    ≥40 comments" cannot be measured here.
 *
 *    The honest substitute is to ask Reddit to do the ranking: `/top/.rss?t=week`
 *    returns the week's highest-scoring posts in order. Reddit's own sort IS the
 *    traction filter, and `maxPerSub` is the cap. What we lose is the ability to
 *    say "83 points" in the brief and the ability to skip a stickied megathread,
 *    which the Atom feed simply does not mark. Triage sees these as community
 *    items and can drop an announcement thread on its own.
 *
 * 2. 429s ARE NORMAL. Even a well-behaved caller gets empty 429s. Requests are
 *    spaced `spacingMs` apart (15s by default) and lib/http.mjs retries with
 *    backoff and honours Retry-After. A sub that still fails is skipped with a
 *    note; only every sub failing fails the source. A missing Reddit week costs
 *    the community section of one brief and nothing else.
 *
 * 3. THE USER AGENT MATTERS. `docs-scout/1.0` is served; a Mozilla-shaped UA is
 *    403'd as a scraper pretending to be a browser. The default UA comes from
 *    config.http and must stay honest.
 *
 * A sub that fails several runs in a row gets a loud note naming the exact
 * config key to switch off. It is NOT auto-disabled — a source going quiet on
 * its own is how a watcher lies to you (watchman doctrine: report, never fix).
 */
import { parseFeed } from "../lib/feeds.mjs";
import { capPerGroup } from "../lib/traction.mjs";

export const id = "reddit";
export const title = "Reddit";
export const area = "community";
export const brief = "ai-tools";
export const tier = "community";
export const modes = ["weekly"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `https://www.reddit.com/r/<sub>/top/.rss?t=week&limit=<n>` */
export function feedUrl(sub, { window = "week", limit = 25 } = {}) {
  return `https://www.reddit.com/r/${encodeURIComponent(sub)}/top/.rss?t=${encodeURIComponent(window)}&limit=${limit}`;
}

export async function collect(ctx) {
  const subs = (ctx.cfg.subs || []).filter((s) => s.enabled !== false);
  if (subs.length === 0) throw new Error("reddit has no `subs` configured");

  const spacingMs = ctx.cfg.spacingMs ?? 15000;
  const maxPerSub = ctx.cfg.maxPerSub ?? 5;
  const window = ctx.cfg.window ?? "week";
  const limit = ctx.cfg.limit ?? 25;
  const warnAfterFailures = ctx.cfg.warnAfterFailures ?? 3;

  ctx.state.subs = ctx.state.subs || {};

  const collected = [];
  const notes = [];
  const failures = [];
  let seenCount = 0;
  let first = true;

  for (const sub of subs) {
    // Serial, and spaced. Parallel requests here are how a temporary 429
    // becomes a permanent one.
    if (!first) await sleep(spacingMs);
    first = false;

    const name = sub.name;
    const subState = (ctx.state.subs[name] = ctx.state.subs[name] || {});
    const url = feedUrl(name, { window, limit });

    let res;
    try {
      res = await ctx.fetchText(url, {
        expect: "xml",
        conditional: subState,
        accept: "application/atom+xml, application/xml;q=0.9",
      });
    } catch (err) {
      subState.fails = (subState.fails || 0) + 1;
      subState.lastFailure = `${err.kind || "error"}: ${err.message}`;
      failures.push(`r/${name} (${err.kind || "error"})`);
      if (subState.fails >= warnAfterFailures) {
        notes.push(
          `r/${name} has failed ${subState.fails} runs in a row — if this keeps up, ` +
            `set sources.reddit.subs[name="${name}"].enabled to false in config/config.json`,
        );
      }
      continue;
    }

    subState.fails = 0;
    delete subState.lastFailure;

    if (res.notModified) {
      notes.push(`r/${name}: unchanged`);
      continue;
    }

    const { items } = parseFeed(res.body);
    seenCount += items.length;

    // Reddit ranked these; keep that order and let the cap do the filtering.
    // A sub can carry its own cap — r/LocalLLaMA is busier and less on-topic
    // than r/ClaudeCode, and that is a config decision, not a code one.
    const { kept, dropped } = capPerGroup(items, () => name, sub.maxPerSub ?? maxPerSub);
    if (dropped > 0) notes.push(`r/${name}: kept the top ${kept.length} of ${items.length}`);

    for (const item of kept) {
      // The Atom id is `t3_<base36>` — Reddit's own permanent post id, which is
      // exactly what the alerts ledger wants for dedupe.
      collected.push({
        key: item.key || item.url,
        title: `r/${name}: ${item.title}`,
        url: item.url,
        published: item.published,
        text: [`Top of the week in r/${name} (Reddit's own ranking; the feed publishes no score).`, item.text]
          .filter(Boolean)
          .join("\n\n"),
        area: sub.area || area,
        brief: sub.brief || brief,
      });
    }
  }

  if (failures.length === subs.length) {
    throw new Error(`every subreddit failed — ${failures.join(", ")}`);
  }
  for (const f of failures) notes.push(`FAILED ${f}`);

  return { items: collected, seenCount, notes };
}
