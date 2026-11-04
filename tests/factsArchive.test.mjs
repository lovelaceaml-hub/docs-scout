import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { renderFactSheet } from "../collector/lib/factsheet.mjs";
import {
  factIdentity,
  mergeRuns,
  parseFactSheet,
  pruneOldRuns,
  readCursor,
  readRunsSince,
  saveFactsSidecar,
  stemFor,
  writeCursor,
} from "../collector/lib/factsArchive.mjs";

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-week-test-"));
}

function fact(over = {}) {
  return {
    source: "vercel-changelog",
    brief: "web-stack",
    area: "vercel",
    tier: "official",
    title: "Something shipped",
    url: "https://vercel.com/changelog/something",
    published: "2026-07-28",
    text: "The body of the item.\n\nA second paragraph.",
    key: "vercel-1",
    ...over,
  };
}

test("a run's facts survive a round trip through the sidecar", () => {
  const dir = tmpDir();
  const now = "2026-07-28T08:20:00.000Z";
  saveFactsSidecar({ dataDir: dir, stem: stemFor(now, "daily"), mode: "daily", now, facts: [fact()] });

  const runs = readRunsSince({ dataDir: dir, since: "2026-07-27T00:00:00.000Z" });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].legacy, false);
  assert.deepEqual(runs[0].facts[0], fact());
});

test("a saved plain-text sheet is read back when no sidecar exists", () => {
  const dir = tmpDir();
  const now = "2026-07-28T08:20:00.000Z";
  fs.mkdirSync(path.join(dir, "facts"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "facts", `${stemFor(now, "daily")}.txt`),
    renderFactSheet({ facts: [fact(), fact({ key: "v2", title: "Another thing", url: "https://vercel.com/b" })], sources: [], failures: [], generatedAt: now }),
    "utf8",
  );

  const runs = readRunsSince({ dataDir: dir, since: null });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].legacy, true);
  assert.equal(runs[0].facts.length, 2);
  assert.equal(runs[0].facts[0].title, "Something shipped");
  assert.equal(runs[0].facts[0].url, "https://vercel.com/changelog/something");
  assert.equal(runs[0].facts[0].brief, "web-stack");
  assert.match(runs[0].facts[0].text, /A second paragraph\./);
});

test("the sidecar wins when both files exist, so a sheet is never counted twice", () => {
  const dir = tmpDir();
  const now = "2026-07-28T08:20:00.000Z";
  const stem = stemFor(now, "daily");
  fs.mkdirSync(path.join(dir, "facts"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "facts", `${stem}.txt`),
    renderFactSheet({ facts: [fact()], sources: [], failures: [], generatedAt: now }),
    "utf8",
  );
  saveFactsSidecar({ dataDir: dir, stem, mode: "daily", now, facts: [fact()] });

  const runs = readRunsSince({ dataDir: dir, since: null });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].legacy, false);
});

test("the combined week sheet in the same folder is never read back as a run", () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, "facts"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "facts", "week-2026-07-31-combined.txt"),
    renderFactSheet({ facts: [fact()], sources: [], failures: [], generatedAt: "2026-07-31T08:40:00.000Z" }),
    "utf8",
  );
  assert.equal(readRunsSince({ dataDir: dir, since: null }).length, 0);
});

test("only runs after the week marker are returned", () => {
  const dir = tmpDir();
  for (const now of ["2026-07-20T08:20:00.000Z", "2026-07-28T08:20:00.000Z", "2026-07-30T08:20:00.000Z"]) {
    saveFactsSidecar({ dataDir: dir, stem: stemFor(now, "daily"), mode: "daily", now, facts: [fact({ key: now })] });
  }
  const runs = readRunsSince({ dataDir: dir, since: "2026-07-26T00:00:00.000Z" });
  assert.deepEqual(runs.map((r) => r.ts.slice(0, 10)), ["2026-07-28", "2026-07-30"]);
});

test("the same item found on two days becomes one fact, keeping the fuller text", () => {
  const merged = mergeRuns([
    { ts: "2026-07-28T08:20:00.000Z", facts: [fact({ text: "short" })] },
    { ts: "2026-07-29T08:20:00.000Z", facts: [fact({ text: "a much longer body that the follow-up fetch got" })] },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].runCount, 2);
  assert.equal(merged[0].firstSeenAt, "2026-07-28T08:20:00.000Z");
  assert.match(merged[0].text, /follow-up fetch/);
});

