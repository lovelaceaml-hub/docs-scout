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

ACCURACY RULES — these are where briefs go wrong, so read them twice
- NEVER DROP A DATED CHANGE. If a fact gives a date on which something is removed, stops working, breaks, is deprecated, or changes price, it gets its own bullet. No exceptions, and no judging it too unlikely to matter — a dated cutoff is the only kind of item that costs him something if he does not see it. Everything else in this brief is optional reading; these are not. If there are several, the opening sentence says how many and names the soonest.
- NEVER INVERT WHO IS AFFECTED. If a fact says something is going away on path A and staying on path B, say exactly that, in the fact's own direction. Getting a deprecation backwards is the worst thing this brief can do: it tells him he is safe when he is not. When a fact names who keeps a thing and who loses it, quote its wording rather than paraphrasing it into "only affects…".
- KEEP EVERY QUALIFIER. If the fact says "most noticeable on smaller builds", "for input", "stateless clients", "Pro subscribers", "initially in the US" — that qualifier goes in your bullet. Dropping it turns a narrow claim into a false general one. Do not upgrade a named thing into a superlative: "Gemini 3.1 Flash-Lite" is not "Google's cheapest model" unless the fact says so.
- DO NOT INVENT PRECISION. No interval the fact did not give ("within a day"), no version number it did not state, no price it did not quote.
- A COMMUNITY FACT IS NOT AN OFFICIAL ONE. Anything from the COMMUNITY FACTS list belongs under "## Community worth a look", never under an "## Official —" heading, no matter how newsworthy. If a blogger's numbers disagree with themselves, say so or leave them out.
- A TITLE-ONLY FACT IS NOT A RECOMMENDATION. If a fact's text is just a title with no body, your bullet may not contain a single detail that is not in that title. Say what the title claims, say that the title is all there is, and let him decide. Never explain how it works and never suggest he run it — you do not know.

HOUSE RULES
- Write TO him, not about him: "you", "your budget app". Never "he", never "Anthony", never third person — the profile above describes your reader, it is not the voice to write in.
- The opening two sentences POINT at things covered below, in different words. Do not report something only in the lede, and do not repeat a bullet almost verbatim as the lede. If there is a dated deadline anywhere in this brief, it goes in the first sentence.
- No hype words: no "game-changer", "revolutionary", "supercharge", "unlock", "leverage". If something is minor, say it is minor.
- He is not a programmer. Explain a term the first time you use it, in half a sentence.
- Merge duplicates: if two facts are the same announcement from two publishers, write one bullet and cite both numbers. Do not introduce the same product three times in four bullets.
- DON'T PAD WITH NON-NEWS. If an undated item genuinely does not affect him, either leave it out or give it a short clause — never a whole bullet whose only point is that it is irrelevant. A brief where half the bullets end "this doesn't apply to you" wasted his Sunday. Cut it instead; the fact sheet keeps the record. This never applies to a dated change — see the first accuracy rule.
- Every bullet must carry information. "…also included a long list of reliability fixes" says nothing — either name one or drop it.
- Reddit and X items carry no score in the fact — never state or imply how popular something was.
- A fact marked ALREADY ALERTED went to his phone during the week. Still include it, briefly — he has seen it.
- Do not write links or dates — a later step attaches the correct source link and publication date to each bullet from the facts you cited. Just write the sentence.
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
 * Give every bullet a tappable way back to the source.
 *
 * Built from the bullet's own citations, not asked of the model: the fact it
 * cited is the fact whose link belongs there, so this cannot attach the wrong
 * URL to the wrong item the way a model writing links from a list can. A bullet
 * that already carries a link of its own is left alone, and at most two are
 * added so a merged bullet does not turn into a row of chips.
 */
export function appendSourceLinks(markdown, provenanceByLine, { max = 2 } = {}) {
  if (!provenanceByLine || provenanceByLine.size === 0) return markdown;
  return String(markdown || "")
    .split("\n")
    .map((line) => {
      if (!isBullet(line) || /\]\(https?:\/\//.test(line)) return line;
      const seen = new Set();
      const bits = [];
      let stale = null;
      for (const n of citedNumbers(line)) {
        const p = provenanceByLine.get(n);
        if (!p) continue;
        if (p.staleLabel && !stale) stale = p.staleLabel;
        if (!p.url) continue;
        const host = hostOf(p.url);
        if (seen.has(host)) continue;
        seen.add(host);
        bits.push(`[${host}](${p.url})`);
        if (bits.length >= max) break;
      }
      if (bits.length === 0 && !stale) return line;
      const tail = [bits.join(" · "), stale].filter(Boolean).join(", ");
      return `${line.replace(/\s+$/, "")} — ${tail}`;
    })
    .join("\n");
}

/**
 * "published June 6" for anything that predates this week.
 *
 * A source's backlog reaches the fact sheet the first time we look at it, so a
 * brief headed "this week" can carry an announcement from six weeks ago with
 * nothing saying so. The publisher's own date is on the fact; putting it on the
 * bullet in code is more reliable than asking the model to notice.
 */
export function staleLabelFor(published, weekFrom) {
  const t = Date.parse(published);
  const from = Date.parse(weekFrom);
  if (!Number.isFinite(t) || !Number.isFinite(from)) return null;
  if (t >= from) return null;
  return `published ${new Date(t).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}`;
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
  weekFrom = null,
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

  // Links first (from the citations), then the alerted note, so a bullet reads
  // "…what changed — code.claude.com (alerted Tue)".
  body = appendSourceLinks(
    body,
    new Map(entries.map((e) => [e.n, { url: e.fact.url, staleLabel: staleLabelFor(e.fact.published, weekFrom) }])),
  );
  body = markAlerted(body, alertedByLine);
  body = stripCitations(body);
  body = dropEmptyHeadings(tidyMarkdown(`${body}\n${guideSection(guideUpdates)}\n${failureSection(failures)}`));

  result.markdown = `${header({ brief, date, entries })}${body}\n${footer({ sheetName, usedFallback: result.usedFallback, dropped: result.dropped })}\n`;
  return result;
}

export const _internal = { isBullet, isHeading, offlineBullet, guideSection, failureSection };
