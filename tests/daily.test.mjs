import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runDaily } from "../writer/daily.mjs";
import { collectAll } from "../collector/main.mjs";
import { readRunsSince, mergeRuns } from "../collector/lib/factsArchive.mjs";

function tmpDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-daily-test-"));
}

function fact(overrides = {}) {
  return {
    source: "claude-code-changelog",
    brief: "ai-tools",
    area: "claude-code",
    tier: "official",
    title: "A fabricated breaking change",
    url: "https://example.com/breaking",
    published: "2026-07-31",
    text: "Breaking change fixture text, EOL date included.",
    key: "fixture-1",
    ...overrides,
  };
}

function stubHeartbeats() {
  const calls = [];
  const heartbeatFn = (entry) => {
    calls.push(entry);
    return true;
  };
  heartbeatFn.calls = calls;
  return heartbeatFn;
}

const majorTriage = async () => ({ ok: true, usedModel: "haiku", results: [{ lineNo: 1, tier: "MAJOR", practice: false, reason: "fixture" }] });
const quietTriage = async () => ({ ok: true, usedModel: "haiku", results: [{ lineNo: 1, tier: "OFFICIAL", practice: false, reason: "fixture" }] });
const majorGate = async () => ({ major: true, criterion: 1, justification: "fixture justification" });
const notMajorGate = async () => ({ major: false, criterion: null, justification: "downgraded fixture" });
const stubProse = async () => "The alert body.";

