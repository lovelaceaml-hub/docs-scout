/**
 * Per-source memory: ETags, Last-Modified values, content hashes, cursors.
 *
 * One small JSON file per source under data/state/, written atomically. A
 * corrupt or half-written state file must never take a run down — a source
 * whose state cannot be read simply starts fresh, which costs one noisy run,
 * not a crash at 08:20 on a Sunday.
 */
import fs from "node:fs";
import path from "node:path";

export function stateStore(rootDir) {
  // The folder is made on first write, not here, so a dry run that only reads
  // state leaves nothing behind on disk.
  const fileFor = (id) => path.join(rootDir, `${String(id).replace(/[^\w.-]/g, "_")}.json`);

  return {
    /** The saved state for a source, or `{}` when there is none or it is unreadable. */
    read(id) {
      try {
        const raw = fs.readFileSync(fileFor(id), "utf8");
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch {
        return {};
      }
    },

    write(id, obj) {
      fs.mkdirSync(rootDir, { recursive: true });
      const target = fileFor(id);
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, "utf8");
      fs.renameSync(tmp, target);
    },

    /** Forget a source entirely — used by `--reset` when re-testing an adapter. */
    clear(id) {
      try {
        fs.unlinkSync(fileFor(id));
      } catch {
        /* already gone */
      }
    },
  };
}
