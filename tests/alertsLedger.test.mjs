import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { alertsLedger } from "../writer/lib/alertsLedger.mjs";

function tmpfile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-alerts-test-"));
  return path.join(dir, "alerts.jsonl");
}

test("a key is not present until it is appended, and is present afterward — across a fresh handle too", () => {
  const file = tmpfile();
  const a = alertsLedger(file);
  assert.equal(a.has("k1"), false);
  a.append({ key: "k1", ts: "2026-07-31T00:00:00.000Z" });
  assert.equal(a.has("k1"), true);

  const b = alertsLedger(file); // a restart re-opens the same file
  assert.equal(b.has("k1"), true);
  assert.equal(b.has("k2"), false);
});

test("has() with no key is always false", () => {
  const a = alertsLedger(tmpfile());
  assert.equal(a.has(null), false);
  assert.equal(a.has(""), false);
});

test("a corrupt line is skipped, not fatal, and the rest of the ledger still reads", () => {
  const file = tmpfile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"key":"good"}\nnot json at all\n{"key":"also-good"}\n', "utf8");
  const a = alertsLedger(file);
  assert.equal(a.has("good"), true);
  assert.equal(a.has("also-good"), true);
  assert.equal(a.all().length, 2);
});

test("append creates the directory if it does not exist yet", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-alerts-test-"));
  const file = path.join(dir, "nested", "alerts.jsonl");
  const a = alertsLedger(file);
  a.append({ key: "x" });
  assert.equal(fs.existsSync(file), true);
});