test("a fabricated breaking-change fixture notifies and writes exactly one alerts-ledger entry", async () => {
  const dataDir = tmpDataDir();
  const heartbeatFn = stubHeartbeats();
  const notifyCalls = [];
  const notifyFn = async (args) => {
    notifyCalls.push(args);
    return { banner: true, ntfy: true };
  };

  const summary = await runDaily({
    config: {},
    dataDir,
    collect: async () => ({ facts: [fact()], sourceRows: [], failures: [] }),
    triageFn: majorTriage,
    gateFn: majorGate,
    proseFn: stubProse,
    notifyFn,
    heartbeatFn,
  });

  assert.equal(summary.alerted, 1);
  assert.equal(summary.downgraded, 0);
  assert.equal(notifyCalls.length, 1);
  assert.match(notifyCalls[0].title, /claude-code/);
  assert.equal(notifyCalls[0].body, "The alert body.");

  const ledgerFile = path.join(dataDir, "state", "alerts.jsonl");
  const lines = fs.readFileSync(ledgerFile, "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.key, "k:claude-code-changelog:fixture-1");
  assert.equal(entry.criterion, 1);
  assert.equal(entry.banner, true);
  assert.equal(entry.ntfy, true);

  assert.equal(heartbeatFn.calls.length, 1);
  assert.equal(heartbeatFn.calls[0].ok, true);
});

test("rerunning the same fixture does not notify or duplicate the ledger entry", async () => {
  const dataDir = tmpDataDir();
  const notifyCalls = [];
  const notifyFn = async (args) => {
    notifyCalls.push(args);
    return { banner: true, ntfy: true };
  };
  const opts = {
    config: {},
    dataDir,
    collect: async () => ({ facts: [fact()], sourceRows: [], failures: [] }),
    triageFn: majorTriage,
    gateFn: majorGate,
    proseFn: stubProse,
    notifyFn,
    heartbeatFn: stubHeartbeats(),
  };

  await runDaily(opts);
  const summary2 = await runDaily(opts);

  assert.equal(notifyCalls.length, 1, "the second run must not notify again");
  assert.equal(summary2.alerted, 0);
  const ledgerFile = path.join(dataDir, "state", "alerts.jsonl");
  const lines = fs.readFileSync(ledgerFile, "utf8").trim().split("\n");
  assert.equal(lines.length, 1, "no duplicate ledger entry");
});

test("zero new facts is total silence — no triage, no notify, a healthy heartbeat", async () => {
  const dataDir = tmpDataDir();
  const heartbeatFn = stubHeartbeats();
  let triageCalls = 0;
  const notifyFn = async () => {
    throw new Error("must not be called");
  };

  const summary = await runDaily({
    config: {},
    dataDir,
    collect: async () => ({ facts: [], sourceRows: [], failures: [] }),
    triageFn: async () => {
      triageCalls += 1;
      return { ok: true, usedModel: "haiku", results: [] };
    },
    notifyFn,
    heartbeatFn,
  });

  assert.equal(summary.factCount, 0);
  assert.equal(triageCalls, 0, "triage is not worth spending when there is nothing to classify");
  assert.equal(heartbeatFn.calls.length, 1);
  assert.equal(heartbeatFn.calls[0].ok, true);
  assert.match(heartbeatFn.calls[0].detail, /0 new fact/);
});

test("facts with nothing MAJOR is also total silence — no notify, but the heartbeat still fires", async () => {
  const dataDir = tmpDataDir();
  const heartbeatFn = stubHeartbeats();
  const notifyFn = async () => {
    throw new Error("must not be called");
  };

  const summary = await runDaily({
    config: {},
    dataDir,
    collect: async () => ({ facts: [fact()], sourceRows: [], failures: [] }),
    triageFn: quietTriage,
    notifyFn,
    heartbeatFn,
  });

  assert.equal(summary.majorCount, 0);
  assert.equal(summary.alerted, 0);
  assert.equal(heartbeatFn.calls[0].ok, true);
});

test("a MAJOR candidate that fails the double-gate is downgraded — no notify, no ledger entry", async () => {
  const dataDir = tmpDataDir();
  const notifyFn = async () => {
    throw new Error("must not be called");
  };

  const summary = await runDaily({
    config: {},
    dataDir,
    collect: async () => ({ facts: [fact()], sourceRows: [], failures: [] }),
    triageFn: majorTriage,
    gateFn: notMajorGate,
    notifyFn,
    heartbeatFn: stubHeartbeats(),
  });

  assert.equal(summary.downgraded, 1);
  assert.equal(summary.alerted, 0);
  assert.equal(fs.existsSync(path.join(dataDir, "state", "alerts.jsonl")), false);
});

test("a totally broken triage model (bogus model, every call throws) never crashes and reports ok:false on the heartbeat", async () => {
  const dataDir = tmpDataDir();
  const heartbeatFn = stubHeartbeats();
  const notifyFn = async () => {
    throw new Error("must not be called — the fallback never assigns MAJOR");
  };

  const summary = await runDaily({
    config: {},
    dataDir,
    collect: async () => ({ facts: [fact()], sourceRows: [], failures: [] }),
    // Mirrors triage.mjs's own real behaviour on a fully broken model: it
    // never throws, it resolves ok:false with a safe, non-MAJOR fallback.
    triageFn: async () => ({
      ok: false,
      usedModel: null,
      results: [{ lineNo: 1, tier: "OFFICIAL", practice: false, reason: "AI triage unavailable — deterministic fallback" }],
    }),
    notifyFn,
    heartbeatFn,
  });

  assert.equal(summary.error, null);
  assert.equal(summary.triageOk, false);
  assert.equal(heartbeatFn.calls.length, 1);
  assert.equal(heartbeatFn.calls[0].ok, false);
});

test("an unexpected exception anywhere in the pipeline is caught, logged, and reported as a failed heartbeat — never an uncaught throw", async () => {
  const dataDir = tmpDataDir();
  const heartbeatFn = stubHeartbeats();

  const summary = await runDaily({
    config: {},
    dataDir,
    collect: async () => {
      throw new Error("network is completely gone");
    },
    heartbeatFn,
  });

  assert.match(summary.error, /network is completely gone/);
  assert.equal(heartbeatFn.calls.length, 1);
  assert.equal(heartbeatFn.calls[0].ok, false);
  assert.match(heartbeatFn.calls[0].detail, /crashed/);
});

test("--dry-run runs the real decision pipeline but never calls notify, never writes the ledger, and never writes a heartbeat", async () => {
  const dataDir = tmpDataDir();
  const heartbeatFn = stubHeartbeats();
  const notifyFn = async () => {
    throw new Error("dry-run must never notify for real");
  };

  const summary = await runDaily({
    config: {},
    dataDir,
    dryRun: true,
    collect: async () => ({ facts: [fact()], sourceRows: [], failures: [] }),
    triageFn: majorTriage,
    gateFn: majorGate,
    proseFn: stubProse,
    notifyFn,
    heartbeatFn,
  });

  assert.equal(summary.alerted, 1, "the decision to alert is still recorded in the summary");
  assert.equal(heartbeatFn.calls.length, 0);
  assert.equal(fs.existsSync(path.join(dataDir, "state", "alerts.jsonl")), false);
  assert.equal(fs.existsSync(path.join(dataDir, "facts")), false, "dry-run must not write the fact-sheet file either");
});

test("a useful daily fact is handed to the guide inbox after triage", async () => {
  const dataDir = tmpDataDir();
  const calls = [];
  await runDaily({
    config: {},
    dataDir,
    collect: async () => ({ facts: [fact()], sourceRows: [], failures: [] }),
    triageFn: async () => ({ ok: true, usedModel: "haiku", results: [{ lineNo: 1, tier: "OFFICIAL", practice: true, reason: "new practice" }] }),
    inboxFn: (input) => calls.push(input),
    heartbeatFn: stubHeartbeats(),
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].facts[0].key, "fixture-1");
  assert.equal(calls[0].results[0].practice, true);
});

// --- --dry-run against the REAL collector ----------------------------------
//
// The test above stubs collect(), which is exactly how a dry run once slipped
// through marking the day's facts as seen in the ledger without saving them,
// so they never reached Sunday. These run the real collectAll over a temp data
// dir, with only the source module and the AI/notify edges stood in.

/** A stand-in source that mutates its state and churn the way real adapters do. */
function stubSource(items) {
  return {
    id: "stub-source",
    area: "claude-code",
    brief: "ai-tools",
    tier: "official",
    async collect(ctx) {
      ctx.state.lastPolled = ctx.now;
      ctx.churn.observe("https://example.com/changelog", true);
      return { items, seenCount: items.length };
    },
  };
}

const stubConfig = { sources: { "stub-source": { modes: ["daily"] } } };
const seenItem = { key: "seen-1", title: "Already reported yesterday", url: "https://example.com/1", text: "old" };
const newItem = { key: "new-1", title: "New today", url: "https://example.com/2", text: "new" };

/** Every file and folder under dir with its bytes and mtime, so any write at all shows up. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const full = path.join(d, name);
      const rel = path.relative(dir, full);
      const st = fs.statSync(full);
      if (st.isDirectory()) {
        out[`${rel}/`] = st.mtimeMs;
        walk(full);
      } else {
        out[rel] = { mtimeMs: st.mtimeMs, body: fs.readFileSync(full, "utf8") };
      }
    }
  };
  walk(dir);
  return out;
}

test("collectAll with dryRun on an empty data dir creates nothing at all", async () => {
  const dataDir = tmpDataDir();
  const { facts } = await collectAll({
    config: stubConfig,
    mode: "daily",
    dataDir,
    dryRun: true,
    loadSource: async () => stubSource([newItem]),
  });
  assert.equal(facts.length, 1);
  assert.deepEqual(fs.readdirSync(dataDir), [], "no state/, ledger/ or churn.json may appear");
});

test("--dry-run leaves seen-state and every other file untouched, and the real run still delivers the fact to Sunday", async () => {
  const dataDir = tmpDataDir();
  // Yesterday's real collection: seenItem is in the ledger; state and churn files exist.
  await collectAll({
    config: stubConfig,
    mode: "daily",
    now: "2026-09-29T08:20:00.000Z",
    dataDir,
    loadSource: async () => stubSource([seenItem]),
  });
  const before = snapshot(dataDir);
  assert.ok(before["ledger/stub-source.json"], "the seed run wrote a ledger");
  assert.ok(before["state/stub-source.json"], "the seed run wrote source state");
  assert.ok(before["state/churn.json"], "the seed run wrote churn");

  const collect = (opts) => collectAll({ ...opts, loadSource: async () => stubSource([seenItem, newItem]) });
  const triageFn = async () => ({ ok: true, usedModel: "haiku", results: [{ lineNo: 1, tier: "MAJOR", practice: true, reason: "fixture" }] });
  const heartbeatFn = stubHeartbeats();
  const lines = [];

  const dry = await runDaily({
    config: stubConfig,
    now: "2026-09-30T08:20:00.000Z",
    dataDir,
    dryRun: true,
    collect,
    triageFn,
    gateFn: majorGate,
    proseFn: stubProse,
    notifyFn: async () => {
      throw new Error("dry-run must never notify for real");
    },
    heartbeatFn,
    log: (msg) => lines.push(msg),
  });

  assert.equal(dry.error, null);
  assert.equal(dry.factCount, 1, "the dry run sees today's new fact");
  assert.equal(dry.alerted, 1, "and would alert on it");
  assert.equal(heartbeatFn.calls.length, 0, "no heartbeat");
  assert.deepEqual(snapshot(dataDir), before, "no file under data/ was created, changed or rewritten");
  const out = lines.join("\n");
  assert.match(out, /\[DRY-RUN\] would mark 1 fact\(s\) as seen/);
  assert.match(out, /\[DRY-RUN\] would offer 1 PRACTICE fact/);
  assert.match(out, /\[DRY-RUN\] would alert/);
  assert.match(out, /\[DRY-RUN\] would write heartbeat: ok=true/);

  // The real run that follows still finds the fact new, and saves it where Sunday reads.
  const real = await runDaily({
    config: stubConfig,
    now: "2026-09-30T09:20:00.000Z",
    dataDir,
    collect,
    triageFn,
    gateFn: majorGate,
    proseFn: stubProse,
    notifyFn: async () => ({ banner: true, ntfy: true }),
    heartbeatFn,
  });
  assert.equal(real.factCount, 1, "the dry run did not consume today's fact");
  const sunday = mergeRuns(readRunsSince({ dataDir, since: "2026-09-28T00:00:00.000Z" }));
  assert.deepEqual(sunday.map((f) => f.key), ["new-1"]);
});

test("two items with the same key in one run become one fact, and the first one wins", async () => {
  const dataDir = tmpDataDir();
  const first = { key: "shared-post", title: "First copy", url: "https://example.com/a", text: "first" };
  const second = { key: "shared-post", title: "Second copy", url: "https://example.com/b", text: "second" };
  const { facts } = await collectAll({
    config: stubConfig,
    mode: "daily",
    dataDir,
    loadSource: async () => stubSource([first, newItem, second]),
  });
  assert.deepEqual(facts.map((f) => f.title), ["First copy", "New today"]);
});
