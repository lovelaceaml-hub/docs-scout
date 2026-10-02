/**
 * Telling Anthony something, and telling Watchman whether the job worked.
 *
 * Three independent channels, each try/caught on its own — the pattern is
 * watchman.py's `notify()`: the Mac banner ALWAYS fires (not just as a
 * fallback when ntfy errors), because a 2xx from ntfy only means the *server*
 * accepted the push, not that a phone received it. On 27 July 2026 Watchman
 * had been reporting successful delivery to a phone that was never
 * subscribed — the banner is the one leg that can be verified from here.
 *
 * The ntfy topic is read AT RUNTIME from this repo's own config/notify.json,
 * which is gitignored and chmod 600 (the template is config/notify.example.json).
 * Same arrangement as Watchman's config/notify.json. It used to be read from
 * The Room's config; that project is mothballed, so there is deliberately no
 * fallback to it or to any other project's file. A missing, unreadable or
 * malformed file degrades to "banner only" rather than failing the run, and
 * says why on stderr (the job log). Those messages never include the topic.
 */
import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOME = os.homedir();
const DEFAULT_NOTIFY_CONFIG = fileURLToPath(new URL("./config/notify.json", import.meta.url));
const DEFAULT_HEARTBEATS_FILE = path.join(HOME, "Automation", "heartbeats.jsonl");
const SETUP_HINT =
  "Copy config/notify.example.json to config/notify.json, put the ntfy topic in it, and chmod 600 it";

function stderrWarn(message) {
  try {
    process.stderr.write(`${message}\n`);
  } catch {
    // A closed stderr must never take a notification down with it.
  }
}

function execFileP(execImpl, cmd, args) {
  return new Promise((resolve) => {
    try {
      execImpl(cmd, args, { timeout: 20000 }, (error, stdout, stderr) => {
        resolve({ error, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      });
    } catch (error) {
      resolve({ error, stdout: "", stderr: String(error?.message || error) });
    }
  });
}

/**
 * The `ntfy` block of config/notify.json, or `{}` (with one warning saying why)
 * if the file is missing, unreadable, not JSON, or has no `ntfy` object.
 * The JSON parser's own message is never passed on: newer Node versions quote
 * part of the file in it, which could put the topic in the log.
 */
export function readNtfyConfig(notifyConfigPath = DEFAULT_NOTIFY_CONFIG, { warn = stderrWarn } = {}) {
  const skipped = (why) => {
    warn(`docs-scout: phone push skipped: ${why}. The Mac banner still fires.`);
    return {};
  };
  let raw;
  try {
    raw = fs.readFileSync(notifyConfigPath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return skipped(`${notifyConfigPath} is missing. ${SETUP_HINT}`);
    return skipped(`could not read ${notifyConfigPath} (${error?.code || "read error"})`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return skipped(`${notifyConfigPath} is not valid JSON`);
  }
  const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
  if (!isObject(parsed) || !isObject(parsed.ntfy)) {
    return skipped(`${notifyConfigPath} has no "ntfy" object. ${SETUP_HINT}`);
  }
  return parsed.ntfy;
}

/** A banner on the Mac. Best effort — never lets a broken `osascript` take the run down. */
export async function desktopBanner(title, body, { execImpl = execFileCb } = {}) {
  const script = `display notification ${JSON.stringify(String(body).slice(0, 200))} with title ${JSON.stringify(String(title))}`;
  const { error } = await execFileP(execImpl, "/usr/bin/osascript", ["-e", script]);
  return !error;
}

/** The phone push, via curl (this Mac's python has no CA bundle wired up; curl uses the system trust store and always works here). */
export async function ntfyPush(title, body, { priority = "default", tags = "eyes", notifyConfigPath = DEFAULT_NOTIFY_CONFIG, execImpl = execFileCb, warn = stderrWarn } = {}) {
  const ntfy = readNtfyConfig(notifyConfigPath, { warn });
  // "enabled": false is a deliberate off switch, so it stays quiet.
  if (!ntfy.enabled) return false;
  if (!ntfy.topic) {
    warn(`docs-scout: phone push skipped: ${notifyConfigPath} has ntfy enabled but no topic. The Mac banner still fires.`);
    return false;
  }
  const url = `${String(ntfy.server || "https://ntfy.sh").replace(/\/+$/, "")}/${ntfy.topic}`;
  const args = [
    "-s",
    "-o",
    "/dev/null",
    "-w",
    "%{http_code}",
    "--max-time",
    "15",
    "-H",
    `Title: ${title}`,
    "-H",
    `Priority: ${priority}`,
    "-H",
    `Tags: ${tags}`,
    // --data-raw, not -d: a title-less alert body that happened to start with
    // "@" would otherwise make curl read it as a filename instead of sending it.
    "--data-raw",
    body,
    url,
  ];
  const { error, stdout } = await execFileP(execImpl, "/usr/bin/curl", args);
  if (error) return false;
  return stdout.trim().startsWith("2");
}

/**
 * Both channels, independently. Neither desktopBanner nor ntfyPush throws —
 * each resolves a boolean — so a caller always gets back which leg actually
 * worked rather than a promise that could reject partway through.
 */
export async function notify({ title, body, priority = "default", tags = "eyes", notifyConfigPath, execImpl, warn } = {}) {
  const safeTitle = String(title || "").replace(/[\r\n]+/g, " ").slice(0, 200);
  const banner = await desktopBanner(safeTitle, body, { execImpl });
  const ntfy = await ntfyPush(safeTitle, body, { priority, tags, notifyConfigPath, execImpl, warn });
  return { banner, ntfy };
}

/** "2026-07-31 10:50:03" — matches every other job's heartbeat timestamp format on this Mac exactly. */
function heartbeatTs(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Best effort — a missed heartbeat isn't worth failing the job over, so this never throws. */
export function appendHeartbeat({ job, ok, detail, file = DEFAULT_HEARTBEATS_FILE, now = new Date() }) {
  try {
    const line = `${JSON.stringify({ job, ts: heartbeatTs(now), ok: Boolean(ok), detail: String(detail ?? "") })}\n`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, line);
    return true;
  } catch {
    return false;
  }
}

export const _internal = { heartbeatTs, DEFAULT_NOTIFY_CONFIG, DEFAULT_HEARTBEATS_FILE };
