/**
 * Triage — classify every fact on today's sheet into MAJOR / OFFICIAL /
 * COMMUNITY / SKIP, plus a PRACTICE flag for guide candidates. Haiku does
 * this by default (cheap, runs on every fact every day); a bad or unparsable
 * response is retried once on sonnet; if that fails too, a deterministic
 * fallback classifies by each fact's own known tier field. The fallback never
 * assigns MAJOR — an AI outage must never become a false page, and "nothing
 * is lost" because every fact still gets a tier, just not an AI-judged one.
 *
 * Pipe-delimited, not JSON (see writer/ai.mjs's runStructured doc comment):
 * this is a flat per-line classification, and the plan found that protocol
 * more robust here than asking a model to hold a whole JSON array together.
 */
import { runClaude } from "./ai.mjs";
import { PROFILE_CARD, criteriaList } from "./lib/criteria.mjs";

const VALID_TIERS = new Set(["MAJOR", "OFFICIAL", "COMMUNITY", "SKIP"]);

function clean(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

function factBlock(fact, n) {
  const meta = [`[${n}] area=${fact.area || "?"}`, `tier=${fact.tier || "official"}`, `source=${fact.source}`];
  if (fact.published) meta.push(`date=${String(fact.published).slice(0, 10)}`);
  const title = clean(fact.title);
  // Clipped short on purpose — triage only needs enough to classify, and it
  // runs on every fact every day, unlike a brief bullet that quotes in full.
  const text = clean(fact.text).slice(0, 600);
  return `${meta.join(" ")}\ntitle: ${title}\n${text ? `text: ${text}` : "text: (none)"}`;
}

export function buildFactSummary(facts) {
  return facts.map((f, i) => factBlock(f, i + 1)).join("\n\n");
}

export function buildPrompt(facts) {
  return `You are triaging today's fact sheet for "Docs Scout" — a system that watches the AI-tool docs, changelogs and news Anthony follows and tells him plainly what changed.

${PROFILE_CARD}

Classify each numbered fact below into exactly one tier:
  MAJOR     — meets one of these 5 criteria, and ONLY these:
${criteriaList()}
  OFFICIAL  — a real change from an official source, not urgent enough to page him today
  COMMUNITY — from a community source (Reddit, Hacker News, a GitHub issue/discussion), not official
  SKIP      — irrelevant noise only. "Not in his stack" is NEVER by itself a reason to SKIP.

Also set PRACTICE=yes when the fact suggests a concrete practice, setting or feature Anthony is probably not already using — a candidate for his living guides later. Otherwise PRACTICE=no.

Reply with EXACTLY one line per fact below, nothing else — no preamble, no headers, no markdown fences, one fact per line, in this exact shape:
<n>|<TIER>|<PRACTICE>|<one short reason, no pipe characters>

FACTS:
${buildFactSummary(facts)}`;
}

/** Parse a pipe-delimited reply defensively. Malformed or out-of-range lines are dropped, never fatal. */
export function parseTriageResponse(text, factCount) {
  const byLine = new Map();
  for (const raw of String(text || "").split("\n")) {
    const line = raw.trim();
    if (!line || !/^\d+\s*\|/.test(line)) continue;
    const parts = line.split("|");
    if (parts.length < 4) continue;
    const lineNo = Number.parseInt(parts[0].trim(), 10);
    if (!Number.isInteger(lineNo) || lineNo < 1 || lineNo > factCount) continue;
    const tier = parts[1].trim().toUpperCase();
    if (!VALID_TIERS.has(tier)) continue;
    const practice = /^y/i.test(parts[2].trim());
    const reason = clean(parts.slice(3).join("|"));
    byLine.set(lineNo, { lineNo, tier, practice, reason });
  }
  return byLine;
}

function defaultTierFor(fact) {
  return String(fact.tier || "official").toUpperCase() === "COMMUNITY" ? "COMMUNITY" : "OFFICIAL";
}

/** Fill any fact the model didn't cover with a safe (never-MAJOR) default, so every fact always gets a result. */
function fillResults(facts, parsedByLine) {
  return facts.map((fact, i) => {
    const n = i + 1;
    return (
      parsedByLine.get(n) || {
        lineNo: n,
        tier: defaultTierFor(fact),
        practice: false,
        reason: "not classified by triage",
      }
    );
  });
}

/** Used when both AI attempts fail outright. Every fact still gets a tier; MAJOR is never assigned here. */
export function deterministicFallback(facts) {
  return facts.map((fact, i) => ({
    lineNo: i + 1,
    tier: defaultTierFor(fact),
    practice: false,
    reason: "AI triage unavailable — deterministic fallback",
  }));
}

/** Re-number a chunk's results (numbered 1..k in its own prompt) back onto the whole sheet. */
function offsetResults(results, offset) {
  return results.map((r) => ({ ...r, lineNo: r.lineNo + offset }));
}

/**
 * One chunk: primary model, then the retry model, each with its own timeout.
 * `threw` is true only when BOTH attempts failed to run at all (timeout, exit,
 * missing CLI) — the signal that the model itself is unhealthy right now, as
 * opposed to a reply that merely did not parse.
 */
async function triageChunk({ facts, primaryModel, retryModel, timeoutMs, runModel, log, tag }) {
  const prompt = buildPrompt(facts);
  let throws = 0;
  for (const [model, label] of [
    [primaryModel, "primary"],
    [retryModel, "retry"],
  ]) {
    try {
      const raw = await runModel(prompt, { model, timeoutMs });
      const parsed = parseTriageResponse(raw, facts.length);
      if (parsed.size > 0) {
        return { ok: true, usedModel: model, results: fillResults(facts, parsed), threw: false };
      }
      log(`triage${tag} (${label}, ${model}): response had no parseable lines`);
    } catch (err) {
      throws += 1;
      log(`triage${tag} (${label}, ${model}) failed: ${err.message}`);
    }
  }
  return { ok: false, usedModel: null, results: deterministicFallback(facts), threw: throws === 2 };
}

/**
 * Facts are sent in chunks of `config.ai.triage.batchSize` (default 25), each
 * its own model call with its own timeout, and the results are merged back in
 * sheet order. One call over the whole sheet stopped fitting in the timeout
 * once a busy day reached 58-78 facts (Sept 29-30, 2026: haiku and sonnet both
 * timed out at 120s, the alert path was off both days); a chunk of 25 is a
 * fraction of that work. A chunk that fails on both models gets the
 * deterministic fallback for its facts only, so a MAJOR in a healthy chunk can
 * still alert. If both models fail to RUN (timeout/exit) on a chunk, later
 * chunks skip the model entirely — that bounds a bad morning to one chunk's
 * worth of timeouts instead of one per chunk.
 *
 * @param {object} input
 * @param {object[]} input.facts
 * @param {object} [input.config]   the loaded config.json (reads config.ai.triage)
 * @param {(prompt:string, opts:object)=>Promise<string>} [input.runModel]  injectable for tests; defaults to writer/ai.mjs's runClaude
 * @param {(msg:string)=>void} [input.log]
 * @returns {Promise<{ok:boolean, usedModel:string|null, results:object[]}>}
 */
export async function triage({ facts, config = {}, runModel = runClaude, log = () => {} }) {
  if (!facts || facts.length === 0) return { ok: true, usedModel: null, results: [] };

  const cfg = config.ai?.triage || {};
  const primaryModel = cfg.model || "haiku";
  const retryModel = cfg.retryModel || "sonnet";
  const timeoutMs = cfg.timeoutMs || 180000;
  const batchSize = Math.max(1, Number.parseInt(cfg.batchSize, 10) || 25);

  const chunks = [];
  for (let start = 0; start < facts.length; start += batchSize) chunks.push(facts.slice(start, start + batchSize));

  const results = [];
  const models = new Set();
  let failedChunks = 0;
  let modelDown = false;
  for (const [i, chunk] of chunks.entries()) {
    const offset = i * batchSize;
    const tag = chunks.length > 1 ? ` [${i + 1}/${chunks.length}, facts ${offset + 1}-${offset + chunk.length}]` : "";
    if (modelDown) {
      failedChunks += 1;
      results.push(...offsetResults(deterministicFallback(chunk), offset));
      continue;
    }
    const out = await triageChunk({ facts: chunk, primaryModel, retryModel, timeoutMs, runModel, log, tag });
    results.push(...offsetResults(out.results, offset));
    if (out.ok) {
      models.add(out.usedModel);
    } else {
      failedChunks += 1;
      if (out.threw) modelDown = true;
    }
  }

  const usedModel = models.size ? [...models].join("+") : null;
  if (failedChunks === chunks.length) {
    log("triage: both attempts failed — falling back to deterministic tier-based classification (alert path disabled this run)");
    return { ok: false, usedModel: null, results };
  }
  if (failedChunks > 0) {
    log(`triage: ${failedChunks} of ${chunks.length} chunk(s) failed — deterministic fallback for those facts only (no MAJOR from them this run)`);
    return { ok: false, usedModel, results };
  }
  return { ok: true, usedModel, results };
}

export const _internal = { defaultTierFor, fillResults };
