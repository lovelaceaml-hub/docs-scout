/**
 * Auto-muting pages that change every single time we look.
 *
 * Some documentation pages carry a build id, a "last updated" stamp, a rotating
 * example key or a randomised code sample. Their body hash differs on every
 * poll and nothing a human would call a change has happened. Left alone, those
 * few pages would fill every brief forever — the plan calls docs-page churn the
 * top false-positive risk in this project, and this is the answer to it.
 *
 * The rule: change on `muteAfter` consecutive polls and the page goes quiet for
 * `muteDays`. One poll where it did NOT change proves it settled, and the
 * streak resets. Muting never stops the hash being updated — only the telling.
 *
 * One shared file, `data/state/churn.json`, so any source can use it; keys are
 * namespaced by source id.
 */
import fs from "node:fs";
import path from "node:path";

const DAY = 86400000;

export function churnStore(file, { muteAfter = 3, muteDays = 14 } = {}) {
  let entries = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (parsed && typeof parsed === "object") entries = parsed;
  } catch {
    entries = {};
  }

  let dirty = false;
  const idFor = (sourceId, key) => `${sourceId}|${key}`;

  return {
    /**
     * Record one observation.
     *
     * @param {string} sourceId
     * @param {string} key       usually the page URL
     * @param {boolean} changed  did its hash differ from the stored one?
     * @param {string} isoNow
     * @returns {{muted: boolean, justMuted: boolean, streak: number}}
     *          `muted` true means: update your hash, say nothing.
     */
    observe(sourceId, key, changed, isoNow) {
      const id = idFor(sourceId, key);
      const now = Date.parse(isoNow) || Date.now();
      const entry = entries[id] || { streak: 0, mutedUntil: null };
      let justMuted = false;

      if (!changed) {
        // It settled. Forget everything about it.
        if (entry.streak !== 0 || entry.mutedUntil) {
          delete entries[id];
          dirty = true;
        }
        return { muted: false, justMuted: false, streak: 0 };
      }

      entry.streak += 1;
      entry.lastChange = isoNow;

      const stillMuted = entry.mutedUntil && Date.parse(entry.mutedUntil) > now;
      if (!stillMuted && entry.streak >= muteAfter) {
        entry.mutedUntil = new Date(now + muteDays * DAY).toISOString();
        justMuted = true;
      }

      entries[id] = entry;
      dirty = true;

      const muted = Boolean(entry.mutedUntil && Date.parse(entry.mutedUntil) > now);
      // The poll that trips the mute is still reported once, with a note — a
      // page going quiet should never be something Anthony discovers silently.
      return { muted: muted && !justMuted, justMuted, streak: entry.streak };
    },

    /** Currently muted keys for one source, for reporting. */
    mutedKeys(sourceId, isoNow) {
      const now = Date.parse(isoNow) || Date.now();
      const prefix = `${sourceId}|`;
      return Object.entries(entries)
        .filter(([id, e]) => id.startsWith(prefix) && e.mutedUntil && Date.parse(e.mutedUntil) > now)
        .map(([id]) => id.slice(prefix.length));
    },

    /** Forget everything this source has learned about churn — used by `--reset`. */
    clear(sourceId) {
      const prefix = `${sourceId}|`;
      for (const id of Object.keys(entries)) {
        if (id.startsWith(prefix)) {
          delete entries[id];
          dirty = true;
        }
      }
    },

    save(isoNow) {
      if (!dirty) return;
      const now = Date.parse(isoNow) || Date.now();
      for (const [id, e] of Object.entries(entries)) {
        const muted = e.mutedUntil && Date.parse(e.mutedUntil) > now;
        if (!muted && !e.streak) delete entries[id];
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
      fs.renameSync(tmp, file);
      dirty = false;
    },

    /** Test seam. */
    _entries: () => entries,
  };
}

/** A no-op store, for sources that do not want churn tracking and for tests. */
export function nullChurn() {
  return {
    observe: () => ({ muted: false, justMuted: false, streak: 0 }),
    mutedKeys: () => [],
    clear: () => {},
    save: () => {},
    _entries: () => ({}),
  };
}
