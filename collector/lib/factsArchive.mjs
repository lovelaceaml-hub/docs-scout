/**
 * The week's memory.
 *
 * The ledger dedupes across runs, so anything the daily job already found is
 * NOT returned again on Sunday. Brief C makes that acute: most AI-news facts
 * arrive on a weekday, so a weekly brief built only from Sunday's own fetch
 * would be nearly empty of exactly the news it exists to report (Section 5's
 * build log, point 2). The fix is here — every run saves its facts, and Sunday
 * reads back everything since the last Sunday.
 *
 * Two formats, on purpose:
 *   - a `.json` sidecar beside each saved sheet — the exact in-memory facts,
 *     which is what Sunday actually wants;
 *   - the plain `.txt` sheet, parsed, used ONLY when a run has no sidecar
 *     (runs saved before this file existed, or a sidecar lost to a half-write).
 *     Parsing our own rendered text is a fallback, never the path.
 *
 * Nothing here calls a model, and nothing here summarises — which is why it
 * sits in the collector half even though the weekly writer is its only real
 * reader. Imports go writer -> collector, never the other way.
 */
import fs from "node:fs";
import path from "node:path";

/**
 * Stable identity for merging a week of runs. Same precedence as the alerts
 * ledger's alertKey: the source's own dedupe key first (every adapter sets
 * one), then the url, then source+title. Two runs that both saw the same item
 * must collapse to one bullet in a brief.
 */
export function factIdentity(fact) {
  if (fact.key) return `k:${fact.source}:${fact.key}`;
  if (fact.url) return `u:${fact.url}`;
  return `t:${fact.source}|${String(fact.title || "").replace(/\s+/g, " ").trim()}`;
}

/** `2026-07-31T17:18:48.123Z` -> `2026-07-31-17-18-48`, the stem every saved run shares. */
export function stemFor(now, mode) {
  return `${String(now).slice(0, 19).replace(/[:T]/g, "-")}-${mode}`;
}

/**
 * Write the structured copy of a run's facts. Deliberately separate from
 * renderFactSheet: the .txt is what Anthony reads, this is what next Sunday
 * reads, and neither is derived from the other.
 */
export function saveFactsSidecar({ dataDir, stem, mode, now, facts = [] }) {
  const dir = path.join(dataDir, "facts");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${stem}.json`);
  fs.writeFileSync(file, `${JSON.stringify({ version: 1, mode, generatedAt: now, facts }, null, 0)}\n`, "utf8");
  return file;
}

// ------------------------------------------------------------ reading back

const HEADER_KEYS = new Set(["date", "title", "url", "version"]);

/**
 * Parse a saved plain-text fact sheet back into facts. Only ever used for a
 * run with no sidecar. Tolerant by design — an unparseable block is skipped,
 * never fatal, because a legacy sheet is a bonus, not a dependency.
 */
export function parseFactSheet(text) {
  const lines = String(text || "").split("\n");
  const generated = (lines.find((l) => l.startsWith("generated:")) || "").slice("generated:".length).trim();

  const facts = [];
  let current = null;
  let inText = false;
  let body = [];

  const flush = () => {
    if (!current) return;
    current.text = body.join("\n").replace(/\s+$/, "");
    facts.push(current);
    current = null;
    body = [];
    inText = false;
  };

  for (const raw of lines) {
    const head = raw.match(/^\[(\d+)\]\s+(.*)$/);
    if (head) {
      flush();
      current = { text: "" };
      for (const pair of head[2].split(/\s{2,}/)) {
        const [k, ...rest] = pair.split("=");
        const key = (k || "").trim();
        const value = rest.join("=").trim();
        if (["brief", "area", "tier", "source"].includes(key)) current[key] = value;
      }
      continue;
    }
    if (!current) {
      if (raw.startsWith("=== SOURCES ===")) break;
      continue;
    }
    if (raw === "    text:") {
      inText = true;
      continue;
    }
    if (inText) {
      // The renderer indents the body by six spaces and blanks stay blank.
      if (/^\s*$/.test(raw)) {
        body.push("");
        continue;
      }
      if (raw.startsWith("      ")) {
        body.push(raw.slice(6));
        continue;
      }
      // Anything else ends the block (the next fact's header is caught above).
      inText = false;
    }
    const kv = raw.match(/^\s{4}([a-z]+)=(.*)$/);
    if (kv && HEADER_KEYS.has(kv[1])) {
      if (kv[1] === "date") current.published = kv[2].trim();
      else current[kv[1]] = kv[2].trim();
    }
  }
  flush();

  // A saved sheet carries no dedupe key (it was never rendered), so these
  // merge on url/title. That is the weaker branch and the reason sidecars exist.
  return { generatedAt: generated || null, facts: facts.filter((f) => f.title) };
}

function runTimestamp(file, parsedGeneratedAt) {
  if (parsedGeneratedAt && Number.isFinite(Date.parse(parsedGeneratedAt))) return parsedGeneratedAt;
  const m = path.basename(file).match(/^(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`;
  try {
    return fs.statSync(file).mtime.toISOString();
  } catch {
    return null;
  }
}

/**
 * Every saved run strictly newer than `since`, oldest first.
 *
 * @param {object} input
 * @param {string} input.dataDir
 * @param {string|null} [input.since]  ISO. Runs at or before this are skipped.
 * @param {(msg:string)=>void} [input.log]
 * @returns {{file:string, ts:string, mode:string, facts:object[], legacy:boolean}[]}
 */
