import test from "node:test";
import assert from "node:assert/strict";
import { alertKey, buildGatePrompt, parseGateResponse, doubleGate, writeAlertProse } from "../writer/alert.mjs";

function fact(overrides = {}) {
  return {
    source: "claude-code-changelog",
    area: "claude-code",
    title: "Breaking change to a flag",
    url: "https://example.com/a",
    published: "2026-07-31",
    text: "Detailed breaking-change text.",
    key: "abc",
    ...overrides,
  };
}

test("alertKey prefers the source's own dedupe key, then url, then title", () => {
  assert.equal(alertKey(fact({ key: "abc" })), "k:claude-code-changelog:abc");
  assert.equal(alertKey(fact({ key: null, url: "https://example.com/a" })), "u:https://example.com/a");
  assert.equal(
    alertKey(fact({ key: null, url: null, title: "T" })),
    "t:claude-code-changelog|T",
  );
});

test("buildGatePrompt cites the fact's own text and all 5 criteria", () => {
  const prompt = buildGatePrompt(fact(), 3);
  assert.match(prompt, /\[3\]/);
  assert.match(prompt, /Detailed breaking-change text/);
  assert.match(prompt, /5\./); // fifth criterion present
});

test("parseGateResponse accepts a well-formed MAJOR verdict with a valid criterion", () => {
  const result = parseGateResponse("MAJOR|1|the text states an EOL date");
  assert.deepEqual(result, { major: true, criterion: 1, justification: "the text states an EOL date" });
});

test("parseGateResponse accepts NOT_MAJOR", () => {
  const result = parseGateResponse("NOT_MAJOR|no date given, too vague");
  assert.equal(result.major, false);
  assert.equal(result.criterion, null);
  assert.equal(result.justification, "no date given, too vague");
});

test("parseGateResponse downgrades a MAJOR verdict with an out-of-range or missing criterion", () => {
  assert.equal(parseGateResponse("MAJOR|9|bogus criterion").major, false);
  assert.equal(parseGateResponse("MAJOR|not-a-number|bogus").major, false);
  assert.equal(parseGateResponse("MAJOR").major, false);
});

test("parseGateResponse downgrades a MAJOR verdict with no justification text", () => {
  assert.equal(parseGateResponse("MAJOR|1|").major, false);
});

test("parseGateResponse treats garbage as NOT_MAJOR rather than throwing", () => {
  assert.equal(parseGateResponse("I'm not sure about this one.").major, false);
  assert.equal(parseGateResponse("").major, false);
});

test("doubleGate returns the parsed verdict on a clean MAJOR response", async () => {
  const runModel = async () => "MAJOR|2|explicit CVE mentioned in the text";
  const result = await doubleGate({ fact: fact(), lineNo: 1, config: {}, runModel });
  assert.deepEqual(result, { major: true, criterion: 2, justification: "explicit CVE mentioned in the text" });
});

test("doubleGate fails CLOSED (NOT_MAJOR) when the gate model call itself throws — never a wrong alert", async () => {
  const logs = [];
  const runModel = async () => {
    throw new Error("bogus model");
  };
  const result = await doubleGate({ fact: fact(), lineNo: 1, config: {}, runModel, log: (m) => logs.push(m) });
  assert.equal(result.major, false);
  assert.match(result.justification, /gate call failed/);
  assert.ok(logs.some((l) => l.includes("NOT_MAJOR")));
});

test("doubleGate honours config.ai.alertGate model override", async () => {
  const seen = [];
  const runModel = async (prompt, opts) => {
    seen.push(opts.model);
    return "NOT_MAJOR|test";
  };
  await doubleGate({ fact: fact(), lineNo: 1, config: { ai: { alertGate: { model: "custom" } } }, runModel });
  assert.deepEqual(seen, ["custom"]);
});

test("writeAlertProse returns the model's prose on success", async () => {
  const runModel = async () => "Plain-language alert body.";
  const prose = await writeAlertProse({ fact: fact(), lineNo: 1, criterion: 1, config: {}, runModel });
  assert.equal(prose, "Plain-language alert body.");
});

test("writeAlertProse falls back to a plain title+url line when the model call fails — a gated MAJOR must still alert", async () => {
  const runModel = async () => {
    throw new Error("timed out");
  };
  const prose = await writeAlertProse({
    fact: fact({ title: "Breaking change to a flag", url: "https://example.com/a" }),
    lineNo: 1,
    criterion: 1,
    config: {},
    runModel,
  });
  assert.equal(prose, "Breaking change to a flag — https://example.com/a");
});

test("writeAlertProse falls back to the plain line when the model returns only whitespace", async () => {
  const runModel = async () => "   \n  ";
  const prose = await writeAlertProse({ fact: fact({ url: null }), lineNo: 1, criterion: 1, config: {}, runModel });
  assert.equal(prose, "Breaking change to a flag");
});
