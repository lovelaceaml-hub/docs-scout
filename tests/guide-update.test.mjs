import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildMap, readSection, renderGuide } from "../writer/lib/guideStructure.mjs";
import { inboxPaths, queuePracticeItems, runGuideUpdates } from "../writer/guide-update.mjs";

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-guide-update-"));
  const dataDir = path.join(root, "data");
  const guides = path.join(root, "guides");
  fs.mkdirSync(guides, { recursive: true });
  const md = renderGuide({
    title: "Vercel — your working guide",
    sections: [
      { id: "daily-use", body: "## Using it day to day\n\n- Keep the existing advice." },
      { id: "recently-noted", body: "## Recently noted (not yet filed)\n\n*Nothing yet.*" },
      { id: "what-changed", body: "## What changed\n\n- **2026-08-01** — first build." },
    ],
  });
  fs.writeFileSync(path.join(guides, "vercel.md"), md);
  fs.writeFileSync(path.join(guides, "vercel.map.json"), `${JSON.stringify(buildMap({ product: "vercel", label: "Vercel", guidePath: "guides/vercel.md", markdown: md }), null, 2)}\n`);
  return { root, dataDir, guideFile: path.join(guides, "vercel.md"), original: md };
}

function item(key = "v-1") {
  return { key, queuedAt: "2026-08-02T08:20:00.000Z", fact: { key, area: "vercel", brief: "web-stack", title: "Use preview comments", text: "A documented useful practice.", url: "https://vercel.com/docs/comments" } };
}

test("daily inbox keeps a PRACTICE fact once by its own stable key", () => {
  const { dataDir } = fixture();
  const facts = [item().fact];
  assert.equal(queuePracticeItems({ facts, results: [{ lineNo: 1, practice: true }], dataDir }).length, 1);
  assert.equal(queuePracticeItems({ facts, results: [{ lineNo: 1, practice: true }], dataDir }).length, 0);
  assert.equal(fs.readFileSync(inboxPaths(dataDir).pending, "utf8").trim().split("\n").length, 1);
});

test("one mapped inbox item changes only its content section and the dated log", async () => {
  const { root, dataDir, guideFile, original } = fixture();
  fs.mkdirSync(inboxPaths(dataDir).dir, { recursive: true });
  fs.writeFileSync(inboxPaths(dataDir).pending, `${JSON.stringify(item())}\n`);
  let calls = 0;
  const result = await runGuideUpdates({ root, dataDir, now: "2026-08-03T08:40:00.000Z", runModel: async () => {
    calls += 1;
    return calls === 1 ? "1|daily-use" : "## Using it day to day\n\n- Keep the existing advice.\n- Use preview comments when reviewing a deployment. [[source:1]]";
  } });
  assert.equal(result.processed, 1);
  const next = fs.readFileSync(guideFile, "utf8");
  assert.notEqual(readSection(next, "daily-use"), readSection(original, "daily-use"));
  assert.equal(readSection(next, "recently-noted"), readSection(original, "recently-noted"));
  assert.match(readSection(next, "what-changed"), /Filed 1 new practice item/);
  assert.equal(fs.readFileSync(inboxPaths(dataDir).pending, "utf8"), "");
  assert.match(fs.readFileSync(inboxPaths(dataDir).processed, "utf8"), /"processedAt"/);
});

test("an unmappable item is kept verbatim in Recently noted without a rewrite call", async () => {
  const { root, dataDir, guideFile } = fixture();
  fs.mkdirSync(inboxPaths(dataDir).dir, { recursive: true });
  fs.writeFileSync(inboxPaths(dataDir).pending, `${JSON.stringify(item())}\n`);
  const result = await runGuideUpdates({ root, dataDir, runModel: async () => "1|recently-noted" });
  assert.equal(result.processed, 1);
  assert.match(readSection(fs.readFileSync(guideFile, "utf8"), "recently-noted"), /Use preview comments.*documented useful practice.*source/s);
});

test("a missing anchor recorded as present fails loudly and leaves the guide byte-identical", async () => {
  const { root, dataDir, guideFile } = fixture();
  const broken = fs.readFileSync(guideFile, "utf8").replace(/<!-- section: daily-use -->[\s\S]*?<!-- \/section: daily-use -->\n?/, "");
  fs.writeFileSync(guideFile, broken);
  fs.mkdirSync(inboxPaths(dataDir).dir, { recursive: true });
  fs.writeFileSync(inboxPaths(dataDir).pending, `${JSON.stringify(item())}\n`);
  const result = await runGuideUpdates({ root, dataDir, runModel: async () => "1|daily-use" });
  assert.match(result.error, /marked present/);
  assert.equal(fs.readFileSync(guideFile, "utf8"), broken);
  assert.match(fs.readFileSync(inboxPaths(dataDir).pending, "utf8"), /v-1/);
});

test("a dry run previews the update but consumes nothing and does not touch guides", async () => {
  const { root, dataDir, guideFile, original } = fixture();
  fs.mkdirSync(inboxPaths(dataDir).dir, { recursive: true });
  fs.writeFileSync(inboxPaths(dataDir).pending, `${JSON.stringify(item())}\n`);
  let calls = 0;
  const result = await runGuideUpdates({ root, dataDir, dryRun: true, runModel: async () => (++calls === 1 ? "1|daily-use" : "## Using it day to day\n\n- New item. [[source:1]]") });
  assert.equal(result.processed, 0);
  assert.equal(fs.readFileSync(guideFile, "utf8"), original);
  assert.match(fs.readFileSync(inboxPaths(dataDir).pending, "utf8"), /v-1/);
  assert.ok(fs.existsSync(path.join(dataDir, "guide-preview", "vercel.md")));
});

test("if a later guide fails to write, every guide and its .map.json go back to the original", async () => {
  const { root, dataDir, guideFile, original } = fixture();
  const guides = path.join(root, "guides");
  const supabaseMd = original.replace("Vercel", "Supabase");
  fs.writeFileSync(path.join(guides, "supabase.md"), supabaseMd);
  fs.writeFileSync(path.join(guides, "supabase.map.json"), `${JSON.stringify(buildMap({ product: "supabase", label: "Supabase", guidePath: "guides/supabase.md", markdown: supabaseMd }), null, 2)}\n`);
  const vercelMap = path.join(guides, "vercel.map.json");
  const mapBefore = fs.readFileSync(vercelMap, "utf8");
  // The second guide's temp file is a folder, so writing it fails after Vercel's guide and map were written.
  fs.mkdirSync(path.join(guides, `supabase.md.tmp-${process.pid}`));
  const supabaseItem = { ...item("s-1"), fact: { ...item("s-1").fact, area: "supabase" } };
  fs.mkdirSync(inboxPaths(dataDir).dir, { recursive: true });
  fs.writeFileSync(inboxPaths(dataDir).pending, `${JSON.stringify(item())}\n${JSON.stringify(supabaseItem)}\n`);
  const result = await runGuideUpdates({ root, dataDir, now: "2026-08-03T08:40:00.000Z", runModel: async () => "1|recently-noted" });
  assert.ok(result.error, "the write failure is reported");
  assert.equal(fs.readFileSync(guideFile, "utf8"), original);
  assert.equal(fs.readFileSync(vercelMap, "utf8"), mapBefore, "the map is restored with its guide");
  assert.equal(result.processed, 0);
});
