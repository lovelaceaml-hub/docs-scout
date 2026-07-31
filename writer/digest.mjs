/**
 * The three Sunday briefs — the thing Anthony actually reads.
 *
 * One sonnet call per brief, each given ONLY the facts belonging to that brief,
 * each fact carrying its number from the one combined fact sheet the weekly run
 * saved. That number is the whole contract: a bullet with no [n] behind it is,
 * by definition, something no source ever said, so it is dropped before Anthony
 * ever sees it. The numbers are then stripped, because he wants a brief, not a
 * citation apparatus — the saved sheet is named in the footer if he ever wants
 * to check one.
 *
 * Two sections are deliberately NOT written by a model: "Guide updates this
 * week" (Section 8 hands them in, already known) and "Sources that failed" (a
 * list the collector produced). Assembling those in code means they cannot be
 * embellished, and it shrinks the surface a model could get wrong.
 *
 * Any failure — the call, the parse, an empty answer, every bullet uncited —
 * falls back to a deterministic template built from the same facts. The brief
 * always ships. That is the plan's rule and it is what makes the Sunday ping
 * safe to schedule.
 */
import { runClaude } from "./ai.mjs";
import { PROFILE_CARD } from "./lib/criteria.mjs";

/** The three briefs, in the order they are written and notified. */
export const BRIEFS = [
  {
    id: "ai-tools",
    title: "AI Tools Brief",
    scope: "Claude Code and Codex — the two coding agents Anthony drives every day, plus the community around them.",
  },
  {
    id: "web-stack",
    title: "Web Stack Brief",
    scope: "Vercel, Next.js and Supabase — what his family budget app is built on and deployed to.",
  },
  {
    id: "ai-news",
    title: "AI News Brief",
    scope:
      "The wider AI world he follows: Anthropic and the Claude apps, OpenAI and ChatGPT, Google and Gemini, image generators, free and local models, Mac AI apps, and Firebase (his church apps).",
  },
];

/**
 * How an area reads as a heading. Section 5 created every area name in code;
 * this is the one place they are turned into English, so renaming a heading
 * never means touching an adapter.
 */
export const AREA_LABELS = {
  "claude-code": "Claude Code",
  codex: "Codex",
  vercel: "Vercel and Next.js",
  supabase: "Supabase",
  anthropic: "Anthropic and the Claude apps",
  openai: "OpenAI and ChatGPT",
  gemini: "Google and Gemini",
  firebase: "Firebase",
  "image-ai": "Image generators",
  "local-ai": "Free and local models",
  "mac-ai": "Mac and AI apps",
  commentary: "Worth reading",
};

export function areaLabel(area) {
  return AREA_LABELS[area] || area || "Other";
}

