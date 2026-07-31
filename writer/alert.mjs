/**
 * The MAJOR double-gate and the alert prose it unlocks.
 *
 * Triage (haiku) already flagged a fact as a MAJOR candidate. This is the
 * second, independent check the plan calls the double-gate: sonnet must name
 * which of the 5 criteria applies AND cite what in the fact's own text
 * justifies it, or the fact is downgraded — no alert, no page, it just sits
 * in the fact stream for whatever later reads it (a weekly brief, once one
 * exists). Any failure in this file — the gate call itself erroring, a
 * response that doesn't parse — resolves to NOT_MAJOR. The rule is "skip,
 * never a wrong alert": Anthony would rather miss a same-day nudge than have
 * his phone buzz for a maybe.
 */
import { runClaude } from "./ai.mjs";
import { MAJOR_CRITERIA, criteriaList } from "./lib/criteria.mjs";

function clean(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

/** Stable identity for the alerts ledger — prefers the source's own dedupe key, then the URL, then title. */
export function alertKey(fact) {
  if (fact.key) return `k:${fact.source}:${fact.key}`;
  if (fact.url) return `u:${fact.url}`;
  return `t:${fact.source}|${fact.title}`;
}

export function buildGatePrompt(fact, lineNo) {
  return `Anthony's "Docs Scout" system flagged the fact below as a candidate MAJOR item — the kind that interrupts him with a same-day phone alert. You are the second, independent check. MAJOR alerts must be rare and only for a genuine case, or Anthony starts ignoring them.

The 5 criteria, and ONLY these count as MAJOR:
${criteriaList()}

Fact [${lineNo}]:
area: ${fact.area || "?"}
source: ${fact.source}
title: ${clean(fact.title)}
${fact.published ? `date: ${String(fact.published).slice(0, 10)}\n` : ""}text: ${clean(fact.text).slice(0, 2000) || "(none)"}

Reply with EXACTLY one line, nothing else — no preamble, no markdown:
MAJOR|<criterion number 1-5>|<one sentence citing what in the fact's own text justifies it>
or
NOT_MAJOR|<one sentence why it does not clear the bar>`;
}

/** A MAJOR verdict without a valid 1–5 criterion citation is treated as NOT_MAJOR — a claim, not a citation, does not count. */
export function parseGateResponse(text) {
  const line =
    String(text || "")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) || "";
  const parts = line.split("|");
  const verdict = (parts[0] || "").trim().toUpperCase();

  if (verdict === "MAJOR") {
    const criterion = Number.parseInt((parts[1] || "").trim(), 10);
    const justification = clean(parts.slice(2).join("|"));
    if (Number.isInteger(criterion) && criterion >= 1 && criterion <= MAJOR_CRITERIA.length && justification) {
      return { major: true, criterion, justification };
    }
    return {
      major: false,
      criterion: null,
      justification: "gate said MAJOR but did not cite a valid criterion number — downgraded",
    };
  }

  const justification = clean(parts.slice(1).join("|")) || "gate did not confirm MAJOR";
  return { major: false, criterion: null, justification };
}

/**
 * @param {object} input
 * @param {object} input.fact
 * @param {number} input.lineNo
 * @param {object} [input.config]
 * @param {(prompt:string, opts:object)=>Promise<string>} [input.runModel]  injectable for tests
 * @param {(msg:string)=>void} [input.log]
 */
export async function doubleGate({ fact, lineNo, config = {}, runModel = runClaude, log = () => {} }) {
  const cfg = config.ai?.alertGate || {};
  const model = cfg.model || "sonnet";
  const timeoutMs = cfg.timeoutMs || 120000;
  try {
    const raw = await runModel(buildGatePrompt(fact, lineNo), { model, timeoutMs });
    const result = parseGateResponse(raw);
    if (!result.major) log(`double-gate: fact [${lineNo}] downgraded — ${result.justification}`);
    return result;
  } catch (err) {
    log(`double-gate: fact [${lineNo}] gate call failed (${err.message}) — treated as NOT_MAJOR, never a wrong alert`);
    return { major: false, criterion: null, justification: `gate call failed: ${err.message}` };
  }
}

export function buildProsePrompt(fact, lineNo, criterion) {
  return `Write the alert message Anthony will see on his phone and his Mac for a genuinely major AI-tool change. He is not a programmer — he directs AI coding agents day to day — so write in plain language, no jargon he'd have to look up. 2–4 sentences: what changed, why it concretely matters to him (name his stack if it applies — Claude Code, Codex, Vercel, Supabase, Next.js), and what if anything he needs to do about it. No preamble, no headers, no markdown — just the message body, ready to send as-is.

This clears MAJOR criterion ${criterion}: ${MAJOR_CRITERIA[criterion - 1]}.

Fact [${lineNo}]:
title: ${clean(fact.title)}
text: ${clean(fact.text).slice(0, 3000) || "(none)"}
${fact.url ? `url: ${fact.url}` : ""}`;
}

/**
 * Prose failing to generate must never suppress an already-double-gated
 * alert — the fallback is a plain restatement of the fact itself, per the
 * project's "any AI failure -> offline fallback template of raw facts" rule.
 */
export async function writeAlertProse({ fact, lineNo, criterion, config = {}, runModel = runClaude, log = () => {} }) {
  const cfg = config.ai?.alertProse || {};
  const model = cfg.model || "sonnet";
  const timeoutMs = cfg.timeoutMs || 120000;
  const fallback = `${clean(fact.title)}${fact.url ? ` — ${fact.url}` : ""}`;
  try {
    const prose = await runModel(buildProsePrompt(fact, lineNo, criterion), { model, timeoutMs });
    const trimmed = prose.trim();
    return trimmed || fallback;
  } catch (err) {
    log(`alert prose failed for fact [${lineNo}] (${err.message}) — using the plain fallback line`);
    return fallback;
  }
}
