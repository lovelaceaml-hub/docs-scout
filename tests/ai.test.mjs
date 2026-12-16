import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateModel, runStructured, runClaude, claudeRunnerPath, AiError, _internal } from "../writer/ai.mjs";

test("validateModel accepts every known claude and codex model", () => {
  for (const m of ["opus", "fable", "sonnet", "haiku"]) assert.doesNotThrow(() => validateModel("claude", m));
  for (const m of ["gpt-5.6-sol", "gpt-5.6-luna", "gpt-5.6-terra"]) assert.doesNotThrow(() => validateModel("codex", m));
});

test("validateModel throws loudly on an unrecognised model — never silently substitutes one", () => {
  assert.throws(() => validateModel("claude", "haiku-typo"), AiError);
  assert.throws(() => validateModel("codex", "gpt-5.5"), AiError);
  try {
    validateModel("claude", "nonsense");
  } catch (e) {
    assert.match(e.message, /unknown claude model/);
    assert.equal(e.provider, "claude");
  }
});

test("validateModel does not gate antigravity — its catalogue is discovered elsewhere, not this section", () => {
  assert.doesNotThrow(() => validateModel("antigravity", "match:3.6+flash+low"));
});

test("_internal.extractJson parses a plain object, a fenced object, and a fenced object with a language tag", () => {
  assert.deepEqual(_internal.extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(_internal.extractJson("```\n{\"a\":1}\n```"), { a: 1 });
  assert.deepEqual(_internal.extractJson("```json\n{\"a\":1}\n```"), { a: 1 });
});

test("_internal.extractJson recovers the outer object from surrounding commentary", () => {
  assert.deepEqual(_internal.extractJson('Sure, here you go:\n{"a":1}\nHope that helps!'), { a: 1 });
});

test("_internal.extractJson returns null for genuinely unparsable text", () => {
  assert.equal(_internal.extractJson("not json at all, sorry"), null);
  assert.equal(_internal.extractJson(""), null);
});

test("runStructured accepts valid JSON on the first attempt without a retry", async () => {
  let calls = 0;
  const run = async () => {
    calls += 1;
    return JSON.stringify({ a: 1, b: "x" });
  };
  const schema = { type: "object", required: ["a", "b"], properties: { a: { type: "number" }, b: { type: "string" } } };
  const result = await runStructured({ run, prompt: "do the thing", schema });
  assert.deepEqual(result, { ok: true, value: { a: 1, b: "x" }, attempt: 1, usedFallback: false });
  assert.equal(calls, 1);
});

test("runStructured retries once on malformed JSON, then succeeds", async () => {
  let calls = 0;
  const run = async () => {
    calls += 1;
    return calls === 1 ? "not json at all" : JSON.stringify({ a: 1, b: "x" });
  };
  const schema = { type: "object", required: ["a", "b"], properties: { a: { type: "number" }, b: { type: "string" } } };
  const result = await runStructured({ run, prompt: "do the thing", schema });
  assert.equal(result.ok, true);
  assert.equal(result.attempt, 2);
  assert.equal(calls, 2);
});

test("runStructured falls back to the pipe-delimited protocol when both JSON attempts fail", async () => {
  let jsonCalls = 0;
  let pipeCalls = 0;
  const run = async () => {
    jsonCalls += 1;
    return "still not json";
  };
  const schema = { type: "object", required: ["a"], properties: { a: { type: "number" } } };
  const pipeFallback = async (callModel) => {
    pipeCalls += 1;
    await callModel("pipe-shaped prompt");
    return { a: 42 };
  };
  const result = await runStructured({ run, prompt: "do the thing", schema, pipeFallback });
  assert.deepEqual(result, { ok: true, value: { a: 42 }, usedFallback: true });
  assert.equal(jsonCalls, 3); // 2 JSON attempts + 1 from inside the fallback closure
  assert.equal(pipeCalls, 1);
});

test("runStructured with no pipeFallback resolves ok:false instead of throwing, after both JSON attempts fail", async () => {
  const run = async () => "garbage";
  const schema = { type: "object", required: ["a"], properties: { a: { type: "number" } } };
  const result = await runStructured({ run, prompt: "x", schema });
  assert.deepEqual(result, { ok: false, value: null, usedFallback: false });
});

test("runStructured rejects JSON that parses but fails the schema (wrong type, missing field)", async () => {
  let calls = 0;
  const run = async () => {
    calls += 1;
    return JSON.stringify({ a: "not a number" }); // wrong type, and missing "b"
  };
  const schema = { type: "object", required: ["a", "b"], properties: { a: { type: "number" }, b: { type: "string" } } };
  const result = await runStructured({ run, prompt: "x", schema });
  assert.equal(result.ok, false);
  assert.equal(calls, 2); // both attempts spent, still invalid
});

test("runStructured never throws even when the model call itself throws", async () => {
  const run = async () => {
    throw new Error("bogus model");
  };
  const schema = { type: "object", required: [], properties: {} };
  const result = await runStructured({ run, prompt: "x", schema });
  assert.equal(result.ok, false);
});

test("_internal.explainFailure falls back to stdout only when stderr is empty", () => {
  const expired = "Failed to authenticate: this login reached its time limit and cannot be renewed.";
  assert.equal(_internal.explainFailure("", expired), expired);
  assert.equal(_internal.explainFailure("\n", expired), expired);
  assert.equal(_internal.explainFailure("Error: real cause", expired), "Error: real cause");
  assert.equal(_internal.explainFailure("", ""), "");
});

// --- the shared Claude runner (automation-scripts bin/claude-run) ---------

function fakeRunner(behaviour) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ds-runner-"));
  const bin = path.join(dir, "claude-run");
  // The child gets a clean environment, so the folder is written into the script.
  fs.writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/args"\n/bin/cat > "${dir}/stdin"\n${behaviour}\n`);
  fs.chmodSync(bin, 0o755);
  return { dir, bin };
}

