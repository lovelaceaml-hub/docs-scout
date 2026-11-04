import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runWeekly, alertedDays, _internal as weeklyInternal } from "../writer/weekly.mjs";
import { saveFactsSidecar, stemFor } from "../collector/lib/factsArchive.mjs";

function tmpDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-weekly-test-"));
}

function fact(over = {}) {
  return {
    source: "claude-code-changelog",
    brief: "ai-tools",
    area: "claude-code",
    tier: "official",
    title: "Claude Code 3.0",
    url: "https://code.claude.com/changelog",
    published: "2026-07-29",
    text: "A new major version.",
    key: "cc-3.0",
    ...over,
  };
}

function stubs(over = {}) {
  const calls = { notify: [], heartbeat: [], drive: [], commit: [], briefs: [] };
  return {
    calls,
    notifyFn: async (args) => {
      calls.notify.push(args);
      return { banner: true, ntfy: true };
    },
    heartbeatFn: (entry) => {
      calls.heartbeat.push(entry);
      return true;
    },
    driveFn: async (args) => {
      calls.drive.push(args);
      return { available: true, results: args.briefs.map((b) => ({ id: b.id, ok: true, file: `/drive/${b.id}.docx`, error: null })) };
    },
    commitFn: async (args) => {
      calls.commit.push(args);
      return { committed: true, pushed: true, nothingToCommit: false, error: null };
    },
    briefFn: async ({ brief, entries }) => {
      calls.briefs.push({ id: brief.id, count: entries.length, entries });
      return {
        id: brief.id,
        title: brief.title,
        count: entries.length,
        dropped: 0,
        usedFallback: false,
        error: null,
        markdown: `# ${brief.title}\n\n${entries.length} items.\n`,
      };
    },
    ...over,
  };
}

function seedWeek(dataDir, facts, now = "2026-07-28T08:20:00.000Z") {
  saveFactsSidecar({ dataDir, stem: stemFor(now, "daily"), mode: "daily", now, facts });
}

const noCollect = async () => ({ facts: [], sourceRows: [], failures: [], notes: [], now: "" });

test("a real week writes three briefs, sends exactly one ping, and commits", async () => {
  const dataDir = tmpDataDir();
  const digestsDir = path.join(dataDir, "digests");
  seedWeek(dataDir, [fact(), fact({ key: "sb-1", brief: "web-stack", area: "supabase", title: "Supabase thing" })]);
  const s = stubs();

  const summary = await runWeekly({
    config: { output: { driveFolder: "/Users/example/Library/CloudStorage/GoogleDrive-test/My Drive/Automation/Docs Scout" } },
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir,
    collectFirst: false,
    collect: noCollect,
    ...s,
  });

  assert.equal(summary.factCount, 2);
  assert.deepEqual(summary.briefs.map((b) => `${b.id}:${b.count}`), ["ai-tools:1", "web-stack:1", "ai-news:0"]);
  assert.equal(s.calls.notify.length, 1, "exactly one ping for all three briefs");
  assert.equal(s.calls.drive[0].folder, "/Users/example/Library/CloudStorage/GoogleDrive-test/My Drive/Automation/Docs Scout");
  assert.match(s.calls.notify[0].title, /3 briefs ready/);
  assert.match(s.calls.notify[0].body, /AI Tools 1 · Web Stack 1 · AI News 0/);
  assert.match(s.calls.notify[0].body, /Google Drive/);
  assert.equal(s.calls.commit.length, 1);
  assert.deepEqual(s.calls.commit[0].paths, ["digests", "guides", "ARCHIVE-TOC.md"]);
  for (const id of ["ai-tools", "web-stack", "ai-news"]) {
    assert.ok(fs.existsSync(path.join(digestsDir, `2026-08-02-${id}.md`)), `${id} brief saved`);
  }
  assert.equal(s.calls.heartbeat.length, 1);
  assert.equal(s.calls.heartbeat[0].ok, true);
});

