import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runDaily } from "../writer/daily.mjs";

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