async function withRunner(behaviour, fn) {
  const { dir, bin } = fakeRunner(behaviour);
  const saved = process.env.DOCS_SCOUT_CLAUDE_RUNNER;
  process.env.DOCS_SCOUT_CLAUDE_RUNNER = bin;
  try {
    return await fn(dir);
  } finally {
    if (saved === undefined) delete process.env.DOCS_SCOUT_CLAUDE_RUNNER;
    else process.env.DOCS_SCOUT_CLAUDE_RUNNER = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("claudeRunnerPath uses ~/Automation/bin/claude-run when present, and can be turned off", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ds-home-"));
  try {
    assert.equal(claudeRunnerPath({}, home), null);
    const bin = path.join(home, "Automation", "bin", "claude-run");
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    fs.writeFileSync(bin, "#!/bin/sh\n");
    fs.chmodSync(bin, 0o755);
    assert.equal(claudeRunnerPath({}, home), bin);
    assert.equal(claudeRunnerPath({ DOCS_SCOUT_CLAUDE_RUNNER: "off" }, home), null);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("runClaude goes through the runner: prompt on stdin, model and timeout as flags", async () => {
  await withRunner("printf 'the answer\\n'", async (dir) => {
    const out = await runClaude("triage these facts", { model: "haiku", timeoutMs: 90000 });
    assert.equal(out, "the answer");
    assert.equal(fs.readFileSync(path.join(dir, "stdin"), "utf8"), "triage these facts");
    assert.deepEqual(fs.readFileSync(path.join(dir, "args"), "utf8").trim().split("\n"),
      ["--model", "haiku", "--timeout", "90", "--caller", "docs-scout"]);
  });
});

test("runClaude names a signed-out runner failure and keeps the runner's one-line reason", async () => {
  await withRunner("echo 'claude-run: signed-out: Failed to authenticate: run claude auth login' >&2; exit 10", async () => {
    await assert.rejects(runClaude("x", { model: "haiku" }), (e) => {
      assert.equal(e.kind, "signed-out");
      assert.match(e.message, /^signed-out \(exit 10\): signed-out: Failed to authenticate/);
      return true;
    });
  });
});

test("runClaude maps limit, timeout and other runner exits", async () => {
  for (const [code, kind] of [[11, "limit-reached"], [12, "timeout"], [13, "failed"]]) {
    await withRunner(`exit ${code}`, async () => {
      await assert.rejects(runClaude("x", { model: "haiku" }), (e) => e.kind === kind);
    });
  }
});