test("the week is built from every saved run, not just Sunday's own fetch", async () => {
  const dataDir = tmpDataDir();
  seedWeek(dataDir, [fact({ key: "mon", title: "Found on Monday" })], "2026-07-27T08:20:00.000Z");
  seedWeek(dataDir, [fact({ key: "wed", title: "Found on Wednesday" })], "2026-07-29T08:20:00.000Z");
  const s = stubs();

  await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir: path.join(dataDir, "digests"),
    collectFirst: true,
    collect: async () => ({ facts: [fact({ key: "sun", title: "Found on Sunday" })], sourceRows: [], failures: [], notes: [] }),
    ...s,
  });

  const titles = s.calls.briefs.find((b) => b.id === "ai-tools").entries.map((e) => e.fact.title);
  assert.deepEqual(titles, ["Found on Monday", "Found on Wednesday", "Found on Sunday"]);
});

test("the same item found twice in the week becomes one numbered fact", async () => {
  const dataDir = tmpDataDir();
  seedWeek(dataDir, [fact()], "2026-07-27T08:20:00.000Z");
  seedWeek(dataDir, [fact()], "2026-07-29T08:20:00.000Z");
  const s = stubs();
  const summary = await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir: path.join(dataDir, "digests"),
    collectFirst: false,
    collect: noCollect,
    ...s,
  });
  assert.equal(summary.factCount, 1);
});

test("something the daily job already alerted arrives at the brief marked with its day", async () => {
  const dataDir = tmpDataDir();
  seedWeek(dataDir, [fact()], "2026-07-28T08:20:00.000Z");
  fs.mkdirSync(path.join(dataDir, "state"), { recursive: true });
  fs.writeFileSync(
    path.join(dataDir, "state", "alerts.jsonl"),
    `${JSON.stringify({ key: "k:claude-code-changelog:cc-3.0", ts: "2026-07-28T08:21:00.000Z", title: "Claude Code 3.0" })}\n`,
    "utf8",
  );
  const s = stubs();

  await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir: path.join(dataDir, "digests"),
    collectFirst: false,
    collect: noCollect,
    ...s,
  });

  assert.equal(s.calls.briefs.find((b) => b.id === "ai-tools").entries[0].alertedOn, "Tue");
});

test("an alert from before this week is not re-marked", () => {
  const dataDir = tmpDataDir();
  const file = path.join(dataDir, "alerts.jsonl");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ key: "old", ts: "2026-06-01T08:00:00.000Z" })}\n`, "utf8");
  assert.equal(alertedDays({ ledgerFile: file, since: "2026-07-26T00:00:00.000Z" }).size, 0);
});

test("a brief falling back to the raw list is still saved, still notified, and flagged unhealthy", async () => {
  const dataDir = tmpDataDir();
  const digestsDir = path.join(dataDir, "digests");
  seedWeek(dataDir, [fact()]);
  const s = stubs({
    briefFn: async ({ brief, entries }) => ({
      id: brief.id,
      title: brief.title,
      count: entries.length,
      dropped: 0,
      usedFallback: brief.id === "ai-tools",
      error: brief.id === "ai-tools" ? "claude exit 1" : null,
      markdown: `# ${brief.title}\n\nraw list\n`,
    }),
  });

  const summary = await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir,
    collectFirst: false,
    collect: noCollect,
    ...s,
  });

  assert.equal(summary.briefs[0].usedFallback, true);
  assert.ok(fs.existsSync(path.join(digestsDir, "2026-08-02-ai-tools.md")), "the brief still shipped");
  assert.equal(s.calls.notify.length, 1, "he is still told the briefs are ready");
  assert.equal(s.calls.heartbeat[0].ok, false);
  assert.match(s.calls.heartbeat[0].detail, /fell back to the raw list/);
});

test("a week where genuinely nothing happened is silence, not an 'all quiet' ping", async () => {
  const dataDir = tmpDataDir();
  const s = stubs();
  const summary = await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir: path.join(dataDir, "digests"),
    collectFirst: false,
    collect: noCollect,
    ...s,
  });
  assert.equal(summary.factCount, 0);
  assert.equal(s.calls.notify.length, 0);
  assert.equal(s.calls.heartbeat.length, 1);
});

