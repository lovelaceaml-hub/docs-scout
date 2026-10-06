// Cloud (GitHub Actions) behavior: config paths and profile, the OAuth token
// passthrough, provider gating, the notify relay and shadow mode, the ops beat,
// the push retry, and the weekly run's shadow and no-Drive paths. No network,
// no subprocess and no real notification ever fires here.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig, expandVars, deepMerge, shadowMode, profileName, configEnv } from "../collector/lib/config.mjs";
import { _internal as aiInternal, providerAllowed, runCodex, runAntigravity } from "../writer/ai.mjs";
import { notify, relayConfig, relayPush } from "../notify.mjs";
import { decideStatus, buildBeat, sendBeat, lastHeartbeat, parseArgs } from "../scripts/ops-beat.mjs";
import { commitAndPush } from "../writer/lib/gitCommit.mjs";
import { runWeekly } from "../writer/weekly.mjs";
import { saveFactsSidecar, stemFor } from "../collector/lib/factsArchive.mjs";

function tmp(prefix = "docs-scout-cloud-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function fakeRoot(base, profile = null) {
  const root = tmp();
  fs.mkdirSync(path.join(root, "config", "profiles"), { recursive: true });
  fs.writeFileSync(path.join(root, "config", "config.json"), JSON.stringify(base));
  if (profile) fs.writeFileSync(path.join(root, "config", "profiles", "ci.json"), JSON.stringify(profile));
  return root;
}

// ------------------------------------------------------------------ config

test("expandVars fills ${VAR} recursively and turns unknown names into empty strings", () => {
  const out = expandVars({ a: "${HOME}/x", b: ["${NOPE}y"], c: { d: 3 } }, { HOME: "/h" });
  assert.deepEqual(out, { a: "/h/x", b: ["y"], c: { d: 3 } });
});

test("PROJECTS_ROOT defaults to $HOME/Projects, so the Mac paths resolve exactly as before", () => {
  const env = configEnv({ HOME: "/Users/someone" });
  assert.equal(env.PROJECTS_ROOT, "/Users/someone/Projects");
  assert.equal(configEnv({ HOME: "/h", PROJECTS_ROOT: "/p" }).PROJECTS_ROOT, "/p");
});

test("the real config has no Mac home path left and resolves archive and Drive paths from HOME", () => {
  const raw = fs.readFileSync(new URL("../config/config.json", import.meta.url), "utf8");
  assert.equal(raw.includes("/Users/anthony"), false);
  const config = loadConfig({ env: { HOME: "/Users/anthony" } });
  assert.equal(config.archive.repository, "/Users/anthony/Projects/docs-scout-archive");
  assert.equal(config.output.driveFolder, "/Users/anthony/Library/CloudStorage/GoogleDrive-lovelace.aml@gmail.com/My Drive/Automation/Docs Scout");
  assert.equal(config.archive.media.python, "/Users/anthony/Projects/video-transcriber/.venv/bin/python3");
});

test("the ci profile turns off Drive, Word copies and media, and points the archive at the workflow checkout", () => {
  const config = loadConfig({ env: { HOME: "/home/runner", DOCS_SCOUT_PROFILE: "ci", DOCS_SCOUT_ARCHIVE_DIR: "/w/archive" } });
  assert.equal(config.archive.repository, "/w/archive");
  assert.equal(config.archive.syncDrive, false);
  assert.equal(config.archive.media.enabled, false);
  assert.equal(config.output.driveCopies, false);
  assert.equal(config.factsheet.keepDays, 30);
  // everything else is untouched
  assert.ok(config.sources && Object.keys(config.sources).length > 10);
  assert.ok(Array.isArray(config.archive.corpora) && config.archive.corpora.length > 0);
});

test("without DOCS_SCOUT_ARCHIVE_DIR the ci archive repository is empty, so the weekly run skips the archive leg", () => {
  const config = loadConfig({ env: { HOME: "/home/runner", DOCS_SCOUT_PROFILE: "ci" } });
  assert.equal(config.archive.repository, "");
});

