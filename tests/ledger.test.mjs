import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ledgerStore } from "../collector/lib/ledger.mjs";
import { stateStore } from "../collector/lib/state.mjs";

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-test-"));
}

test("an item is new once and never again", () => {
  const dir = tmpdir();
  const ledger = ledgerStore(dir);
  const now = "2026-07-31T00:00:00.000Z";

  assert.equal(ledger.isNew("src", "a"), true);
  ledger.record("src", "a", now);
  assert.equal(ledger.isNew("src", "a"), false);
  assert.equal(ledger.isNew("src", "b"), true);
  assert.equal(ledger.isNew("other-source", "a"), true, "sources have separate memories");
});

test("the ledger survives a restart", () => {
  const dir = tmpdir();
  const now = "2026-07-31T00:00:00.000Z";
  const first = ledgerStore(dir);
  first.record("src", "a", now);
  first.save("src", now);

  const second = ledgerStore(dir);
  assert.equal(second.isNew("src", "a"), false);
  assert.equal(second.size("src"), 1);
});

test("recording twice keeps the first-seen date", () => {
  const dir = tmpdir();
  const ledger = ledgerStore(dir);
  ledger.record("src", "a", "2026-01-01T00:00:00.000Z");
  ledger.record("src", "a", "2026-07-31T00:00:00.000Z");
  ledger.save("src", "2026-07-31T00:00:00.000Z");
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "src.json"), "utf8"));
  assert.equal(saved.a, "2026-01-01T00:00:00.000Z");
});

test("entries older than the retention window are pruned on save", () => {
  const dir = tmpdir();
  const ledger = ledgerStore(dir, { retentionDays: 30 });
  ledger.record("src", "old", "2026-01-01T00:00:00.000Z");
  ledger.record("src", "recent", "2026-07-30T00:00:00.000Z");
  ledger.save("src", "2026-07-31T00:00:00.000Z");

  const saved = JSON.parse(fs.readFileSync(path.join(dir, "src.json"), "utf8"));
  assert.ok(!("old" in saved));
  assert.ok("recent" in saved);
});

test("an item with no key is never treated as new — it cannot be deduped", () => {
  const ledger = ledgerStore(tmpdir());
  assert.equal(ledger.isNew("src", ""), false);
  assert.equal(ledger.isNew("src", null), false);
});

test("clear makes a source forget, so an adapter can be re-tested", () => {
  const dir = tmpdir();
  const ledger = ledgerStore(dir);
  ledger.record("src", "a", "2026-07-31T00:00:00.000Z");
  ledger.save("src", "2026-07-31T00:00:00.000Z");
  ledger.clear("src");
  assert.equal(ledger.isNew("src", "a"), true);
});

test("a corrupt state file starts fresh instead of taking the run down", () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, "src.json"), "{ not json", "utf8");
  const state = stateStore(dir);
  assert.deepEqual(state.read("src"), {});

  state.write("src", { etag: '"v1"' });
  assert.deepEqual(state.read("src"), { etag: '"v1"' });
});

test("a corrupt ledger file starts fresh too", () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, "src.json"), "]]]not json", "utf8");
  const ledger = ledgerStore(dir);
  assert.equal(ledger.isNew("src", "a"), true);
});

test("source ids never escape their directory", () => {
  const dir = tmpdir();
  const state = stateStore(dir);
  state.write("../escape", { x: 1 });
  assert.ok(fs.existsSync(path.join(dir, ".._escape.json")));
  assert.ok(!fs.existsSync(path.join(dir, "..", "escape.json")));
});
