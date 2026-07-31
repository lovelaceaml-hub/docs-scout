/**
 * Shared triage doctrine — Anthony's profile card and the 5 MAJOR criteria.
 *
 * Both live here, once, because triage.mjs (haiku, classifies every fact) and
 * alert.mjs (sonnet, double-gates a MAJOR claim before it is allowed to page
 * Anthony) must agree on exactly the same definition of MAJOR. Text is copied
 * from the plan almost verbatim on purpose — this is doctrine, not prose to
 * improve on.
 */

export const PROFILE_CARD = `Anthony's stack: Next.js on Vercel (family budget app), Supabase (Postgres/auth/edge functions), Firebase (church apps), Claude Code daily (skills/subagents/MCP/hooks), Codex CLI as a second agent, agy/Antigravity. Subscriptions he pays for: Claude, ChatGPT, Gemini, image generators.

He is a solo non-programmer who builds everything through AI agents like you — he does not read source code himself, so "for a programmer" framing is wrong; "for someone directing an AI agent" is right.

Triage rule: his stack ranks first, but a genuinely beneficial item outside his current stack is still OFFICIAL or COMMUNITY, never SKIP. "Not in his stack" is NOT a reason to SKIP something. SKIP is reserved for irrelevant noise — content with no bearing on building software with AI tools at all.`;

/**
 * Numbered 1–5 on purpose: the double-gate in alert.mjs requires sonnet to
 * cite one of these numbers, and "cites a number that isn't 1–5" is itself a
 * signal the justification is not real.
 */
export const MAJOR_CRITERIA = [
  "breaking change, deprecation, or end-of-life with a stated date, for a tool he actually uses",
  "a security advisory or CVE",
  "a semver-major release of Claude Code, Codex CLI, Next.js, or supabase-js",
  "a pricing, plan, or usage-limit change on a subscription he holds (Claude, ChatGPT, Gemini, Vercel, Supabase)",
  "a flagship release from Anthropic, OpenAI, or Google — a new frontier model, or a product on the scale of Skills, Sora, or a new Gemini generation",
];

export function criteriaList() {
  return MAJOR_CRITERIA.map((c, i) => `${i + 1}. ${c}`).join("\n");
}