test("deepMerge merges objects, replaces arrays and scalars, and ignores _comment keys", () => {
  const out = deepMerge({ a: { b: 1, c: [1, 2] }, d: 1, _comment: "keep" }, { a: { c: [3] }, d: 2, _comment: "drop" });
  assert.deepEqual(out, { a: { b: 1, c: [3] }, d: 2, _comment: "keep" });
});

test("an unknown or unsafe profile name fails loudly", () => {
  const root = fakeRoot({ x: 1 });
  assert.throws(() => loadConfig({ root, env: { DOCS_SCOUT_PROFILE: "ci" } }), /no config\/profiles\/ci.json/);
  assert.throws(() => profileName({ DOCS_SCOUT_PROFILE: "../etc" }), /not a valid profile/);
  assert.equal(profileName({}), null);
});

test("shadowMode reads DOCS_SCOUT_MODE", () => {
  assert.equal(shadowMode({ DOCS_SCOUT_MODE: "shadow" }), true);
  assert.equal(shadowMode({ DOCS_SCOUT_MODE: "live" }), false);
  assert.equal(shadowMode({}), false);
});

// ------------------------------------------------------------------ AI layer

test("buildChildEnv passes CLAUDE_CODE_OAUTH_TOKEN through and still drops every other credential", () => {
  const env = aiInternal.buildChildEnv({}, {
    HOME: "/home/runner",
    CLAUDE_CODE_OAUTH_TOKEN: "oauth-test",
    ANTHROPIC_API_KEY: "sk-should-not-pass",
    OPENAI_API_KEY: "nope",
    CLAUDECODE: "1",
    OPS_TOKEN_CLOUD: "nope",
  });
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, "oauth-test");
  for (const key of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "CLAUDECODE", "OPS_TOKEN_CLOUD"]) assert.equal(key in env, false, key);
  assert.equal(env.HOME, "/home/runner");
});

test("buildChildEnv leaves the token out when it is not set (the Mac path is unchanged)", () => {
  const env = aiInternal.buildChildEnv({}, { HOME: "/Users/x" });
  assert.equal("CLAUDE_CODE_OAUTH_TOKEN" in env, false);
});

test("DOCS_SCOUT_PROVIDERS=claude blocks Codex and Antigravity with a clear reason", async () => {
  assert.equal(providerAllowed("codex", {}), true);
  assert.equal(providerAllowed("codex", { DOCS_SCOUT_PROVIDERS: "claude" }), false);
  assert.equal(providerAllowed("claude", { DOCS_SCOUT_PROVIDERS: "claude" }), true);
  const before = process.env.DOCS_SCOUT_PROVIDERS;
  process.env.DOCS_SCOUT_PROVIDERS = "claude";
  try {
    await assert.rejects(runCodex("x"), /codex is not enabled here/);
    await assert.rejects(runAntigravity("x"), /antigravity is not enabled here/);
  } finally {
    if (before === undefined) delete process.env.DOCS_SCOUT_PROVIDERS;
    else process.env.DOCS_SCOUT_PROVIDERS = before;
  }
});

// ------------------------------------------------------------------ notify

function fakeFetch(status = 200) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return { ok: status >= 200 && status < 300, status };
  };
  impl.calls = calls;
  return impl;
}

test("relayConfig needs both a URL and the token, and derives /notify from OPS_BEAT_URL", () => {
  assert.equal(relayConfig({}), null);
  assert.equal(relayConfig({ OPS_BEAT_URL: "https://x.supabase.co/functions/v1/beat" }), null);
  assert.deepEqual(relayConfig({ OPS_BEAT_URL: "https://x.supabase.co/functions/v1/beat", OPS_TOKEN_CLOUD: "t" }), {
    url: "https://x.supabase.co/functions/v1/notify",
    token: "t",
  });
  assert.equal(relayConfig({ OPS_NOTIFY_URL: "http://insecure/notify", OPS_TOKEN_CLOUD: "t" }), null);
});