test("a failed Drive copy never stops the ping or the commit", async () => {
  const dataDir = tmpDataDir();
  seedWeek(dataDir, [fact()]);
  const s = stubs({ driveFn: async () => ({ available: false, results: [] }) });
  await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir: path.join(dataDir, "digests"),
    collectFirst: false,
    collect: noCollect,
    ...s,
  });
  assert.equal(s.calls.notify.length, 1);
  assert.equal(s.calls.notify[0].body.includes("Google Drive"), false, "it does not claim a copy it did not make");
  assert.equal(s.calls.commit.length, 1);
});

test("a failed push is reported in the heartbeat, not swallowed", async () => {
  const dataDir = tmpDataDir();
  seedWeek(dataDir, [fact()]);
  const s = stubs({
    commitFn: async () => ({ committed: true, pushed: false, nothingToCommit: false, error: "git push failed: no credentials" }),
  });
  await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir: path.join(dataDir, "digests"),
    collectFirst: false,
    collect: noCollect,
    ...s,
  });
  assert.equal(s.calls.heartbeat[0].ok, false);
  assert.match(s.calls.heartbeat[0].detail, /git push failed/);
});

test("a crash anywhere still writes exactly one heartbeat and never re-throws", async () => {
  const dataDir = tmpDataDir();
  const s = stubs();
  const summary = await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir: path.join(dataDir, "digests"),
    collectFirst: true,
    collect: async () => {
      throw new Error("the network went away");
    },
    ...s,
  });
  assert.match(summary.error, /network went away/);
  assert.equal(s.calls.heartbeat.length, 1);
  assert.equal(s.calls.heartbeat[0].ok, false);
  assert.equal(s.calls.notify.length, 0);
});

test("--dry-run previews the briefs and never overwrites a delivered one", async () => {
  const dataDir = tmpDataDir();
  const digestsDir = path.join(dataDir, "digests");
  fs.mkdirSync(digestsDir, { recursive: true });
  const delivered = path.join(digestsDir, "2026-08-02-ai-tools.md");
  fs.writeFileSync(delivered, "THE BRIEF ANTHONY ACTUALLY GOT", "utf8");
  seedWeek(dataDir, [fact()]);
  const s = stubs();
  await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir,
    dryRun: true,
    collectFirst: false,
    collect: noCollect,
    ...s,
  });
  assert.equal(fs.readFileSync(delivered, "utf8"), "THE BRIEF ANTHONY ACTUALLY GOT", "a preview must never replace a brief he already received");
  assert.ok(fs.existsSync(path.join(dataDir, "digests-preview", "2026-08-02-ai-tools.md")));
  assert.equal(s.calls.notify.length, 0);
  assert.equal(s.calls.drive.length, 0);
  assert.equal(s.calls.commit.length, 0);
  assert.equal(s.calls.heartbeat.length, 0);
  assert.equal(fs.existsSync(path.join(dataDir, "state", "weekly-run.json")), false, "the week marker is not advanced");
});

test("the week marker advances only on a real run, so next Sunday starts where this one ended", async () => {
  const dataDir = tmpDataDir();
  seedWeek(dataDir, [fact()]);
  const s = stubs();
  await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir: path.join(dataDir, "digests"),
    collectFirst: false,
    collect: noCollect,
    ...s,
  });
  const marker = JSON.parse(fs.readFileSync(path.join(dataDir, "state", "weekly-run.json"), "utf8"));
  assert.equal(marker.lastRunAt, "2026-08-02T08:40:00.000Z");
});

test("the combined sheet the briefs cite is saved where its name says it is", async () => {
  const dataDir = tmpDataDir();
  seedWeek(dataDir, [fact()]);
  const s = stubs();
  await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir: path.join(dataDir, "digests"),
    collectFirst: false,
    collect: noCollect,
    ...s,
  });
  const sheet = path.join(dataDir, "facts", "week-2026-08-02-combined.txt");
  assert.ok(fs.existsSync(sheet));
  assert.match(fs.readFileSync(sheet, "utf8"), /\[1\] brief=ai-tools/);
  assert.equal(s.calls.briefs[0].entries[0].n, 1);
});

