import test from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, parseTriageResponse, deterministicFallback, triage } from "../writer/triage.mjs";

function fact(overrides = {}) {
  return {
    source: "claude-code-changelog",
    brief: "ai-tools",
    area: "claude-code",
    tier: "official",
    title: "Something changed",
    url: "https://example.com/a",
    published: "2026-07-31",
    text: "Some body text.",
    key: "a",
    ...overrides,
  };
}

test("buildPrompt includes every fact, numbered, and the MAJOR criteria", () => {
  const prompt = buildPrompt([fact({ title: "First" }), fact({ title: "Second" })]);
  assert.match(prompt, /\[1\][\s\S]*First/);
  assert.match(prompt, /\[2\][\s\S]*Second/);
  assert.match(prompt, /breaking change/);
  assert.match(prompt, /Not in his stack/i);
});

test("parseTriageResponse reads a well-formed pipe-delimited reply", () => {
  const text = "1|MAJOR|no|breaking change with a date\n2|OFFICIAL|yes|new recommended flag\n3|SKIP|no|irrelevant";
  const parsed = parseTriageResponse(text, 3);
  assert.equal(parsed.size, 3);
  assert.deepEqual(parsed.get(1), { lineNo: 1, tier: "MAJOR", practice: false, reason: "breaking change with a date" });
  assert.equal(parsed.get(2).practice, true);
  assert.equal(parsed.get(3).tier, "SKIP");
});

test("parseTriageResponse ignores preamble, code fences, blank lines and out-of-range numbers", () => {
  const text = [
    "```",
    "Sure, here is the classification:",
    "1|MAJOR|no|reason one",
    "",
    "99|OFFICIAL|no|out of range, must be dropped",
    "2|BOGUS_TIER|no|invalid tier, must be dropped",
    "3|community|YES|lowercase tier and practice still parse",
    "```",
  ].join("\n");
  const parsed = parseTriageResponse(text, 3);
  assert.equal(parsed.size, 2);
  assert.equal(parsed.get(1).tier, "MAJOR");
  assert.equal(parsed.get(3).tier, "COMMUNITY");
  assert.equal(parsed.get(3).practice, true);
  assert.equal(parsed.has(2), false);
  assert.equal(parsed.has(99), false);
});

test("parseTriageResponse keeps a reason that itself contains a pipe character", () => {
  const parsed = parseTriageResponse("1|OFFICIAL|no|see docs.example.com/a|b for details", 1);
  assert.equal(parsed.get(1).reason, "see docs.example.com/a|b for details");
});

test("parseTriageResponse returns an empty map for total garbage", () => {
  assert.equal(parseTriageResponse("I cannot help with that.", 3).size, 0);
  assert.equal(parseTriageResponse("", 3).size, 0);
});

test("deterministicFallback never assigns MAJOR and uses each fact's own tier", () => {
  const facts = [fact({ tier: "official" }), fact({ tier: "community" })];
  const results = deterministicFallback(facts);
  assert.equal(results[0].tier, "OFFICIAL");
  assert.equal(results[1].tier, "COMMUNITY");
  for (const r of results) {
    assert.notEqual(r.tier, "MAJOR");
    assert.equal(r.practice, false);
  }
});

test("triage() with an empty fact list does nothing and calls no model", async () => {
  let calls = 0;
  const result = await triage({ facts: [], runModel: async () => { calls += 1; return ""; } });
  assert.deepEqual(result, { ok: true, usedModel: null, results: [] });
  assert.equal(calls, 0);
});

test("triage() succeeds on the primary (haiku) model and fills gaps the model didn't cover", async () => {
  const facts = [fact({ title: "A" }), fact({ title: "B" })];
  const calls = [];
  const runModel = async (prompt, opts) => {
    calls.push(opts.model);
    return "1|OFFICIAL|no|covered fact 1 only";
  };
  const result = await triage({ facts, config: {}, runModel });
  assert.equal(result.ok, true);
  assert.equal(result.usedModel, "haiku");
  assert.equal(calls.length, 1, "must not spend a retry when the primary attempt parses");
  assert.equal(result.results[0].tier, "OFFICIAL");
  assert.equal(result.results[1].tier, "OFFICIAL"); // uncovered fact 2 defaults from its own tier, safe (never MAJOR)
  assert.equal(result.results[1].reason, "not classified by triage");
});

test("triage() retries on sonnet when the primary model's reply has no parseable lines", async () => {
  const facts = [fact()];
  const calls = [];
  const runModel = async (prompt, opts) => {
    calls.push(opts.model);
    if (opts.model === "haiku") return "I refuse to classify this.";
    return "1|MAJOR|no|clean on retry";
  };
  const result = await triage({ facts, config: {}, runModel });
  assert.equal(result.ok, true);
  assert.equal(result.usedModel, "sonnet");
  assert.deepEqual(calls, ["haiku", "sonnet"]);
  assert.equal(result.results[0].tier, "MAJOR");
});

test("triage() falls back to deterministic classification when both attempts fail — bogus model, no crash, alert path disabled", async () => {
  const facts = [fact({ tier: "official" }), fact({ tier: "community" })];
  const logs = [];
  const runModel = async () => {
    throw new Error('unknown claude model "bogus"');
  };
  const result = await triage({ facts, config: {}, runModel, log: (m) => logs.push(m) });
  assert.equal(result.ok, false);
  assert.equal(result.usedModel, null);
  assert.equal(result.results.length, 2);
  for (const r of result.results) assert.notEqual(r.tier, "MAJOR");
  assert.ok(logs.some((l) => l.includes("falling back to deterministic")));
});

