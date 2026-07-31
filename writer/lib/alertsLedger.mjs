/**
 * What has already paged Anthony. JSONL, append-only, one line per alert ever
 * sent — this is what stops a MAJOR fact from alerting twice (a rerun of the
 * daily job, or the same item somehow surviving a ledger reset) and what lets
 * a future Sunday brief show "(alerted Tue)" instead of re-stating it.
 *
 * Small on purpose (a handful of entries a year) — reading it whole on every
 * check is simpler than an index and fast enough that it never matters.
 */
import fs from "node:fs";
import path from "node:path";

export function alertsLedger(file) {
  function readAll() {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      return [];
    }
    const entries = [];
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj === "object") entries.push(obj);
      } catch {
        // one corrupt line (a half-written append, a manual edit) never takes the ledger down
      }
    }
    return entries;
  }

  return {
    /** True once `key` has ever been recorded. */
    has(key) {
      if (!key) return false;
      return readAll().some((e) => e.key === key);
    },

    /** Record one alert. Idempotent in spirit — callers check has() first, this never de-dupes on its own. */
    append(entry) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, "utf8");
    },

    all() {
      return readAll();
    },
  };
}
