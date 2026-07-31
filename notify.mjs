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
 * The ntfy topic is read from The Room's config AT RUNTIME and is never
 * stored in this repo (config/config.json says so explicitly). Missing or
 * disabled ntfy config degrades to "banner only" rather than failing the run.
 */
import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = os.homedir();
const DEFAULT_ROOM_CONFIG = path.join(HOME, "Projects", "the-room", "config", "config.json");
const DEFAULT_HEARTBEATS_FILE = path.join(HOME, "Automation", "heartbeats.jsonl");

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

/** The Room's `ntfy` block, or `{}` if the file is missing, unreadable, or has none. */
export function readNtfyConfig(roomConfigPath = DEFAULT_ROOM_CONFIG) {
  try {
    const parsed = JSON.parse(fs.readFileSync(roomConfigPath, "utf8"));
    return (parsed && typeof parsed === "object" && parsed.ntfy && typeof parsed.ntfy === "object") ? parsed.ntfy : {};
  } catch {
    return {};
  }
}

/** A banner on the Mac. Best effort — never lets a broken `osascript` take the run down. */
export async function desktopBanner(title, body, { execImpl = execFileCb } = {}) {
  const script = `display notification ${JSON.stringify(String(body).slice(0, 200))} with title ${JSON.stringify(String(title))}`;
  const { error } = await execFileP(execImpl, "/usr/bin/osascript", ["-e", script]);
  return !error;
}

/** The phone push, via curl (this Mac's python has no CA bundle wired up; curl uses the system trust store and always works here). */
export async function ntfyPush(title, body, { priority = "default", tags = "eyes", roomConfigPath = DEFAULT_ROOM_CONFIG, execImpl = execFileCb } = {}) {
  const ntfy = readNtfyConfig(roomConfigPath);
  if (!ntfy.enabled || !ntfy.topic) return false;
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
export async function notify({ title, body, priority = "default", tags = "eyes", roomConfigPath, execImpl } = {}) {
  const safeTitle = String(title || "").replace(/[\r\n]+/g, " ").slice(0, 200);
  const banner = await desktopBanner(safeTitle, body, { execImpl });
  const ntfy = await ntfyPush(safeTitle, body, { priority, tags, roomConfigPath, execImpl });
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

export const _internal = { heartbeatTs, DEFAULT_ROOM_CONFIG, DEFAULT_HEARTBEATS_FILE };
