import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runCli, persistRunFacts } from "../writer/lib/jobRunner.mjs";
import { renderFactSheet } from "../collector/lib/factsheet.mjs";
import { saveFactsSidecar, stemFor } from "../collector/lib/factsArchive.mjs";

function fakeProc(entryFile) {
  const stderr = [];
  return {
    argv: ["node", entryFile, "--quiet"],
    exitCode: undefined,
    stderr: { write: (s) => stderr.push(s) },
    _stderr: stderr,
  };
}

test("runCli sets exitCode from main's return value and passes the argv tail", async () => {
  const entry = path.join(os.tmpdir(), "fake-writer.mjs");
  const proc = fakeProc(entry);
  let received = null;
  const main = async (argv) => {
    received = argv;
    return 3;
  };
  const p = runCli(pathToFileURL(entry).href, main, "docs-scout test writer", { proc });
  assert.ok(p, "runCli runs when the module is the entry point");
  await p;
  assert.deepEqual(received, ["--quiet"]);
  assert.equal(proc.exitCode, 3);
  assert.deepEqual(proc._stderr, []);
});

test("runCli does nothing when the module is imported rather than run", () => {
  const entry = path.join(os.tmpdir(), "fake-writer.mjs");
  const proc = fakeProc(path.join(os.tmpdir(), "some-other-entry.mjs"));
  let called = false;
  const result = runCli(pathToFileURL(entry).href, async () => {
    called = true;
    return 0;
  }, "docs-scout test writer", { proc });
  assert.equal(result, null);
  assert.equal(called, false);
  assert.equal(proc.exitCode, undefined);
});

test("runCli on a crash prints the label and the stack, and sets exitCode to 1", async () => {
  const entry = path.join(os.tmpdir(), "fake-writer.mjs");
  const proc = fakeProc(entry);
  const main = async () => {
    throw new Error("boom");
  };
  await runCli(pathToFileURL(entry).href, main, "docs-scout test writer", { proc });
  assert.equal(proc.exitCode, 1);
  assert.equal(proc._stderr.length, 1);
  assert.match(proc._stderr[0], /^docs-scout test writer crashed: Error: boom/);
  assert.ok(proc._stderr[0].endsWith("\n"));
});

test("persistRunFacts writes the same .txt and .json bytes as the inline code it replaces", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-jobrunner-test-"));
  const now = "2026-11-01T06:30:00.000Z";
  const facts = [
    { key: "a", source: "s", title: "First fact", url: "https://example.test/a", text: "Body of the first fact.", area: "api", tier: "MINOR", brief: "ai-news" },
  ];
  const sourceRows = [{ name: "s", ok: true, count: 1 }];
  const failures = [];
  const config = { factsheet: { maxBodyChars: 500 } };

  const file = persistRunFacts({ dataDir, stem: stemFor(now, "daily"), mode: "daily", now, facts, sourceRows, failures, config });

  const expectedTxt = renderFactSheet({ facts, sources: sourceRows, failures, mode: "daily", generatedAt: now, maxBodyChars: 500 });
  const expectedDir = path.join(dataDir, "facts");
  assert.equal(file, path.join(expectedDir, `${stemFor(now, "daily")}.txt`));
  assert.equal(fs.readFileSync(file, "utf8"), expectedTxt);

  const refDir = fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-jobrunner-ref-"));
  saveFactsSidecar({ dataDir: refDir, stem: stemFor(now, "daily"), mode: "daily", now, facts });
  const json = path.join(expectedDir, `${stemFor(now, "daily")}.json`);
  assert.equal(fs.readFileSync(json, "utf8"), fs.readFileSync(path.join(refDir, "facts", `${stemFor(now, "daily")}.json`), "utf8"));
});

test("persistRunFacts passes weekly notes through and defaults the body cap to 4000", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-jobrunner-test-"));
  const now = "2026-11-01T06:30:00.000Z";
  const notes = ["one note"];
  const file = persistRunFacts({ dataDir, stem: stemFor(now, "weekly"), mode: "weekly", now, facts: [], sourceRows: [], failures: [], notes, config: {} });
  const expected = renderFactSheet({ facts: [], sources: [], failures: [], notes, mode: "weekly", generatedAt: now, maxBodyChars: 4000 });
  assert.equal(fs.readFileSync(file, "utf8"), expected);
});