test("facts with no dedupe key still merge on their url", () => {
  const a = fact({ key: null });
  const merged = mergeRuns([
    { ts: "2026-07-28T08:20:00.000Z", facts: [a] },
    { ts: "2026-07-29T08:20:00.000Z", facts: [{ ...a }] },
  ]);
  assert.equal(merged.length, 1);
  assert.match(factIdentity(a), /^u:https:\/\/vercel\.com/);
});

test("a missing week marker falls back to a window, never to the beginning of time", () => {
  const dir = tmpDir();
  const file = path.join(dir, "state", "weekly-run.json");
  const { since, fromMarker } = readCursor(file, { now: "2026-07-31T08:40:00.000Z", fallbackDays: 8 });
  assert.equal(fromMarker, false);
  assert.equal(since.slice(0, 10), "2026-07-23");

  writeCursor(file, "2026-07-26T08:40:00.000Z");
  const second = readCursor(file, { now: "2026-07-31T08:40:00.000Z" });
  assert.equal(second.fromMarker, true);
  assert.equal(second.since, "2026-07-26T08:40:00.000Z");
});

test("a corrupt week marker is treated as no marker at all", () => {
  const dir = tmpDir();
  const file = path.join(dir, "state", "weekly-run.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{ not json", "utf8");
  const { fromMarker, since } = readCursor(file, { now: "2026-07-31T08:40:00.000Z" });
  assert.equal(fromMarker, false);
  assert.equal(since.slice(0, 10), "2026-07-23");
});

test("parseFactSheet stops at the sources table and keeps no junk facts", () => {
  const sheet = renderFactSheet({
    facts: [fact()],
    sources: [{ id: "vercel-changelog", status: "ok", newCount: 1, seenCount: 15 }],
    failures: [{ id: "reddit", kind: "http", message: "429" }],
    generatedAt: "2026-07-28T08:20:00.000Z",
  });
  const parsed = parseFactSheet(sheet);
  assert.equal(parsed.facts.length, 1);
  assert.equal(parsed.generatedAt, "2026-07-28T08:20:00.000Z");
});

test("old fact files are pruned, and nothing else in the folder is touched", () => {
  const dir = tmpDir();
  const facts = path.join(dir, "facts");
  fs.mkdirSync(facts, { recursive: true });
  const names = [
    "2026-01-02-08-20-00-daily.txt",
    "2026-01-02-08-20-00-daily.json",
    "week-2026-01-04-combined.txt",
    "2026-07-28-08-20-00-daily.json",
    "week-2026-07-26-combined.txt",
    "something-anthony-saved.txt",
  ];
  for (const n of names) fs.writeFileSync(path.join(facts, n), "x", "utf8");

  const removed = pruneOldRuns({ dataDir: dir, now: "2026-07-31T08:40:00.000Z", keepDays: 90 });
  assert.equal(removed, 3);
  const left = fs.readdirSync(facts).sort();
  assert.deepEqual(left, ["2026-07-28-08-20-00-daily.json", "something-anthony-saved.txt", "week-2026-07-26-combined.txt"]);
});

test("pruning a folder that is not there is not an error", () => {
  assert.equal(pruneOldRuns({ dataDir: path.join(tmpDir(), "nope") }), 0);
});

test("a corrupt .json sidecar falls back to the run's .txt sheet instead of dropping the run", () => {
  const dir = tmpDir();
  const now = "2026-07-30T08:20:00.000Z";
  const stem = stemFor(now, "daily");
  fs.mkdirSync(path.join(dir, "facts"), { recursive: true });
  fs.writeFileSync(path.join(dir, "facts", `${stem}.json`), "{ not json", "utf8");
  fs.writeFileSync(
    path.join(dir, "facts", `${stem}.txt`),
    renderFactSheet({ facts: [fact()], sources: [], failures: [], generatedAt: now }),
    "utf8",
  );
  const runs = readRunsSince({ dataDir: dir, since: null });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].facts.length, 1);
  assert.equal(runs[0].legacy, true);
});
