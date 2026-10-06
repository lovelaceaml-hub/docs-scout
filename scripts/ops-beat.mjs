#!/usr/bin/env node
/**
 * One ops heartbeat from a GitHub Actions run (the "beat step").
 *
 *   node scripts/ops-beat.mjs --job docs-scout-daily --status start
 *   node scripts/ops-beat.mjs --job docs-scout-daily --outcome success \
 *        --heartbeats .ci/heartbeats.jsonl --started 1760000000
 *
 * Contract (shared ops monitor): POST OPS_BEAT_URL with header X-Ops-Token
 * (OPS_TOKEN_CLOUD) and JSON {v:1, job, host:"gha", status, ts, run_id?,
 * duration_s?, detail?}. Status: "start" when asked; otherwise "fail" when the
 * run step failed or was cancelled, "warn" when it ran but its own heartbeat
 * said ok:false (a degraded leg, such as a source that failed), else "ok".
 *
 * With OPS_BEAT_URL or OPS_TOKEN_CLOUD unset it prints one line and exits 0,
 * so nothing breaks before the secrets exist. It always exits 0: a missed beat
 * is what the monitor is for, it must never fail the job. The token is never printed.
 */
import fs from "node:fs";
import { pathToFileURL } from "node:url";

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith("--")) continue;
    out[key.slice(2)] = argv[i + 1];
    i += 1;
  }
  return out;
}

/** The last heartbeat line this run wrote for `job`, or null. */
export function lastHeartbeat(file, job) {
  if (!file) return null;
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const lines = text.trim().split("\n").reverse();
  for (const line of lines) {
    try {
      const row = JSON.parse(line);
      if (row?.job === job) return row;
    } catch {
      /* skip a torn line */
    }
  }
  return null;
}

export function decideStatus({ status, outcome, heartbeat }) {
  if (status === "start") return "start";
  if (outcome && outcome !== "success") return "fail";
  if (!heartbeat) return "warn";
  return heartbeat.ok ? "ok" : "warn";
}

export function buildBeat({ job, status, now = new Date(), env = process.env, started = null }) {
  const beat = { v: 1, job, host: "gha", status, ts: now.toISOString() };
  if (env.GITHUB_RUN_ID) beat.run_id = String(env.GITHUB_RUN_ID);
  const startedSec = Number(started);
  if (status !== "start" && Number.isFinite(startedSec) && startedSec > 0) {
    beat.duration_s = Math.max(0, Math.round(now.getTime() / 1000 - startedSec));
  }
  return beat;
}

export async function sendBeat(beat, { env = process.env, fetchImpl = globalThis.fetch, log = console.log } = {}) {
  const url = String(env.OPS_BEAT_URL || "").trim();
  const token = String(env.OPS_TOKEN_CLOUD || "").trim();
  if (!url || !token) {
    log(`ops-beat: OPS_BEAT_URL or OPS_TOKEN_CLOUD is not set; skipping the ${beat.status} beat for ${beat.job}`);
    return { sent: false, skipped: true };
  }
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Ops-Token": token },
      body: JSON.stringify(beat),
      signal: AbortSignal.timeout(15000),
    });
    log(`ops-beat: ${beat.job} ${beat.status} -> HTTP ${res.status}`);
    return { sent: res.ok, status: res.status };
  } catch (err) {
    log(`ops-beat: ${beat.job} ${beat.status} failed to send (${err?.name || "error"})`);
    return { sent: false };
  }
}

async function main(argv) {
  const args = parseArgs(argv);
  if (!args.job || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(args.job)) {
    console.log("ops-beat: --job <kebab-case id> is required; nothing sent");
    return 0;
  }
  const status = decideStatus({
    status: args.status,
    outcome: args.outcome,
    heartbeat: lastHeartbeat(args.heartbeats, args.job),
  });
  await sendBeat(buildBeat({ job: args.job, status, started: args.started }));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