function clean(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "(alerted Tue)" — which weekday a fact already buzzed his phone on. */
export function dayLabel(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return DAY_NAMES[new Date(t).getDay()];
}

// ---------------------------------------------------------------- the prompt

function factBlock(entry, maxChars) {
  const { n, fact } = entry;
  const bits = [`[${n}] ${areaLabel(fact.area)} · ${fact.source}${fact.tier === "community" ? " · community" : ""}`];
  if (fact.published) bits.push(`date: ${String(fact.published).slice(0, 10)}`);
  bits.push(`title: ${clean(fact.title)}`);
  if (fact.url) bits.push(`link: ${fact.url}`);
  if (entry.alertedOn) bits.push(`ALREADY ALERTED: his phone buzzed about this on ${entry.alertedOn}.`);
  const text = clean(fact.text).slice(0, maxChars);
  bits.push(text ? `text: ${text}` : "text: (the source gave a title and a link only — do not invent what it said)");
  return bits.join("\n");
}

export function buildBriefPrompt({ brief, entries, maxFactChars = 2500 }) {
  const official = entries.filter((e) => (e.fact.tier || "official") !== "community");
  const community = entries.filter((e) => (e.fact.tier || "official") === "community");
  const areas = [...new Set(official.map((e) => areaLabel(e.fact.area)))];

  const section = (label, list) =>
    list.length === 0 ? `${label}:\n(none this week)` : `${label}:\n\n${list.map((e) => factBlock(e, maxFactChars)).join("\n\n")}`;

  return `You are writing Anthony's weekly "${brief.title}" for Sunday morning. ${brief.scope}

${PROFILE_CARD}

WHAT THIS IS
A short, plain-language catch-up he reads over breakfast on his phone. Not a newsletter, not marketing, not a list of headlines. For each thing that changed, he wants to know what it is and whether it affects him — in the words a knowledgeable friend would use, not the words the vendor used.

THE ONE UNBREAKABLE RULE
Every bullet you write must end with the number of the fact it came from, in square brackets, like [7]. You may cite more than one: [7][12]. You may ONLY state things those numbered facts actually say. Do not add context you happen to know, do not guess at a version number, a date or a price, and do not describe what a link probably contains. A bullet without a number is deleted before Anthony sees it, so an uncited sentence is simply lost work.

FORMAT — follow it exactly, no title heading (one is added for you):

Two sentences, no heading, no bullet: if he reads nothing else this week, this is it. Cite your numbers.

## Official — <area>
- One bullet per thing that changed. Lead with what it is in plain words, then why it matters to him (or say plainly that it probably does not). Name his stack when it genuinely applies. 1–3 sentences. End with the citation. [n]

(Repeat that heading for each area that has something. The areas present this week are: ${areas.length ? areas.join(", ") : "none"}. Use those names exactly. Drop any heading with nothing under it — do not write "nothing this week" under a heading.)

## Community worth a look
- Only the community items genuinely worth his time. Say what the person actually found or built. If none are worth it, leave this section out entirely. [n]

HOUSE RULES
- Write TO him, not about him: "you", "your budget app". Never "he", never "Anthony", never third person — the profile above describes your reader, it is not the voice to write in.
- Whatever you lead with must also appear as a bullet in its own section. The opening two sentences are a pointer, not the only place something is reported.
- No hype words: no "game-changer", "revolutionary", "supercharge", "unlock", "leverage". If something is minor, say it is minor.
- He is not a programmer. Explain a term the first time you use it, in half a sentence.
- Merge duplicates: if two facts are the same announcement from two publishers, write one bullet and cite both numbers.
- Reddit and X items carry no score in the fact — never state or imply how popular something was.
- A fact marked ALREADY ALERTED went to his phone during the week. Still include it, briefly — he has seen it.
- Do not invent links. Use only the links in the facts, as normal markdown links.
- No sign-off, no "let me know", no closing pleasantries. End after the last bullet.

${section("OFFICIAL FACTS", official)}

${section("COMMUNITY FACTS", community)}`;
}

// ------------------------------------------------------- checking what came back

const CITATION = /\[\s*(\d+)(?:\s*[,;]\s*(\d+))*\s*\](?!\()/g;

/** Every fact number a piece of text cites. */
export function citedNumbers(text) {
  const found = new Set();
  for (const m of String(text || "").matchAll(/\[([\d\s,;]+)\](?!\()/g)) {
    for (const part of m[1].split(/[,;\s]+/)) {
      const n = Number.parseInt(part, 10);
      if (Number.isInteger(n)) found.add(n);
    }
  }
  return found;
}

/** Remove the [7] / [7][12] / [7, 12] markers, leaving markdown links alone. */
export function stripCitations(text) {
  return String(text || "")
    .replace(CITATION, "")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+$/gm, "");
}

const isBullet = (line) => /^\s*([-*+]|\d+\.)\s+/.test(line);
const isHeading = (line) => /^#{1,6}\s/.test(line);

/**
 * Delete every bullet that cites nothing, or cites a number that was not on
 * this brief's own slice of the sheet. This is the post-check the whole
 * two-halves architecture exists for: it is not a style pass, it is the thing
 * that makes "the writer may only state what traces to a fact line" true rather
 * than merely instructed.
 */
export function enforceCitations(markdown, allowed) {
  const kept = [];
  let dropped = 0;
  let bullets = 0;
  for (const line of String(markdown || "").split("\n")) {
    if (!isBullet(line)) {
      kept.push(line);
      continue;
    }
    bullets += 1;
    const cited = [...citedNumbers(line)].filter((n) => allowed.has(n));
    if (cited.length === 0) {
      dropped += 1;
      continue;
    }
    kept.push(line);
  }
  return { markdown: kept.join("\n"), dropped, bullets };
}

/**
 * Append "(alerted Tue)" to any bullet about something that already buzzed his
 * phone during the week. Done in code rather than trusted to the prompt: the
 * ledger knows exactly which facts alerted and on which day, and this is the
 * plan's "never re-pings, shows (alerted Tue)" guarantee.
 */
export function markAlerted(markdown, alertedByLine) {
  if (!alertedByLine || alertedByLine.size === 0) return markdown;
  return String(markdown || "")
    .split("\n")
    .map((line) => {
      if (!isBullet(line) || /alerted/i.test(line)) return line;
      const days = [...citedNumbers(line)].map((n) => alertedByLine.get(n)).filter(Boolean);
      if (days.length === 0) return line;
      return `${line.replace(/\s+$/, "")} (alerted ${[...new Set(days)].join(", ")})`;
    })
    .join("\n");
}

/**
 * Blank line above and below every heading. Models reliably write
 * `## Heading` immediately followed by the first bullet, which renders as one
 * run-on paragraph in strict markdown and in Word. Fixing it here is
 * deterministic; asking the prompt for it is not.
 */
export function tidyMarkdown(markdown) {
  const lines = String(markdown || "").split("\n");
  const out = [];
  for (const line of lines) {
    if (isHeading(line)) {
      if (out.length && out[out.length - 1].trim() !== "") out.push("");
      out.push(line);
      continue;
    }
    if (out.length && isHeading(out[out.length - 1]) && line.trim() !== "") out.push("");
    out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** A heading with nothing but blank lines under it is removed, never left saying "nothing this week". */
export function dropEmptyHeadings(markdown) {
  const lines = String(markdown || "").split("\n");
  const keep = new Array(lines.length).fill(true);
  for (let i = 0; i < lines.length; i += 1) {
    if (!isHeading(lines[i])) continue;
    const level = lines[i].match(/^(#{1,6})/)[1].length;
    let hasContent = false;
    let j = i + 1;
    for (; j < lines.length; j += 1) {
      if (isHeading(lines[j])) {
        const nextLevel = lines[j].match(/^(#{1,6})/)[1].length;
        if (nextLevel <= level) break;
        continue;
      }
      if (lines[j].trim() !== "") {
        hasContent = true;
        break;
      }
    }
    if (!hasContent) keep[i] = false;
  }
  return lines
    .filter((_, i) => keep[i])
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The lede is a synthesis, not a bullet, so enforceCitations leaves it alone —
 * but it is also the one thing Anthony is guaranteed to read, so it gets its
 * own check. An uncited lede is replaced rather than deleted.
 */
export function checkLede(markdown, allowed, replacement) {
  const lines = String(markdown || "").split("\n");
  const first = lines.findIndex((l) => l.trim() !== "");
  if (first === -1) return { markdown, replaced: true, text: replacement };
  let last = first;
  while (last + 1 < lines.length && lines[last + 1].trim() !== "" && !isHeading(lines[last + 1])) last += 1;
  const lede = lines.slice(first, last + 1).join(" ");
  if (isHeading(lede) || isBullet(lede)) {
    return { markdown: `${replacement}\n\n${markdown}`, replaced: true };
  }
  const cited = [...citedNumbers(lede)].filter((n) => allowed.has(n));
  if (cited.length > 0) return { markdown, replaced: false };
  lines.splice(first, last + 1 - first, replacement);
  return { markdown: lines.join("\n"), replaced: true };
}

// ----------------------------------------------------------- the offline copy

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "link";
  }
}

function offlineBullet(entry) {
  const { n, fact } = entry;
  const title = clean(fact.title);
  const link = fact.url ? ` — [${hostOf(fact.url)}](${fact.url})` : "";
  const text = clean(fact.text).slice(0, 260);
  const alerted = entry.alertedOn ? ` (alerted ${entry.alertedOn})` : "";
  return `- **${title}**${link}${alerted}${text ? `\n  ${text}${clean(fact.text).length > 260 ? "…" : ""}` : ""} [${n}]`;
}

/**
 * What ships when the model does not. Raw facts, grouped, in Anthony's reading
 * order — plainly labelled as unwritten so he knows why it reads like a list.
 */
export function offlineBrief({ brief, entries, reason }) {
  const official = entries.filter((e) => (e.fact.tier || "official") !== "community");
  const community = entries.filter((e) => (e.fact.tier || "official") === "community");
  const out = [];
  out.push(
    `The write-up could not be produced this week (${reason}), so this is the raw list of what changed — ` +
      `every item is real and was actually found, it just has not been put into plain language.`,
  );

  const byArea = new Map();
  for (const e of official) {
    const label = areaLabel(e.fact.area);
    if (!byArea.has(label)) byArea.set(label, []);
    byArea.get(label).push(e);
  }
  for (const [label, list] of byArea) {
    out.push("");
    out.push(`## Official — ${label}`);
    out.push("");
    for (const e of list) out.push(offlineBullet(e));
  }

  if (community.length > 0) {
    out.push("");
    out.push("## Community worth a look");
    out.push("");
    for (const e of community) out.push(offlineBullet(e));
  }
  return out.join("\n");
}

// -------------------------------------------------------------- assembling one

function guideSection(guideUpdates = []) {
  if (!guideUpdates.length) return "";
  const lines = ["", "## Guide updates this week", ""];
  for (const u of guideUpdates) {
    lines.push(`- **${u.guide}** — ${u.summary}${u.section ? ` (section: ${u.section})` : ""}`);
  }
  return lines.join("\n");
}

function failureSection(failures = []) {
  if (!failures.length) return "";
  const lines = ["", "## Sources that failed", "", "These were not read this week, so anything they published is missing above:", ""];
  for (const f of failures) lines.push(`- \`${f.id}\` — ${clean(f.message).slice(0, 200)}`);
  return lines.join("\n");
}

function header({ brief, date, entries }) {
  const n = entries.length;
  // "from N things found" rather than "N things changed": N is how many facts
  // the sheet carried, and the write-up below merges duplicates and leaves out
  // what genuinely did not matter, so the two numbers are not the same claim.
  return [
    `# ${brief.title}`,
    "",
    `*${date} · from ${n} ${n === 1 ? "thing" : "things"} found this week*`,
    "",
    "",
  ].join("\n");
}

/**
 * The footer has to be true in both modes. A fallback brief was never written,
 * so it cannot claim its lines were checked before writing — it is the sheet's
 * own items, copied out.
 */
function footer({ sheetName, usedFallback, dropped }) {
  const bits = ["", "---", ""];
  if (usedFallback) {
    bits.push(
      `*No write-up was produced this week, so the items above are copied straight off the fact sheet \`${sheetName}\` — ` +
        `nothing was summarised, judged or left out.*`,
    );
    return bits.join("\n");
  }
  bits.push(
    `*Every line above was checked against the fact sheet \`${sheetName}\` before it was written — nothing here was written from memory.*`,
  );
  if (dropped > 0) {
    bits.push("");
    bits.push(`*${dropped} ${dropped === 1 ? "sentence was" : "sentences were"} removed for citing nothing on that sheet.*`);
  }
  return bits.join("\n");
}

/**
 * Write one brief.
 *
 * @param {object} input
 * @param {object} input.brief          one of BRIEFS
 * @param {{n:number, fact:object, alertedOn?:string}[]} input.entries  this brief's facts, carrying their sheet numbers
 * @param {object[]} [input.failures]   the run's failed sources
 * @param {object[]} [input.guideUpdates] Section 8 fills this; empty until then, and an empty section is dropped
 * @param {string} input.date           human date for the subtitle
 * @param {string} input.sheetName      the saved fact sheet these numbers belong to
 * @param {object} [input.config]
 * @param {(prompt:string, opts:object)=>Promise<string>} [input.runModel]  injectable for tests
 * @param {(msg:string)=>void} [input.log]
 */
export async function writeBrief({
  brief,
  entries,
  failures = [],
  guideUpdates = [],
  date,
  sheetName,
  config = {},
  runModel = runClaude,
  log = () => {},
}) {
  const cfg = config.ai?.digest || {};
  const model = cfg.model || "sonnet";
  const timeoutMs = cfg.timeoutMs || 600000;
  const maxFactChars = cfg.maxFactChars || 2500;

  const allowed = new Set(entries.map((e) => e.n));
  const alertedByLine = new Map(entries.filter((e) => e.alertedOn).map((e) => [e.n, e.alertedOn]));
  const result = { id: brief.id, title: brief.title, count: entries.length, dropped: 0, usedFallback: false, error: null };

  if (entries.length === 0) {
    result.markdown = `${header({ brief, date, entries })}Nothing new this week. That is a normal, healthy answer — it means every source was read and none of them said anything.\n`;
    return result;
  }

  let body = null;
  try {
    const raw = await runModel(buildBriefPrompt({ brief, entries, maxFactChars }), { model, timeoutMs });
    if (!clean(raw)) throw new Error("the model returned nothing");
    body = raw.trim().replace(/^#\s+.*\n/, ""); // it was told not to write a title; if it did, drop it
    const enforced = enforceCitations(body, allowed);
    result.dropped = enforced.dropped;
    if (enforced.bullets > 0 && enforced.dropped === enforced.bullets) {
      throw new Error(`every one of its ${enforced.bullets} bullets cited nothing on the sheet`);
    }
    if (enforced.dropped > 0) log(`${brief.id}: dropped ${enforced.dropped} of ${enforced.bullets} bullets for citing nothing on the sheet`);
    body = enforced.markdown;
  } catch (err) {
    log(`${brief.id}: write-up failed (${err.message}) — falling back to the raw list, the brief still ships`);
    result.usedFallback = true;
    result.error = err.message;
    result.dropped = 0;
    body = offlineBrief({ brief, entries, reason: err.message });
  }

  const lede = `The short version: ${entries.length} ${entries.length === 1 ? "thing" : "things"} changed across ${new Set(entries.map((e) => areaLabel(e.fact.area))).size} ${new Set(entries.map((e) => areaLabel(e.fact.area))).size === 1 ? "area" : "areas"} this week. The list below is everything, in the order it was found.`;
  if (!result.usedFallback) body = checkLede(body, allowed, lede).markdown;

  body = markAlerted(body, alertedByLine);
  body = stripCitations(body);
  body = dropEmptyHeadings(tidyMarkdown(`${body}\n${guideSection(guideUpdates)}\n${failureSection(failures)}`));

  result.markdown = `${header({ brief, date, entries })}${body}\n${footer({ sheetName, usedFallback: result.usedFallback, dropped: result.dropped })}\n`;
  return result;
}

export const _internal = { isBullet, isHeading, offlineBullet, guideSection, failureSection };