test("the weekly guide updater feeds its completed changes into the matching brief", async () => {
  const dataDir = tmpDataDir();
  seedWeek(dataDir, [fact({ brief: "web-stack", area: "vercel" })]);
  const seen = [];
  const s = stubs({
    briefFn: async ({ brief, entries, guideUpdates }) => {
      seen.push({ id: brief.id, guideUpdates });
      return { id: brief.id, title: brief.title, count: entries.length, dropped: 0, usedFallback: false, error: null, markdown: `# ${brief.title}\n` };
    },
  });
  await runWeekly({
    config: {},
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir: path.join(dataDir, "digests"),
    collectFirst: false,
    guideUpdateFn: async () => ({ updates: [{ guide: "Vercel", summary: "filed one item", section: "safety", brief: "web-stack" }], error: null }),
    ...s,
  });
  assert.deepEqual(seen.find((x) => x.id === "web-stack").guideUpdates, [{ guide: "Vercel", summary: "filed one item", section: "safety", brief: "web-stack" }]);
  assert.deepEqual(seen.find((x) => x.id === "ai-tools").guideUpdates, []);
});

test("the weekly run refreshes the archive after delivery and reports an archive failure in its heartbeat", async () => {
  const dataDir = tmpDataDir();
  seedWeek(dataDir, [fact()]);
  const order = [];
  const s = stubs({
    notifyFn: async () => {
      order.push("notify");
      return { banner: true, ntfy: true };
    },
  });
  const summary = await runWeekly({
    config: { archive: { repository: "/archive" } },
    now: "2026-08-02T08:40:00.000Z",
    dataDir,
    digestsDir: path.join(dataDir, "digests"),
    collectFirst: false,
    collect: noCollect,
    ...s,
    archiveFn: async () => {
      order.push("archive");
      return { ok: false, errors: ["Drive mirror unavailable"] };
    },
  });
  assert.deepEqual(order, ["notify", "archive"]);
  assert.equal(summary.archive.ok, false);
  assert.equal(s.calls.heartbeat[0].ok, false);
  assert.match(s.calls.heartbeat[0].detail, /Drive mirror unavailable/);
});

test("the end-of-run log line drops the archive's page lists, manifest and TOC body but keeps its outcome", () => {
  const big = Array.from({ length: 500 }, (_, i) => ({ path: `docs/page-${i}.md`, sha256: "x".repeat(64) }));
  const summary = {
    factCount: 3,
    briefs: [{ id: "ai-tools", count: 3 }],
    archive: {
      ok: false,
      errors: ["rsync failed: boom"],
      pulls: [{ pages: big }],
      exported: { items: 500, manifest: { items: big } },
      toc: { rows: 500, markdown: "#".repeat(100000), manifest: { items: big } },
      drive: { target: "/drive/Text Archive", entryCount: 600, replaced: 7 },
      commit: { committed: 0 },
      publicVideo: { id: "supabase-1", ok: false, error: "yt-dlp failed", item: { huge: big } },
      videoQueue: { queue: { items: big } },
      terminalVideos: 0,
    },
  };
  const out = weeklyInternal.compactSummary(summary);
  assert.ok(JSON.stringify(out).length < 2000);
  assert.deepEqual(out.archive, {
    ok: false,
    errors: ["rsync failed: boom"],
    items: 500,
    tocRows: 500,
    drive: { target: "/drive/Text Archive", entryCount: 600, replaced: 7 },
    commit: { committed: 0 },
    publicVideo: { id: "supabase-1", ok: false, error: "yt-dlp failed" },
    terminalVideos: 0,
  });
  assert.equal(out.factCount, 3);
  assert.equal(summary.archive.pulls.length, 1, "the in-memory summary is not mutated");
  assert.equal(weeklyInternal.compactSummary({ factCount: 0, archive: null }).archive, null);
});

test("the weekly exit code is non-zero when the briefs could not be committed or pushed", () => {
  const { exitCodeFor } = weeklyInternal;
  assert.equal(exitCodeFor({ error: null, commit: { committed: true, pushed: true } }), 0);
  assert.equal(exitCodeFor({ error: null, commit: { nothingToCommit: true } }), 0);
  assert.equal(exitCodeFor({ error: null, commit: null }), 0);
  assert.equal(exitCodeFor({ error: null, commit: { error: "git push failed: rejected" } }), 1);
  assert.equal(exitCodeFor({ error: "crashed", commit: null }), 1);
});
