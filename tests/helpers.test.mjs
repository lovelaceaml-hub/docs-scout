import test from "node:test";
import assert from "node:assert/strict";
import { execFileP } from "../writer/lib/exec.mjs";
import { clean } from "../writer/lib/text.mjs";
import { clip } from "../collector/lib/text.mjs";

// A fake execFile: calls back asynchronously with the given outcome.
function fakeExec(outcome) {
  const calls = [];
  const impl = (command, args, options, callback) => {
    calls.push({ command, args, options });
    if (outcome.throws) throw outcome.throws;
    setImmediate(() => callback(outcome.error ?? null, outcome.stdout, outcome.stderr));
  };
  return { impl, calls };
}

test("execFileP resolves with stdout and stderr on success and passes options through", async () => {
  const { impl, calls } = fakeExec({ stdout: "hello\n", stderr: "" });
  const result = await execFileP(impl, "/bin/echo", ["hello"], { timeout: 5 });
  assert.deepEqual(result, { error: null, stdout: "hello\n", stderr: "" });
  assert.deepEqual(calls, [{ command: "/bin/echo", args: ["hello"], options: { timeout: 5 } }]);
});

test("execFileP normalises missing output to empty strings", async () => {
  const { impl } = fakeExec({ stdout: undefined, stderr: null });
  const result = await execFileP(impl, "cmd", [], {});
  assert.deepEqual(result, { error: null, stdout: "", stderr: "" });
});

test("execFileP resolves (never rejects) on a non-zero exit and keeps the error", async () => {
  const exitError = Object.assign(new Error("Command failed: cmd"), { code: 2 });
  const { impl } = fakeExec({ error: exitError, stdout: "partial", stderr: "boom" });
  const result = await execFileP(impl, "cmd", [], {});
  assert.equal(result.error, exitError);
  assert.equal(result.error.code, 2);
  assert.equal(result.stdout, "partial");
  assert.equal(result.stderr, "boom");
});

test("execFileP resolves with the error when execImpl throws synchronously", async () => {
  const thrown = new Error("The argument 'args' must be an array");
  const { impl } = fakeExec({ throws: thrown });
  const result = await execFileP(impl, "cmd", [], {});
  assert.equal(result.error, thrown);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "The argument 'args' must be an array");
});

test("execFileP stderr falls back to the thrown value when it has no message", async () => {
  const impl = () => {
    throw "plain string failure";
  };
  const result = await execFileP(impl, "cmd", [], {});
  assert.equal(result.error, "plain string failure");
  assert.equal(result.stderr, "plain string failure");
});

test("clip returns short text unchanged and never adds a marker", () => {
  assert.equal(clip("short", 10, "\n…(truncated)"), "short");
  assert.equal(clip("exactly10!", 10, "\n…(truncated)"), "exactly10!");
  assert.equal(clip(undefined, 10, "…"), "");
});

test("clip cuts at max and appends the newline truncation marker used by the GitHub and Codex sources", () => {
  assert.equal(clip("abcdefghij", 4, "\n…(truncated)"), "abcd\n…(truncated)");
});

test("clip cuts at max and appends the bare ellipsis marker used by the Supabase source", () => {
  assert.equal(clip("abcdefghij", 4, "…"), "abcd…");
});

test("clip with an empty marker just cuts", () => {
  assert.equal(clip("abcdefghij", 3, ""), "abc");
});

test("clean collapses whitespace runs and trims, and tolerates null", () => {
  assert.equal(clean("  a \n\t b   c  "), "a b c");
  assert.equal(clean(null), "");
  assert.equal(clean(undefined), "");
  assert.equal(clean(42), "42");
});
