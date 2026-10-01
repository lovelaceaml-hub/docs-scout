/**
 * What we have already reported.
 *
 * This is the difference between a brief and a firehose. A source may hand back
 * the same 200 changelog entries every single day; the ledger is what makes the
 * second run of the day say nothing at all.
 *
 * Keys are whatever the adapter says identifies an item — a GUID, a permalink,
 * a version number. Values are the ISO date we first saw it, which is also what
 * lets old entries be pruned without ever risking a re-report of something
 * still on the source's front page.
 */
import fs from "node:fs";
import path from "node:path";

const DEFAULT_RETENTION_DAYS = 400;

export function ledgerStore(rootDir, { retentionDays = DEFAULT_RETENTION_DAYS } = {}) {
  // Made on first save, not here — see state.mjs.
  const fileFor = (id) => path.join(rootDir, `${String(id).replace(/[^\w.-]/g, "_")}.json`);
  const loaded = new Map();

  function load(sourceId) {
    if (loaded.has(sourceId)) return loaded.get(sourceId);
    let seen = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(fileFor(sourceId), "utf8"));
      if (parsed && typeof parsed === "object") seen = parsed;
    } catch {
      seen = {};
    }
    loaded.set(sourceId, seen);
    return seen;
  }

  return {
    /** True when this item has never been reported for this source. */
    isNew(sourceId, key) {
      if (!key) return false; // an item we cannot identify is an item we cannot dedupe
      return !(key in load(sourceId));
    },

    /** Remember an item. Idempotent: the FIRST-seen date is kept. */
    record(sourceId, key, isoNow) {
      if (!key) return;
      const seen = load(sourceId);
      if (!(key in seen)) seen[key] = isoNow;
    },

    /** How many items this source has ever reported. */
    size(sourceId) {
      return Object.keys(load(sourceId)).length;
    },

    /** Persist one source, pruning anything older than the retention window. */
    save(sourceId, isoNow) {
      const seen = load(sourceId);
      const cutoff = Date.parse(isoNow) - retentionDays * 86400000;
      for (const [key, when] of Object.entries(seen)) {
        const t = Date.parse(when);
        if (Number.isFinite(t) && t < cutoff) delete seen[key];
      }
      fs.mkdirSync(rootDir, { recursive: true });
      const target = fileFor(sourceId);
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(seen, null, 2)}\n`, "utf8");
      fs.renameSync(tmp, target);
    },

    clear(sourceId) {
      loaded.delete(sourceId);
      try {
        fs.unlinkSync(fileFor(sourceId));
      } catch {
        /* already gone */
      }
    },
  };
}
