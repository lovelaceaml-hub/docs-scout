/**
 * Absolute-path discovery for the CLIs the writer half drives (claude, codex,
 * agy). launchd starts the daily/weekly job with a near-empty PATH, so we
 * probe well-known bin dirs on disk rather than trust `command -v` or the
 * inherited environment. Mirrors the-room's orchestrator/lib/cli-paths.js —
 * same probe order, same reasoning — so a CLI installed for one automation is
 * found by all of them without re-deriving this list per project.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = os.homedir();

function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v || "");
  if (!m) return [0, 0, 0];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareVersionsDesc(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pb[i] - pa[i];
  }
  return String(b).localeCompare(String(a));
}

/** Every ~/.nvm/versions/node/<ver>/bin dir, newest version first. */
function nvmBinDirs() {
  const base = path.join(HOME, ".nvm", "versions", "node");
  let entries;
  try {
    entries = fs.readdirSync(base);
  } catch {
    return [];
  }
  entries.sort(compareVersionsDesc);
  return entries.map((v) => path.join(base, v, "bin"));
}

// Probe order: user-local first (claude/codex/agy live here), then the usual
// system locations, then nvm (for node itself, if ever needed).
// DOCS_SCOUT_EXTRA_BIN (colon list) goes first: GitHub Actions installs the
// claude CLI under the runner's npm prefix, which is none of the usual places.
const EXTRA_DIRS = String(process.env.DOCS_SCOUT_EXTRA_BIN || "").split(":").filter(Boolean);
const SEARCH_DIRS = [...EXTRA_DIRS, path.join(HOME, ".local", "bin"), "/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", ...nvmBinDirs()];

function isExecutable(p) {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The ordered list of directories probed. Also the PATH built for spawned children. */
export function binDirs() {
  return SEARCH_DIRS.slice();
}

/** Resolve the absolute path to a CLI by name, or null if not found on disk. */
export function findCli(name) {
  for (const dir of SEARCH_DIRS) {
    const cand = path.join(dir, name);
    if (isExecutable(cand)) return cand;
  }
  return null;
}