test("with the relay configured, notify posts {event,title,message} with X-Ops-Token and skips ntfy", async () => {
  const fetchImpl = fakeFetch(200);
  const execCalls = [];
  const execImpl = (cmd, args, opts, cb) => {
    execCalls.push(cmd);
    cb(new Error("no osascript here"), "", "");
  };
  const out = await notify({
    title: "Docs Scout: 3 briefs ready",
    body: "AI Tools 3",
    event: "docs-scout-weekly",
    env: { OPS_NOTIFY_URL: "https://x.supabase.co/functions/v1/notify", OPS_TOKEN_CLOUD: "secret-token" },
    fetchImpl,
    execImpl,
    warn: () => {},
  });
  assert.deepEqual(out, { banner: false, ntfy: false, relay: true });
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(fetchImpl.calls[0].init.headers["X-Ops-Token"], "secret-token");
  assert.deepEqual(fetchImpl.calls[0].body, { event: "docs-scout-weekly", title: "Docs Scout: 3 briefs ready", message: "AI Tools 3" });
  assert.equal(execCalls.includes("/usr/bin/curl"), false, "the ntfy leg did not run");
});

test("relayPush never throws and never logs the token", async () => {
  const warnings = [];
  const ok = await relayPush({
    event: "Bad Event!",
    title: "t",
    message: "m".repeat(500),
    url: "https://x/notify",
    token: "secret-token",
    fetchImpl: async () => {
      throw new Error("network down secret-token");
    },
    warn: (w) => warnings.push(w),
  });
  assert.equal(ok, false);
  assert.equal(warnings.join(" ").includes("secret-token"), false);
  const fetchImpl = fakeFetch(500);
  await relayPush({ event: "Bad Event!", title: "t", message: "m".repeat(500), url: "https://x/notify", token: "k", fetchImpl, warn: () => {} });
  assert.equal(fetchImpl.calls[0].body.event, "docs-scout", "an invalid event name falls back to a safe one");
  assert.equal(fetchImpl.calls[0].body.message.length, 300);
});

test("shadow mode sends nothing on any leg and says so", async () => {
  const fetchImpl = fakeFetch(200);
  const warnings = [];
  const out = await notify({
    title: "Docs Scout alert",
    body: "x",
    env: { DOCS_SCOUT_MODE: "shadow", OPS_NOTIFY_URL: "https://x/notify", OPS_TOKEN_CLOUD: "t" },
    fetchImpl,
    execImpl: () => assert.fail("nothing may be executed in shadow mode"),
    warn: (w) => warnings.push(w),
  });
  assert.deepEqual(out, { banner: false, ntfy: false, shadow: true });
  assert.equal(fetchImpl.calls.length, 0);
  assert.match(warnings[0], /shadow mode: would notify/);
});

// ------------------------------------------------------------------ ops beat

test("ops-beat status: start, fail on a failed run, warn on ok:false or a missing heartbeat, else ok", () => {
  assert.equal(decideStatus({ status: "start" }), "start");
  assert.equal(decideStatus({ outcome: "failure", heartbeat: { ok: true } }), "fail");
  assert.equal(decideStatus({ outcome: "cancelled", heartbeat: null }), "fail");
  assert.equal(decideStatus({ outcome: "success", heartbeat: { ok: false } }), "warn");
  assert.equal(decideStatus({ outcome: "success", heartbeat: null }), "warn");
  assert.equal(decideStatus({ outcome: "success", heartbeat: { ok: true } }), "ok");
});

test("ops-beat builds the v1 contract with host gha, run id and duration", () => {
  const now = new Date("2026-10-06T15:30:00Z");
  const beat = buildBeat({ job: "docs-scout-daily", status: "ok", now, env: { GITHUB_RUN_ID: "42" }, started: String(now.getTime() / 1000 - 90) });
  assert.deepEqual(beat, { v: 1, job: "docs-scout-daily", host: "gha", status: "ok", ts: "2026-10-06T15:30:00.000Z", run_id: "42", duration_s: 90 });
  assert.equal("duration_s" in buildBeat({ job: "j-1", status: "start", now, env: {}, started: "1" }), false);
});