export function readRunsSince({ dataDir, since = null, log = () => {} }) {
  const dir = path.join(dataDir, "facts");
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }

  // Only files a run actually saved. The weekly job also writes a combined
  // week sheet into this folder, and re-reading that would count every fact
  // twice — once from the run that found it and once from the merge.
  const RUN_FILE = /^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-(daily|weekly)\.(json|txt)$/;
  names = names.filter((n) => RUN_FILE.test(n));

  const sidecars = new Set(names.filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5)));
  const sinceMs = since && Number.isFinite(Date.parse(since)) ? Date.parse(since) : null;
  const runs = [];

  for (const name of names.sort()) {
    const file = path.join(dir, name);
    let ts = null;
    let facts = null;
    let mode = name.endsWith("-weekly.json") || name.endsWith("-weekly.txt") ? "weekly" : "daily";
    let legacy = false;

    if (name.endsWith(".json")) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        facts = Array.isArray(parsed?.facts) ? parsed.facts : [];
        ts = runTimestamp(file, parsed?.generatedAt);
        mode = parsed?.mode || mode;
      } catch (err) {
        // Fall back to the .txt sheet with the same stem. It sorts after the
        // .json, so dropping the stem from `sidecars` here lets it through.
        log(`week: could not read ${name}, trying its .txt sheet: ${err.message}`);
        sidecars.delete(name.slice(0, -5));
        continue;
      }
    } else if (name.endsWith(".txt") && !sidecars.has(name.slice(0, -4))) {
      try {
        const parsed = parseFactSheet(fs.readFileSync(file, "utf8"));
        facts = parsed.facts;
        ts = runTimestamp(file, parsed.generatedAt);
        legacy = true;
      } catch (err) {
        log(`week: could not parse ${name} — ${err.message}`);
        continue;
      }
    } else {
      continue;
    }

    if (!ts) continue;
    if (sinceMs !== null && Date.parse(ts) <= sinceMs) continue;
    runs.push({ file, ts, mode, facts: facts || [], legacy });
  }

  runs.sort((a, b) => a.ts.localeCompare(b.ts));
  return runs;
}

/**
 * Flatten a week of runs into one ordered, deduped list.
 *
 * Order is chronological — the week reads forward, which is also the order
 * Anthony lived it. `firstSeenAt` is carried so a brief can say when something
 * landed, and `runCount` so a re-reported item is visible rather than silently
 * collapsed.
 */
export function mergeRuns(runs) {
  const byId = new Map();
  for (const run of runs) {
    for (const fact of run.facts) {
      if (!fact || !fact.title) continue;
      const id = factIdentity(fact);
      const existing = byId.get(id);
      if (existing) {
        existing.runCount += 1;
        // A later run may have followed the link and got the full text where
        // an earlier one only had a blurb. Keep whichever says more.
        if (String(fact.text || "").length > String(existing.text || "").length) existing.text = fact.text;
        continue;
      }
      byId.set(id, { ...fact, firstSeenAt: run.ts, runCount: 1 });
    }
  }
  return [...byId.values()];
}

// ------------------------------------------------------------ the week marker

/**
 * When the last weekly brief was written. Everything saved after this instant
 * is "this week". A missing or unreadable marker falls back to `fallbackDays`
 * ago rather than to the beginning of time — a first run, or a corrupted
 * marker, must not sweep up three months of facts into one brief.
 */
export function readCursor(file, { now = new Date().toISOString(), fallbackDays = 8 } = {}) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (parsed?.lastRunAt && Number.isFinite(Date.parse(parsed.lastRunAt))) {
      return { since: parsed.lastRunAt, fromMarker: true };
    }
  } catch {
    /* no marker yet, or it is unreadable — both mean "use the window" */
  }
  const ms = Date.parse(now) - fallbackDays * 86400000;
  return { since: new Date(ms).toISOString(), fromMarker: false };
}

/**
 * Keep the fact folder bounded.
 *
 * A run saves a sheet, a sidecar and sometimes an HTML view — call it 300KB a
 * day — and this job is meant to run for years unattended. Only the current
 * week is ever read back, so anything older than `keepDays` is history nobody
 * consults; git holds the briefs that were written from it. Deliberately
 * generous (90 days by default) and deliberately narrow: it only ever removes
 * files whose names match a saved run or a combined week sheet, so an unrelated
 * file dropped into this folder is never touched.
 */
export function pruneOldRuns({ dataDir, now = new Date().toISOString(), keepDays = 90, log = () => {} }) {
  const dir = path.join(dataDir, "facts");
  const cutoff = Date.parse(now) - keepDays * 86400000;
  if (!Number.isFinite(cutoff)) return 0;
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  const OURS = /^(\d{4}-\d{2}-\d{2})-\d{2}-\d{2}-\d{2}-(daily|weekly)\.(json|txt|html)$|^week-(\d{4}-\d{2}-\d{2})-combined\.(txt|html)$/;
  let removed = 0;
  for (const name of names) {
    const m = name.match(OURS);
    if (!m) continue;
    const day = Date.parse(`${m[1] || m[4]}T00:00:00.000Z`);
    if (!Number.isFinite(day) || day >= cutoff) continue;
    try {
      fs.unlinkSync(path.join(dir, name));
      removed += 1;
    } catch (err) {
      log(`prune: could not remove ${name} — ${err.message}`);
    }
  }
  if (removed > 0) log(`prune: removed ${removed} fact file(s) older than ${keepDays} days`);
  return removed;
}

export function writeCursor(file, now) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ lastRunAt: now }, null, 2)}\n`, "utf8");
}

export const _internal = { runTimestamp };
