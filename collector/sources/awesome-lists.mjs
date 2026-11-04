/**
 * Curated "awesome-*" lists, watched for what gets ADDED.
 *
 * hesreallyhim/awesome-claude-code is 51,000 stars and a 123KB README; the
 * value in it for Anthony is not the list, it is the handful of entries that
 * appeared this week — somebody else has already done the filtering, and a
 * community that adds a tool to a list of that size has voted on it.
 *
 * HOW THE DIFF WORKS. The README's sha is checked first, so an unchanged list
 * costs one cheap call. When it has changed, the markdown is parsed into
 * `- [Name](url) — description` entries and compared against a stored set of
 * SHORT HASHES of the entry URLs — never the URLs themselves, and never the
 * content. 500 entries cost about 5KB of state. This is the same discipline
 * docs-pages.mjs uses for section hashes.
 *
 * THE FIRST LOOK IS SILENT. Seeding a 500-entry list would otherwise announce
 * 500 "new" tools on day one. The set is recorded, nothing is reported, and
 * every run after that reports only genuine additions.
 *
 * Each entry carries the nearest heading above it, so a new line reads
 * "under Hooks: …" rather than floating free.
 */
import { ghApi, GhError } from "../lib/gh.mjs";
import { capPerGroup } from "../lib/traction.mjs";
import { contentHash } from "../lib/http.mjs";

export const id = "awesome-lists";
export const title = "Awesome lists";
export const area = "community";
export const brief = "ai-tools";
export const tier = "community";
export const modes = ["weekly"];

const ENTRY = /^\s{0,6}[-*+]\s+\[([^\]]+)\]\(([^)\s]+)[^)]*\)\s*(.*)$/;
const HEADING = /^(#{2,4})\s+(.+?)\s*#*\s*$/;

/**
 * Pull `{ name, url, description, section }` out of a README's markdown list
 * items. Anything that is not a list item whose first thing is a link is not an
 * entry — that skips badges, tables of contents and prose links.
 */
export function parseEntries(markdown) {
  const out = [];
  let section = null;
  let inFence = false;

  for (const raw of String(markdown ?? "").split("\n")) {
    const line = raw.replace(/\r$/, "");

    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const h = HEADING.exec(line);
    if (h) {
      section = h[2].replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();
      continue;
    }

    const m = ENTRY.exec(line);
    if (!m) continue;
    const url = m[2].trim();
    // Anchors and relative links are navigation, not entries.
    if (!/^https?:\/\//i.test(url)) continue;

    out.push({
      name: m[1].trim(),
      url,
      // Descriptions carry their own markdown links ("by [name](url) — …").
      // Left in, the brief quotes link syntax at Anthony; the label is enough.
      description: m[3]
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/^[-–—:\s]+/, "")
        .trim(),
      section,
    });
  }
  return out;
}

/** Short, stable id for an entry — the URL, normalised, hashed to 8 hex chars. */
async function entryKey(url) {
  const norm = String(url)
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
  return (await contentHash(norm)).slice(0, 8);
}

export async function collect(ctx) {
  // Test seam — see github-issues.mjs. The runner never supplies ctx.gh.
  const api = ctx.gh?.ghApi || ghApi;

  const lists = (ctx.cfg.lists || []).filter((l) => l.enabled !== false);
  if (lists.length === 0) throw new Error("awesome-lists has no `lists` configured");

  const cap = ctx.cfg.maxPerList ?? 5;
  ctx.state.lists = ctx.state.lists || {};

  const collected = [];
  const notes = [];
  const failures = [];
  let seenCount = 0;

  for (const list of lists) {
    const repo = list.repo;
    const file = list.file || "README.md";
    const listState = (ctx.state.lists[repo] = ctx.state.lists[repo] || {});

    // Some lists are checked monthly rather than weekly. awesome-mac is 109,000
    // stars and is edited most days; a weekly diff of it is a stream of Mac
    // utilities, not news. The plan asks for monthly diffs on exactly these two.
    const everyDays = list.minDaysBetween ?? 0;
    if (everyDays > 0 && listState.lastChecked) {
      const daysSince = (Date.parse(ctx.now) - Date.parse(listState.lastChecked)) / 86400000;
      if (Number.isFinite(daysSince) && daysSince < everyDays) {
        notes.push(`${repo}: checked ${Math.floor(daysSince)} days ago, next check after ${everyDays}`);
        continue;
      }
    }
    listState.lastChecked = ctx.now;

    let meta;
    try {
      meta = await api(`repos/${repo}/contents/${file}`, { timeoutMs: ctx.cfg.timeoutMs ?? 60000 });
    } catch (err) {
      failures.push(`${repo} (${err instanceof GhError ? err.kind : "error"}: ${err.message})`);
      continue;
    }

    if (meta.sha && meta.sha === listState.sha) {
      notes.push(`${repo}: unchanged`);
      continue;
    }

    if (meta.encoding !== "base64" || typeof meta.content !== "string") {
      failures.push(`${repo} (contents API returned encoding "${meta.encoding}", expected base64)`);
      continue;
    }

    const markdown = Buffer.from(meta.content, "base64").toString("utf8");
    const entries = parseEntries(markdown);
    seenCount += entries.length;

    if (entries.length === 0) {
      // A parse that finds nothing in a list that definitely has entries means
      // the README's shape changed. Say so; do not record an empty set as truth.
      failures.push(`${repo} (parsed 0 entries from ${markdown.length} bytes — the README's format has changed)`);
      continue;
    }

    const keys = [];
    for (const e of entries) keys.push([await entryKey(e.url), e]);

    const known = new Set(listState.entries || []);
    const seeded = Boolean(listState.seeded);
    const fresh = keys.filter(([k]) => !known.has(k));

    // Only what this run reports is recorded as seen. Entries past the cap stay
    // unseen, so the next run reports them.
    const { kept, dropped } = seeded
      ? capPerGroup(fresh, () => repo, list.maxPerList ?? cap)
      : { kept: [], dropped: 0 };
    const reported = new Set(kept.map(([k]) => k));
    const deferred = new Set(seeded ? fresh.map(([k]) => k).filter((k) => !reported.has(k)) : []);

    listState.entries = keys.map(([k]) => k).filter((k) => !deferred.has(k));
    // While anything is deferred, the sha stays at its old value: the sha gate
    // would otherwise skip this README next run and the overflow would never come.
    if (deferred.size === 0) listState.sha = meta.sha;

    if (!seeded) {
      listState.seeded = true;
      notes.push(`${repo}: first look — ${entries.length} entries recorded silently`);
      continue;
    }

    if (fresh.length === 0) {
      notes.push(`${repo}: edited, but no new entries`);
      continue;
    }

    if (dropped > 0) notes.push(`${repo}: ${fresh.length} new entries, showing the first ${kept.length}`);

    for (const [, e] of kept) {
      collected.push({
        key: `awesome:${repo}:${await entryKey(e.url)}`,
        title: `${list.label || repo}: ${e.name}`,
        url: e.url,
        published: null,
        text: [
          `Newly added to ${repo}${e.section ? ` under "${e.section}"` : ""}.`,
          e.description || null,
          `List: https://github.com/${repo}`,
        ]
          .filter(Boolean)
          .join("\n"),
        area: list.area || area,
        brief: list.brief || brief,
      });
    }
  }

  if (failures.length === lists.length) {
    throw new Error(`every list failed — ${failures.join(" | ")}`);
  }
  for (const f of failures) notes.push(`FAILED ${f}`);

  return { items: collected, seenCount, notes };
}