test("triage() also falls back when the model throws on the retry after succeeding-with-nothing on the primary", async () => {
  const facts = [fact()];
  let attempt = 0;
  const runModel = async () => {
    attempt += 1;
    if (attempt === 1) return "unparseable nonsense";
    throw new Error("network error");
  };
  const result = await triage({ facts, config: {}, runModel });
  assert.equal(result.ok, false);
  assert.equal(result.results[0].tier, "OFFICIAL");
});

test("triage() honours config.ai.triage model overrides", async () => {
  const facts = [fact()];
  const seen = [];
  const runModel = async (prompt, opts) => {
    seen.push(opts.model);
    return "1|OFFICIAL|no|ok";
  };
  await triage({ facts, config: { ai: { triage: { model: "custom-primary" } } }, runModel });
  assert.deepEqual(seen, ["custom-primary"]);
});

test("triage() sends facts in chunks of batchSize, numbers each chunk from 1, and maps results back to sheet line numbers", async () => {
  const facts = Array.from({ length: 60 }, (_, i) => fact({ title: `Fact ${i + 1}` }));
  const prompts = [];
  const runModel = async (prompt) => {
    prompts.push(prompt);
    const count = (prompt.match(/^\[\d+\] area=/gm) || []).length;
    const lines = [];
    for (let n = 1; n <= count; n += 1) lines.push(`${n}|OFFICIAL|no|ok`);
    // Chunk 3 (facts 51-60): flag its 2nd fact, i.e. sheet fact 52.
    if (prompts.length === 3) lines[1] = "2|MAJOR|no|breaking change with a date";
    return lines.join("\n");
  };
  const result = await triage({ facts, config: { ai: { triage: { batchSize: 25 } } }, runModel });
  assert.equal(prompts.length, 3);
  assert.match(prompts[0], /\[25\][\s\S]*Fact 25/);
  assert.doesNotMatch(prompts[0], /Fact 26\b/);
  assert.match(prompts[2], /\[1\][^\n]*\ntitle: Fact 51\b/);
  assert.equal(result.ok, true);
  assert.equal(result.usedModel, "haiku");
  assert.equal(result.results.length, 60);
  assert.deepEqual(result.results.map((r) => r.lineNo), Array.from({ length: 60 }, (_, i) => i + 1));
  const majors = result.results.filter((r) => r.tier === "MAJOR");
  assert.equal(majors.length, 1);
  assert.equal(majors[0].lineNo, 52);
});

test("triage() defaults to chunks of 25 and a 180s per-call timeout", async () => {
  const facts = Array.from({ length: 26 }, () => fact());
  const seen = [];
  const runModel = async (prompt, opts) => {
    seen.push(opts.timeoutMs);
    return "1|OFFICIAL|no|ok";
  };
  await triage({ facts, config: {}, runModel });
  assert.deepEqual(seen, [180000, 180000]);
});

test("triage() falls back only for a chunk that fails; a MAJOR in a healthy chunk survives", async () => {
  const facts = Array.from({ length: 4 }, () => fact({ tier: "official" }));
  let call = 0;
  const runModel = async () => {
    call += 1;
    if (call <= 2) return "unparseable nonsense"; // chunk 1: haiku + sonnet both unparseable
    return "1|MAJOR|no|breaking\n2|OFFICIAL|no|ok"; // chunk 2 on haiku
  };
  const logs = [];
  const result = await triage({ facts, config: { ai: { triage: { batchSize: 2 } } }, runModel, log: (m) => logs.push(m) });
  assert.equal(call, 3, "an unparseable chunk must not stop later chunks from being tried");
  assert.equal(result.ok, false);
  assert.equal(result.usedModel, "haiku");
  assert.deepEqual(result.results.map((r) => r.tier), ["OFFICIAL", "OFFICIAL", "MAJOR", "OFFICIAL"]);
  assert.equal(result.results[2].lineNo, 3);
  assert.match(result.results[0].reason, /deterministic fallback/);
  assert.ok(logs.some((l) => l.includes("1 of 2 chunk(s) failed")));
});

test("triage() stops calling the model after a chunk where both attempts fail to run (timeouts) — bounded worst case", async () => {
  const facts = Array.from({ length: 6 }, () => fact());
  let calls = 0;
  const runModel = async () => {
    calls += 1;
    throw new Error("timed out after 180000ms");
  };
  const logs = [];
  const result = await triage({ facts, config: { ai: { triage: { batchSize: 2 } } }, runModel, log: (m) => logs.push(m) });
  assert.equal(calls, 2, "only the first chunk's two attempts are spent");
  assert.equal(result.ok, false);
  assert.equal(result.usedModel, null);
  assert.equal(result.results.length, 6);
  for (const r of result.results) assert.notEqual(r.tier, "MAJOR");
  assert.ok(logs.some((l) => l.includes("falling back to deterministic")));
});

test("triage() reports every model it used when chunks needed different ones", async () => {
  const facts = Array.from({ length: 2 }, () => fact());
  let call = 0;
  const runModel = async (prompt, opts) => {
    call += 1;
    if (call === 2 && opts.model === "haiku") throw new Error("exit 1");
    return "1|OFFICIAL|no|ok";
  };
  const result = await triage({ facts, config: { ai: { triage: { batchSize: 1 } } }, runModel });
  assert.equal(result.ok, true);
  assert.equal(result.usedModel, "haiku+sonnet");
});