test("ops-beat is a logged no-op without OPS_BEAT_URL or OPS_TOKEN_CLOUD", async () => {
  const lines = [];
  const out = await sendBeat({ job: "docs-scout-daily", status: "ok" }, { env: {}, fetchImpl: () => assert.fail("no send"), log: (l) => lines.push(l) });
  assert.deepEqual(out, { sent: false, skipped: true });
  assert.match(lines[0], /not set; skipping/);
});

test("ops-beat posts with X-Ops-Token and never prints the token", async () => {
  const lines = [];
  const fetchImpl = fakeFetch(200);
  await sendBeat({ job: "docs-scout-daily", status: "ok" }, { env: { OPS_BEAT_URL: "https://x/beat", OPS_TOKEN_CLOUD: "tok-123" }, fetchImpl, log: (l) => lines.push(l) });
  assert.equal(fetchImpl.calls[0].init.headers["X-Ops-Token"], "tok-123");
  assert.equal(lines.join(" ").includes("tok-123"), false);
});

test("ops-beat reads the last heartbeat for its job from the run's heartbeat file", () => {
  const dir = tmp();
  const file = path.join(dir, "hb.jsonl");
  fs.writeFileSync(file, [
    JSON.stringify({ job: "docs-scout-daily", ok: true }),
    "torn line {",
    JSON.stringify({ job: "other", ok: true }),
    JSON.stringify({ job: "docs-scout-daily", ok: false }),
  ].join("\n"));
  assert.deepEqual(lastHeartbeat(file, "docs-scout-daily"), { job: "docs-scout-daily", ok: false });
  assert.equal(lastHeartbeat(path.join(dir, "missing"), "x"), null);
  assert.deepEqual(parseArgs(["--job", "a-b", "--outcome", "success"]), { job: "a-b", outcome: "success" });
});

// ------------------------------------------------------------------ git push retry

function gitFake(script) {
  const calls = [];
  const exec = (cmd, args, opts, cb) => {
    calls.push(args.join(" "));
    const step = script(args, calls);
    if (step.error) cb(new Error(step.stderr || "err"), "", step.stderr || "");
    else cb(null, step.stdout || "", "");
  };
  exec.calls = calls;
  return exec;
}

test("a rejected push is rebased once and retried", async () => {
  let pushes = 0;
  const execImpl = gitFake((args) => {
    if (args[0] === "diff") return { stdout: "digests/a.md\n" };
    if (args[0] === "push") {
      pushes += 1;
      return pushes === 1 ? { error: true, stderr: "! [rejected] main -> main (fetch first)" } : {};
    }
    return {};
  });
  const out = await commitAndPush({ cwd: "/r", paths: ["digests"], message: "m", execImpl });
  assert.equal(out.pushed, true);
  assert.equal(out.error, null);
  assert.ok(execImpl.calls.includes("pull --rebase --autostash"));
});

test("a rebase conflict is aborted and reported, never forced", async () => {
  const execImpl = gitFake((args) => {
    if (args[0] === "diff") return { stdout: "digests/a.md\n" };
    if (args[0] === "push") return { error: true, stderr: "! [rejected] (non-fast-forward)" };
    if (args[0] === "pull") return { error: true, stderr: "CONFLICT" };
    return {};
  });
  const out = await commitAndPush({ cwd: "/r", paths: ["digests"], message: "m", execImpl });
  assert.equal(out.pushed, false);
  assert.match(out.error, /pull --rebase failed/);
  assert.ok(execImpl.calls.includes("rebase --abort"));
  assert.equal(execImpl.calls.some((c) => c.includes("--force")), false);
});

