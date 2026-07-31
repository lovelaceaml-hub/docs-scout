/**
 * The traction prefilter — the no-AI gate that stands between the community
 * firehose and Anthony's Sunday brief.
 *
 * r/ClaudeAI alone posts hundreds of times a week and anthropics/claude-code
 * takes roughly 290 issues a day. None of that is worth a model's attention,
 * let alone Anthony's. Two mechanisms, applied in this order:
 *
 *   1. THRESHOLDS — any-of, never all-of. A post with 400 points and 3
 *      comments is a real signal, and so is one with 8 points and 60 comments;
 *      requiring both would throw away most of what matters. A threshold set
 *      to null or absent is simply not asked about.
 *   2. CAPS — a hard "top 5 per product/repo/list". Thresholds keep quality up;
 *      caps keep a brief finite on the week something goes viral. Without the
 *      cap, one popular release turns Sunday into forty bullets.
 *
 * Sources with no numbers at all (Reddit's Atom feed publishes neither score
 * nor comment count) pass the threshold step by definition — for those the cap
 * IS the filter, and the source is expected to ask its provider for a ranked
 * list rather than a chronological one.
 */

/**
 * Does this item clear its thresholds?
 *
 * @param {{score?:number|null, comments?:number|null, reactions?:number|null, upvotes?:number|null}} metrics
 * @param {{minScore?:number|null, minComments?:number|null, minReactions?:number|null, minUpvotes?:number|null}} thresholds
 * @returns {boolean}
 */
export function passesTraction(metrics = {}, thresholds = {}) {
  const legs = [
    ["score", "minScore"],
    ["comments", "minComments"],
    ["reactions", "minReactions"],
    ["upvotes", "minUpvotes"],
  ];

  let asked = 0;
  for (const [metricKey, thresholdKey] of legs) {
    const min = thresholds[thresholdKey];
    if (min === null || min === undefined) continue;
    asked += 1;
    const value = metrics[metricKey];
    if (Number.isFinite(value) && value >= min) return true;
  }

  // Nothing was asked — either the source publishes no numbers, or the config
  // deliberately turned the thresholds off. Let it through; the cap decides.
  return asked === 0;
}

/**
 * Keep at most `cap` items per group, preserving the order given. The caller
 * sorts first — this does not know what "best" means for a given source.
 *
 * @param {object[]} items
 * @param {(item:object)=>string} groupOf
 * @param {number} cap
 * @returns {{kept: object[], dropped: number}}
 */
export function capPerGroup(items, groupOf, cap) {
  if (!Number.isFinite(cap) || cap <= 0) return { kept: items.slice(), dropped: 0 };
  const counts = new Map();
  const kept = [];
  let dropped = 0;
  for (const item of items) {
    const g = groupOf(item);
    const n = counts.get(g) || 0;
    if (n >= cap) {
      dropped += 1;
      continue;
    }
    counts.set(g, n + 1);
    kept.push(item);
  }
  return { kept, dropped };
}

/**
 * "96 points · 76 comments" — the one line that tells a reader (and the writer
 * model) why a community item earned its place. Empty string when the source
 * publishes no numbers, so nothing invents a figure it never fetched.
 */
export function describeTraction(metrics = {}) {
  const parts = [];
  if (Number.isFinite(metrics.score)) parts.push(`${metrics.score} points`);
  if (Number.isFinite(metrics.upvotes)) parts.push(`${metrics.upvotes} upvotes`);
  if (Number.isFinite(metrics.reactions)) parts.push(`${metrics.reactions} reactions`);
  if (Number.isFinite(metrics.comments)) parts.push(`${metrics.comments} comments`);
  return parts.join(" · ");
}

/** The unix second N days before `nowIso` — every community source is time-windowed. */
export function sinceUnix(nowIso, days) {
  const now = Date.parse(nowIso);
  const base = Number.isFinite(now) ? now : Date.now();
  return Math.floor((base - days * 86400 * 1000) / 1000);
}

/** `YYYY-MM-DD`, N days back — GitHub's search API wants a date, not a timestamp. */
export function sinceDate(nowIso, days) {
  return new Date(sinceUnix(nowIso, days) * 1000).toISOString().slice(0, 10);
}
