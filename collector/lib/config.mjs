/**
 * Loading config/config.json the same way on the Mac and in GitHub Actions.
 *
 * Two things happen on top of the plain JSON:
 *
 *   1. Path variables. String values may use ${HOME}, ${PROJECTS_ROOT} or any
 *      other environment variable, so no file names a Mac home folder. On the
 *      Mac PROJECTS_ROOT defaults to $HOME/Projects, so every path resolves to
 *      exactly what it was before. An unset variable expands to "" (a value
 *      that ends up empty is treated as "not configured" by its reader).
 *
 *   2. A profile overlay. When DOCS_SCOUT_PROFILE is set (GitHub Actions sets
 *      it to "ci"), config/profiles/<name>.json is deep-merged over the base:
 *      objects merge key by key, everything else (arrays included) replaces.
 *      The ci profile turns off the Mac-only legs (Drive mirror, Word copies to
 *      Drive, the media/transcription leg) and points the archive at a checkout
 *      the workflow provides.
 *
 * DOCS_SCOUT_MODE=shadow (also set by the workflow during the parallel week)
 * is read by the jobs themselves, not here: see shadowMode().
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The environment used for ${VAR} expansion, with the documented defaults filled in. */
export function configEnv(env = process.env) {
  const home = env.HOME || os.homedir();
  return { ...env, HOME: home, PROJECTS_ROOT: env.PROJECTS_ROOT || path.join(home, "Projects") };
}

/** Replace ${NAME} in every string, recursively. Unknown names become "". */
export function expandVars(value, env) {
  if (typeof value === "string") {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, name) => (env[name] == null ? "" : String(env[name])));
  }
  if (Array.isArray(value)) return value.map((v) => expandVars(v, env));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = expandVars(v, env);
    return out;
  }
  return value;
}

/** Objects merge key by key; anything else in `over` replaces what is in `base`. */
export function deepMerge(base, over) {
  const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (k.startsWith("_")) continue; // _comment keys in a profile never replace the base's
    out[k] = isObj(v) && isObj(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

/** The active profile name, or null. */
export function profileName(env = process.env) {
  const name = String(env.DOCS_SCOUT_PROFILE || "").trim();
  if (!name) return null;
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`DOCS_SCOUT_PROFILE "${name}" is not a valid profile name`);
  return name;
}

/**
 * @param {object} [input]
 * @param {string} [input.root]  the project root (tests pass a temp dir)
 * @param {object} [input.env]
 */
export function loadConfig({ root = ROOT, env = process.env } = {}) {
  let config = JSON.parse(fs.readFileSync(path.join(root, "config", "config.json"), "utf8"));
  const profile = profileName(env);
  if (profile) {
    const file = path.join(root, "config", "profiles", `${profile}.json`);
    if (!fs.existsSync(file)) throw new Error(`profile "${profile}" has no config/profiles/${profile}.json`);
    config = deepMerge(config, JSON.parse(fs.readFileSync(file, "utf8")));
  }
  return expandVars(config, configEnv(env));
}

/** True during the cloud parallel run: no phone pushes, briefs go to ci/, no guide or archive writes. */
export function shadowMode(env = process.env) {
  return String(env.DOCS_SCOUT_MODE || "").trim().toLowerCase() === "shadow";
}