test("a push failure that is not a rejection is reported without a rebase", async () => {
  const execImpl = gitFake((args) => {
    if (args[0] === "diff") return { stdout: "x\n" };
    if (args[0] === "push") return { error: true, stderr: "Authentication failed" };
    return {};
  });
  const out = await commitAndPush({ cwd: "/r", paths: ["digests"], message: "m", execImpl });
  assert.match(out.error, /git push failed/);
  assert.equal(execImpl.calls.includes("pull --rebase --autostash"), false);
});

// ------------------------------------------------------------------ weekly in the cloud

function weeklyStubs() {
  const calls = { notify: [], drive: [], commit: [], archive: [], guide: [] };
  return {
    calls,
    notifyFn: async (args) => {
      calls.notify.push(args);
      return { banner: false, ntfy: false, relay: true };
    },
    heartbeatFn: () => true,
    driveFn: async (args) => {
      calls.drive.push(args);
      return { available: true, results: [] };
    },
    commitFn: async (args) => {
      calls.commit.push(args);
      return { committed: true, pushed: true, nothingToCommit: false, error: null };
    },
    archiveFn: async (args) => {
      calls.archive.push(args);
      return { ok: true, errors: [] };
    },
    guideUpdateFn: async (args) => {
      calls.guide.push(args);
      return { updates: [], error: null };
    },
    briefFn: async ({ brief, entries }) => ({
      id: brief.id,
      title: brief.title,
      count: entries.length,
      dropped: 0,
      usedFallback: false,
      error: null,
      markdown: `# ${brief.title}\n`,
    }),
  };
}

function seed(dataDir) {
  const now = "2026-10-01T15:20:00.000Z";
  saveFactsSidecar({
    dataDir,
    stem: stemFor(now, "daily"),
    mode: "daily",
    now,
    facts: [{ source: "claude-code-changelog", brief: "ai-tools", area: "claude-code", tier: "official", title: "T", url: "https://x", published: "2026-10-01", text: "t", key: "k1" }],
  });
}

test("weekly in shadow mode writes briefs to ci/digests, dry-runs the guides, skips the archive and commits only ci/", async () => {
  const dataDir = tmp();
  const repoRoot = tmp();
  seed(dataDir);
  const s = weeklyStubs();
  const summary = await runWeekly({
    config: { archive: { repository: "/w/archive" }, output: { driveCopies: false } },
    now: "2026-10-04T15:40:00.000Z",
    dataDir,
    repoRoot,
    shadow: true,
    collectFirst: false,
    ...s,
  });
  assert.equal(summary.error, null);
  assert.ok(summary.briefs.every((b) => b.file.includes(path.join("ci", "digests"))));
  assert.equal(s.calls.guide[0].dryRun, true);
  assert.equal(s.calls.archive.length, 0);
  assert.equal(s.calls.drive.length, 0);
  assert.equal(s.calls.commit.length, 1);
  assert.deepEqual(s.calls.commit[0].paths, [path.join("ci", "digests")]);
  assert.ok(fs.existsSync(path.join(repoRoot, "ci", "digests")), "shadow briefs land under the repo root it was given");
  assert.match(s.calls.commit[0].message, /cloud shadow/);
  assert.equal(s.calls.notify[0].event, "docs-scout-weekly");
});

test("weekly live in the cloud skips Word copies to Drive but still runs the archive and commits the usual paths", async () => {
  const dataDir = tmp();
  const digestsDir = path.join(tmp(), "digests");
  seed(dataDir);
  const s = weeklyStubs();
  const summary = await runWeekly({
    config: { archive: { repository: "/w/archive" }, output: { driveCopies: false } },
    now: "2026-10-04T15:40:00.000Z",
    dataDir,
    digestsDir,
    shadow: false,
    collectFirst: false,
    ...s,
  });
  assert.equal(summary.drive.skipped, "driveCopies is off");
  assert.equal(s.calls.drive.length, 0);
  assert.equal(s.calls.archive.length, 1);
  assert.deepEqual(s.calls.commit[0].paths, ["digests", "guides", "ARCHIVE-TOC.md"]);
  assert.equal(s.calls.notify[0].body.includes("Google Drive"), false);
});
