#!/usr/bin/env node
/**
 * Turn a documentation corpus into one of Anthony's living guides.
 *
 *   node scripts/build-guide.mjs --product claude-code
 *   node scripts/build-guide.mjs --product codex --map-only
 *   node scripts/build-guide.mjs --product claude-code --resume --preview
 *
 * MAP THEN REDUCE, because 6.8MB does not fit in one call and because the two
 * halves want different models.
 *
 *   MAP (Antigravity, gemini-3.1-pro-low, one call per ~400KB chunk)
 *     Read a lot, say a little: pull out the practices, gotchas and features a
 *     page actually documents, each one tagged with the page it came from.
 *     This is the shape of work the plan measured Antigravity best at, and it
 *     bills against a different subscription. It is also the least reliable leg
 *     — so every chunk falls back to Claude Sonnet on its own, and every chunk's
 *     answer is cached to disk so a half-finished run resumes instead of
 *     starting over.
 *
 *   REDUCE (Claude Opus, one call)
 *     Merge a few hundred candidates into a guide written for one specific
 *     person, in plain language, with nothing in it that no page said.
 *
 * THE CITATION CONTRACT, same as the Sunday briefs. Every candidate has a
 * number. The reduce pass must end every bullet with the numbers it used. A
 * bullet citing nothing is deleted before Anthony reads it, and the SOURCE LINK
 * IS ATTACHED IN CODE from those numbers — never written by the model. That is
 * the Section 6 lesson: a link a model types can point at the wrong page, a link
 * looked up from the citation cannot.
 *
 * ANY failure still produces a guide. The offline guide is the candidate list
 * grouped by section with its real links, labelled honestly as unwritten.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import os from "node:os";
import { loadCorpus } from "../archive/pull-docs.mjs";
import { runClaude, runCodex, runAntigravity, runStructured } from "../writer/ai.mjs";
import { PROFILE_CARD } from "../writer/lib/criteria.mjs";
import {
  GUIDE_SECTIONS,
  SECTION_IDS,
  sectionById,
  sectionMenu,
  renderGuide,
  buildMap,
} from "../writer/lib/guideStructure.mjs";
import { loadConfig as loadProjectConfig } from "../collector/lib/config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");

function loadConfig(root = ROOT) {
  return loadProjectConfig({ root });
}

/** Today, where Anthony is, as YYYY-MM-DD. */
export function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The page a human should open — the docs URL without its .md twin suffix. */
export function humanUrl(page) {
  const url = page.url || page.mdUrl || "";
  if (page.kind === "academy" || page.keepMd) return url;
  return url.replace(/\.md$/i, "");
}

// ------------------------------------------------------------------ chunking

/**
 * Group pages into chunks a single model call can hold.
 *
 * Pages are never split across chunks unless one page is bigger than a whole
 * chunk, because a practice found in half a page cannot be attributed honestly.
 * An oversized page is truncated and says so, which is better than a chunk
 * boundary landing in the middle of a code block.
 */
export function chunkPages(pages, { chunkBytes = 400000 } = {}) {
  const chunks = [];
  let current = [];
  let size = 0;
  const cap = Math.floor(chunkBytes * 0.9);

  for (const page of pages) {
    let text = page.text || "";
    let truncated = false;
    if (text.length > cap) {
      text = `${text.slice(0, cap)}\n\n[…this page continues; only the first ${cap.toLocaleString()} characters are shown…]`;
      truncated = true;
    }
    if (size > 0 && size + text.length > chunkBytes) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push({ ...page, text, truncated });
    size += text.length;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

export function renderChunk(chunk) {
  return chunk
    .map(
      (p) =>
        `<<<PAGE ${p.n} | ${p.kind} | ${p.title}${p.section ? ` | ${p.section}` : ""}>>>\n${p.text}\n<<<END PAGE ${p.n}>>>`,
    )
    .join("\n\n");
}

// ---------------------------------------------------------------- the map pass

const MAP_SCHEMA = {
  type: "object",
  required: ["tag", "practices"],
  properties: {
    tag: { type: "string" },
    practices: {
      type: "array",
      items: {
        type: "object",
        required: ["page", "topic", "title", "what"],
        properties: {
          page: { type: "number" },
          topic: { type: "string" },
          title: { type: "string" },
          what: { type: "string" },
          why: { type: "string" },
          relevance: { type: "string" },
        },
      },
    },
  },
};

/**
 * A short marker derived from the chunk's own page numbers.
 *
 * THE TRUNCATION TRAP, measured live 2026-07-31: `agy` silently truncates a
 * prompt somewhere between 200KB and 300KB. It does not error — it answers
 * about the part it received. At 300KB it happened to notice ("it looks like
 * your message was truncated"), but a model that does not notice would return
 * confident, well-formed findings drawn from half the pages, and nothing
 * downstream could tell. So the tag goes at the very END of the prompt, after
 * the documentation, and the answer must carry it back. A wrong or missing tag
 * means the model never saw the end of what it was sent, and that chunk falls
 * through to the other leg instead of being believed.
 */
export function chunkTag(chunk) {
  let h = 0x811c9dc5;
  for (const p of chunk) {
    for (const ch of String(p.n)) {
      h ^= ch.charCodeAt(0);
      h = Math.imul(h, 0x01000193);
    }
  }
  return (h >>> 0).toString(36).slice(0, 6);
}

const DEFAULT_RUNNERS = { antigravity: runAntigravity, codex: runCodex, claude: runClaude };

/**
 * MAP_SCHEMA on disk, for codex's `--output-schema`. Written once per process;
 * that flag is the only real, CLI-side JSON enforcement any of the three
 * providers offers (confirmed against the live CLI 2026-07-31).
 */
let schemaFile = null;
function mapSchemaFile() {
  if (schemaFile && fs.existsSync(schemaFile)) return schemaFile;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-guide-"));
  schemaFile = path.join(dir, "map-schema.json");
  // OpenAI's strict JSON-Schema mode wants every object to forbid extra keys
  // and to list every property as required, so optional fields come back as
  // empty strings rather than being absent. sanitisePractices() treats the two
  // the same, which is why this transform is safe to apply to one leg only.
  fs.writeFileSync(schemaFile, JSON.stringify(strictSchema(MAP_SCHEMA)));
  return schemaFile;
}

function strictSchema(node) {
  if (!node || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map(strictSchema);
  const out = { ...node };
  if (out.type === "object") {
    out.additionalProperties = false;
    if (out.properties) {
      out.properties = Object.fromEntries(Object.entries(out.properties).map(([k, v]) => [k, strictSchema(v)]));
      out.required = Object.keys(out.properties);
    }
  }
  if (out.items) out.items = strictSchema(out.items);
  return out;
}

export function buildMapPrompt({ chunk, label, maxPractices, tag }) {
  const pageList = chunk.map((p) => `  ${p.n}. ${p.title}${p.truncated ? " (truncated)" : ""}`).join("\n");
  return `You are reading part of the official ${label} documentation and pulling out the things worth knowing.

WHO THIS IS FOR
${PROFILE_CARD}

He is not a programmer. He builds real, working software by directing AI agents. So the things worth extracting are the ones that change how he WORKS — habits, settings, features, limits, traps — not API signatures, not parameter tables, not enterprise administration.

YOUR JOB
From the pages below, extract up to ${maxPractices} distinct, concrete, genuinely useful items. For each one:
- page: the number of the page it came from. It MUST be one of the numbers listed below. Never guess one.
- topic: exactly one of these ids —
${sectionMenu()}
- title: five to nine words naming the thing.
- what: one or two sentences saying what it is and how you use it, in plain English. Concrete: name the actual flag, file, setting or command the page gives.
- why: one sentence on why it matters, or what goes wrong without it. Leave it empty if the page does not say.
- relevance: "core" if most users need it, "useful" if it solves a real problem for some, "niche" if it is for large teams, enterprises or a narrow platform.

RULES
- Only state what these pages actually say. No general knowledge about the tool, no filling gaps, no guessing at defaults.
- Prefer the specific to the general. "Hooks run shell commands at fixed points and the PreToolUse hook can block a tool call by exiting 2" is worth having; "hooks let you customise behaviour" is not.
- Skip: reference tables of every parameter, changelog entries, marketing lines, and anything needing an admin console, a workspace owner, a team plan or a managed policy file — he is one person on a personal subscription.
- KEEP THE QUALIFIER. If the page says a feature is desktop-app only, cloud only, macOS only, off by default, deprecated, or retiring on a date, that clause belongs in "what". A feature described without its limit is worse than not extracting it.
- Copy commands, flags and config keys EXACTLY as the page writes them, spaces included.
- NEVER MERGE TWO NUMBERS INTO ONE CLAIM. If a page gives one multiplier for feature A and a different one for feature B, that is two items or one number — never "A and B cost 3-5x" when only B does. Same for defaults, limits and prices. A figure attached to the wrong feature is worse than no figure.
- IF A PAGE SAYS TWO THINGS ARE BOTH REQUIRED, say "and", not "or". Extracting "set X or Y" from a page that says "X plus Y" hands the reader a setting that does nothing.
- If a page is boilerplate or a bare index, take nothing from it. Fewer, better items — an empty list is a valid answer for a chunk of index pages.
- Do not repeat the same item twice under different titles.

PAGES IN THIS CHUNK
${pageList}

${renderChunk(chunk)}

<<<END OF PAGES — CHUNK TAG: ${tag}>>>
Set the "tag" field of your JSON to exactly ${tag}. It proves you received this message in full.`;
}

/** Keep only practices that are shaped right and point at a page in this chunk. */
export function sanitisePractices(value, chunk, tag = null) {
  const valid = new Map(chunk.map((p) => [p.n, p]));
  const out = [];
  const dropped = [];
  if (tag && String(value?.tag || "").trim().toLowerCase() !== String(tag).toLowerCase()) {
    return { practices: [], dropped: [], truncated: true, sawTag: String(value?.tag ?? "") };
  }
  for (const raw of Array.isArray(value?.practices) ? value.practices : []) {
    const page = Number(raw?.page);
    const topic = String(raw?.topic || "").trim();
    const title = String(raw?.title || "").trim();
    const what = String(raw?.what || "").trim();
    if (!valid.has(page)) {
      dropped.push(`page ${raw?.page} is not in this chunk`);
      continue;
    }
    if (!SECTION_IDS.includes(topic)) {
      dropped.push(`unknown topic "${topic}"`);
      continue;
    }
    if (!title || !what) {
      dropped.push("missing title or what");
      continue;
    }
    out.push({
      page,
      topic,
      title,
      what,
      why: String(raw?.why || "").trim(),
      relevance: ["core", "useful", "niche"].includes(raw?.relevance) ? raw.relevance : "useful",
    });
  }
  return { practices: out, dropped, truncated: false };
}

/**
 * One chunk, mapped, through the plan's provider chain: Antigravity, then Codex
 * Terra, then Claude Sonnet. Each leg is tried on its own for THIS chunk, so a
 * provider having a bad afternoon costs one retry rather than the whole run.
 */
export async function mapChunk({ chunk, label, cfg, log = () => {}, runners = {} }) {
  const tag = chunkTag(chunk);
  const prompt = buildMapPrompt({ chunk, label, maxPractices: cfg.map?.maxPracticesPerChunk ?? 14, tag });
  const legs = [cfg.map, ...(cfg.mapFallbacks || [])].filter(Boolean);

  for (const spec of legs) {
    const name = spec.provider;
    const run = runners[name] || DEFAULT_RUNNERS[name];
    if (!run) {
      log(`    unknown map provider "${name}" in config.guides — skipped`);
      continue;
    }
    // Codex is the one provider that can enforce the schema itself, so it gets
    // the real thing rather than a prompt asking nicely.
    const opts = { model: spec.model, timeoutMs: spec.timeoutMs ?? 900000 };
    if (name === "codex") opts.outputSchemaFile = mapSchemaFile();

    const res = await runStructured({
      run: (p) => run(p, opts),
      prompt,
      schema: MAP_SCHEMA,
      log: (m) => log(`    ${name}: ${m}`),
    });
    if (!res.ok) {
      log(`    ${name} could not produce a usable answer for this chunk`);
      continue;
    }
    const { practices, dropped, truncated, sawTag } = sanitisePractices(res.value, chunk, tag);
    if (truncated) {
      log(`    ${name}: answered with tag "${sawTag}" instead of "${tag}" — it did not receive the whole chunk, so its findings are discarded`);
      continue;
    }
    if (dropped.length) log(`    ${name}: dropped ${dropped.length} malformed item(s) — ${[...new Set(dropped)].slice(0, 3).join("; ")}`);
    if (practices.length === 0) {
      log(`    ${name}: no usable practices from this chunk`);
      continue;
    }
    return { practices, by: name };
  }
  return { practices: [], by: null };
}

// ------------------------------------------------- which surface it runs on

/**
 * Which thing a page is actually about: the terminal CLI, the desktop app, the
 * IDE extension, the cloud, or an admin console.
 *
 * THE PROBLEM THIS SOLVES, found by the independent reviewer on the first real
 * build: roughly half the Codex guide described the ChatGPT desktop app, and
 * Anthony drives Codex from a terminal. The docs say so plainly — "Worktrees
 * are available only in Codex in the ChatGPT desktop app", "Codex CLI doesn't
 * provide the Scheduled management interface" — but a model summarising a page
 * drops that clause, and he was left trying features to find out whether they
 * exist for him.
 *
 * Worked out from the page's own URL and its own sentences rather than asked of
 * a model, so it cannot be forgotten on the pages where it matters most.
 * `null` means "no claim" — silence is honest here, a guessed badge is not.
 */
const SURFACE_PATTERNS = [
  [/available only in .{0,30}the ChatGPT desktop app/i, "desktop app"],
  [/\b(are|is) available in the ChatGPT desktop app/i, "desktop app"],
  [/Codex CLI (doesn'?t|does not) provide/i, "desktop app"],
  [/only available in the (Codex )?IDE extension/i, "IDE extension"],
  [/created in the ChatGPT admin console|workspace owner must|admin console/i, "admin only"],
];

export function detectSurface(page) {
  let segs = [];
  try {
    segs = new URL(page.url || page.mdUrl || "").pathname.split("/").filter(Boolean);
  } catch {
    /* an academy page or a malformed url — fall through to the text scan */
  }
  if (segs.includes("enterprise") || segs.some((s) => s.startsWith("administration"))) return "admin only";
  if (segs.includes("agent-sdk") || segs.includes("sdk")) return "SDK";
  if (segs.includes("cloud")) return "cloud";
  if (segs.includes("app")) return "desktop app";
  if (segs.includes("ide")) return "IDE extension";
  if (segs.includes("cli")) return "CLI";

  const head = String(page.text || "").slice(0, 6000);
  for (const [re, surface] of SURFACE_PATTERNS) {
    if (re.test(head)) return surface;
  }
  return null;
}

/**
 * Surfaces Anthony does not work on, whose pages are left out of a guide.
 *
 * "admin only" — he has no workspace and no admin console, so those pages
 * describe buttons he cannot press.
 *
 * "SDK" — he does not write code by hand and does not build applications on the
 * Agent SDK. This one was found by the independent reviewer and it was not a
 * matter of taste: the Claude Code corpus carries both `docs/en/agent-sdk/*`
 * and `docs/en/*` for the same subjects, the map pass drew from whichever it
 * met first, and **four of the guide's five worst factual errors traced to an
 * SDK page being read where a CLI page existed** — including one that would
 * have left him in the most permissive edit mode believing he was in plan mode.
 * The CLI page always exists for anything he can act on, so dropping the SDK
 * set costs nothing and removes the whole class of error.
 */
export const SURFACES_HE_DOES_NOT_USE = ["admin only", "SDK"];

// ------------------------------------------------------- courses, in code

/**
 * Turn each archived academy course into a candidate directly.
 *
 * The map pass returned ZERO course items on the first real build, and it was
 * right to: a course landing page is not documentation, and a prompt asking for
 * "practices, gotchas and features a page documents" correctly finds none on a
 * page whose content is a title, a blurb and a syllabus. But "Courses worth
 * doing" is a section Anthony asked for by name, so it cannot depend on a model
 * noticing that one kind of page plays by different rules.
 *
 * So the courses are built here, from the corpus manifest, and only the choosing
 * and describing is left to the reduce pass — which still has to cite them, and
 * still gets its link attached from that citation.
 */
/**
 * A page title without the site's own furniture. Academies append their brand
 * and the format to every `<title>`, which reads badly as a link label:
 * "Codex bootcamp 101 - Video | OpenAI Academy" truncates to
 * "Codex bootcamp 101: Agentic coding - Video | …" and the useful part is lost.
 */
export function cleanPageTitle(title) {
  return String(title || "")
    .replace(/\s*[-–|]\s*(Video|Event|Course|Replay)\b/i, "")
    .replace(/\s*\|\s*(OpenAI Academy|Anthropic Academy|Anthropic)\s*$/i, "")
    .trim();
}

export function courseCandidates(pages, { max = 14 } = {}) {
  const out = [];
  for (const p of pages.filter((x) => x.kind === "academy")) {
    if (out.length >= max) break;
    const text = String(p.text || "");
    const blurb = (text.match(/^Source: \S+\s*\n\s*\n([\s\S]*?)\n\s*\n## Page text/m)?.[1] || "").replace(/\s+/g, " ").trim();
    // Skilljar renders the syllabus server-side; OpenAI Academy mostly does not.
    // Taking from "About this course" onward gets the real substance where it
    // exists and simply finds nothing where it does not.
    const body = text.split(/## Page text/)[1] || "";
    const from = body.search(/About this course|What you'?ll learn|Curriculum/i);
    const detail = from === -1 ? "" : body.slice(from).replace(/\s+/g, " ").trim().slice(0, 700);
    const what = [blurb, detail].filter(Boolean).join(" ").trim();
    if (!what) continue;
    out.push({
      page: p.n,
      topic: "courses",
      title: cleanPageTitle(p.title),
      what,
      why: "",
      relevance: "useful",
    });
  }
  return out;
}

// ------------------------------------------------- dated changes, in code

/**
 * Every sentence in the corpus that says something goes away on a specific date.
 *
 * Section 6 settled this for the Sunday briefs: "dated changes are the one thing
 * that can never be cut". The first guide build proved the same is true here —
 * the Codex docs carry "on August 31, 2026. Replace `gpt-5.4` with
 * `gpt-5.6-terra`", one month after the build, and it reached neither the map
 * pass nor the guide. Everything else in a guide is optional reading; a dated
 * cutoff is the only kind of item that costs him something if he never sees it.
 *
 * So these are lifted out of the corpus by pattern and handed to the reduce pass
 * as candidates it must consider, rather than hoped for. A date and a
 * going-away word in the SAME sentence is a strict enough filter that the docs'
 * many undated "deprecated" mentions do not match.
 */
const GOING_AWAY = /\b(deprecat|retir|remov|sunset|discontinu|end of (life|support)|no longer (be )?(available|supported)|will stop|shuts? down)/i;
const A_DATE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d\d\b|\b20\d\d-\d{2}-\d{2}\b/;

/**
 * Only a date still ahead of us counts.
 *
 * The Claude Code corpus scatters `<Update label="2.1.178" description="June 15,
 * 2026">` release blocks through ordinary pages, and "the context-1m beta is
 * retired as of April 30, 2026" is history, not a warning. A cutoff he has
 * already lived through is not the thing this exists to protect.
 */
export function isUpcoming(sentence, today = new Date()) {
  const m = A_DATE.exec(sentence);
  if (!m) return false;
  const when = Date.parse(m[0].replace(",", ""));
  if (!Number.isFinite(when)) return false;
  return when >= today.getTime() - 7 * 24 * 60 * 60 * 1000;
}

export function datedChangeCandidates(pages, { max = 8, maxChars = 600, today = new Date() } = {}) {
  const out = [];
  const seen = new Set();
  for (const p of pages) {
    if (out.length >= max) break;
    // Paragraph first, THEN sentence. Splitting on newlines would cut
    // "…retire from Codex for users signed \n in with ChatGPT" in half and file
    // a fragment as if it were the whole warning.
    const sentences = String(p.text || "")
      .split(/\n\s*\n/)
      .flatMap((para) => para.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/));
    for (const raw of sentences) {
      // Strip the MDX components these docs are written in, so a release block
      // does not arrive wearing its own markup.
      const sentence = raw.replace(/<\/?[A-Za-z][^>]*>/g, " ").replace(/\s+/g, " ").replace(/^[\s*]+/, "").trim();
      if (sentence.length < 30 || sentence.length > maxChars) continue;
      if (!GOING_AWAY.test(sentence) || !isUpcoming(sentence, today)) continue;
      const key = sentence.toLowerCase().replace(/[^a-z0-9]+/g, "");
      if (seen.has(key)) continue;
      seen.add(key);
      const topic = /\bmodels?\b|price|pricing|credit|\bplans?\b|limit|gpt-|claude-|sonnet|opus|haiku/i.test(sentence)
        ? "cost"
        : "setup-and-config";
      out.push({
        page: p.n,
        topic,
        title: `Dated change — ${A_DATE.exec(sentence)[0]}`,
        what: sentence,
        why: "This has a date on it, so it will happen whether or not it is noticed.",
        relevance: "core",
      });
      if (out.length >= max) break;
    }
  }
  return out;
}

// ------------------------------------------------------------------ merging

const normTitle = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Merge every chunk's practices into one numbered candidate list.
 *
 * Deduplicated on (page, normalised title) and then on normalised title alone,
 * because two chunks that both contain an overview page produce the same item
 * twice. Ordering is by the section skeleton, then by relevance, so the cap
 * drops niche items rather than the first thing found.
 */
export function mergeCandidates(all, pagesByNumber, { max = 150, maxChars = 700 } = {}) {
  const byTitle = new Map();
  let orphaned = 0;
  for (const p of all) {
    const key = normTitle(p.title);
    if (!key) continue;
    // A finding about a page this guide does not draw from is dropped, not
    // quietly stripped of its link. This is what carries the surface exclusions
    // through a cached map pass: the pages were read before the exclusion
    // existed, and their findings must not survive it. A candidate with no
    // source also cannot satisfy the citation contract, so it could only ever
    // have become an unlinked bullet.
    if (!pagesByNumber.has(p.page)) {
      orphaned += 1;
      continue;
    }
    const prev = byTitle.get(key);
    if (!prev) {
      byTitle.set(key, p);
      continue;
    }
    // Keep the fuller description when the same thing was found twice.
    if ((p.what.length + p.why.length) > (prev.what.length + prev.why.length)) byTitle.set(key, p);
  }

  const rank = { core: 0, useful: 1, niche: 2 };

  // ROUND-ROBIN ACROSS SECTIONS, not a straight sort-then-slice.
  // Sorting by section and cutting at the cap would delete whole sections off
  // the end — "Courses worth doing" and "Worth adopting", the two Anthony asked
  // for by name, are last in the skeleton and would be the first to vanish the
  // day the docs got bigger. Taking the best remaining item from each section in
  // turn means the cap trims the fattest sections instead.
  const bySection = new Map();
  for (const p of byTitle.values()) {
    if (!bySection.has(p.topic)) bySection.set(p.topic, []);
    bySection.get(p.topic).push(p);
  }
  for (const list of bySection.values()) list.sort((a, b) => (rank[a.relevance] ?? 1) - (rank[b.relevance] ?? 1));

  const order = SECTION_IDS.filter((id) => bySection.has(id));
  const kept = [];
  let round = 0;
  while (kept.length < max) {
    let took = 0;
    for (const id of order) {
      const list = bySection.get(id);
      if (round >= list.length) continue;
      if (kept.length >= max) break;
      kept.push(list[round]);
      took += 1;
    }
    if (took === 0) break;
    round += 1;
  }
  // Back into skeleton order once the cap has done its work.
  kept.sort((a, b) => {
    const s = SECTION_IDS.indexOf(a.topic) - SECTION_IDS.indexOf(b.topic);
    if (s !== 0) return s;
    return (rank[a.relevance] ?? 1) - (rank[b.relevance] ?? 1);
  });
  const total = byTitle.size;
  return {
    candidates: kept.map((p, i) => {
      const page = pagesByNumber.get(p.page);
      const text = [p.what, p.why].filter(Boolean).join(" ").slice(0, maxChars);
      return {
        c: i + 1,
        topic: p.topic,
        title: p.title,
        text,
        relevance: p.relevance,
        pageTitle: cleanPageTitle(page?.title || ""),
        pageKind: page?.kind || "docs",
        surface: page?.surface || null,
        url: page ? humanUrl(page) : null,
      };
    }),
    droppedForCap: Math.max(total - kept.length, 0),
    orphaned,
  };
}

// ---------------------------------------------------------------- the reduce

export function buildReducePrompt({ label, candidates, sourceNote }) {
  const wanted = GUIDE_SECTIONS.filter((s) => s.id !== "recently-noted" && s.id !== "what-changed");
  const byTopic = new Map();
  for (const c of candidates) {
    if (!byTopic.has(c.topic)) byTopic.set(c.topic, []);
    byTopic.get(c.topic).push(c);
  }
  const blocks = [...byTopic.entries()]
    .sort((a, b) => SECTION_IDS.indexOf(a[0]) - SECTION_IDS.indexOf(b[0]))
    .map(
      ([topic, list]) =>
        `--- suggested for: ${topic} ---\n` +
        list
          .map(
            (c) =>
              `[c${c.c}] ${c.title}${c.relevance === "niche" ? " (niche)" : ""}\n  ${c.text}\n  from: ${c.pageKind === "academy" ? "academy course" : "docs page"} "${c.pageTitle}"`,
          )
          .join("\n"),
    )
    .join("\n\n");

  return `You are writing Anthony's personal working guide to ${label}. It is a living document he will keep and reread — not an article, not documentation, not a tutorial.

WHO HE IS
${PROFILE_CARD}

He is not a programmer. He builds real software by directing AI agents, alone. Explain any term the first time you use it, in half a sentence. Write TO him: "you", "your budget app". Never "he", never "Anthony", never third person.

WHAT YOU HAVE
${sourceNote} Every finding below carries a number like [c12]. Those numbers are the only things you know. You may not add a fact from your own knowledge of ${label}, however sure you are — this guide's whole value is that every line in it traces to the official documentation.

THE UNBREAKABLE RULE
Every bullet must end with the numbers it came from: [c12], or [c12][c40] when you merge two. A bullet with no number is deleted before he reads it, so an uncited sentence is wasted work. Do not write URLs or links — the correct source link is attached to each bullet afterwards, from the numbers you cite. Do not write dates.

FORMAT
Write these sections, in this order, using EXACTLY these headings, and nothing else — no title, no introduction, no closing:

${wanted.map((s) => `## ${s.title}\n(${s.belongs})`).join("\n\n")}

HOW TO WRITE EACH ONE
- "${wanted[0].title}" is 2–4 sentences of prose, not bullets, and still cites. Everything else is bullets.
- Each bullet: lead with the concrete thing — the flag, file, setting, command or habit — in bold if it has a name. Then what it does and when you'd reach for it. 1–3 sentences. End with the citation.
- MERGE aggressively. Ten findings about permission modes are ONE good bullet or three, never ten. Cite every number you merged.
- ORDER BY WHAT HE'D USE FIRST, not by what the docs list first.
- "Worth adopting (you're not using this yet)" is the section he asked for by name. Put things here that are real, documented below, and that nothing in his current way of working uses — judged against the profile above. Say in one clause what it would get him. If a capability belongs both here and in an earlier section, put it HERE and leave it out of the other.
- "Courses worth doing" only lists courses that actually appear in the findings below, with what each covers. If none do, write nothing under that heading at all.
- Leave a heading EMPTY (write nothing under it) rather than padding it. An empty section is removed automatically; a padded one wastes his time.

ACCURACY RULES — these are where a guide goes wrong, so read them twice
- KEEP EVERY QUALIFIER. If a finding says "only in the desktop app", "cloud only", "on macOS", "Pro subscribers", "off by default", "deprecated" — that clause goes in your bullet. Dropping it turns a narrow true statement into a general false one, and he finds out by trying it.
- NEVER INVERT A DEFAULT OR A DIRECTION. If a finding says something is off by default, or that A keeps a thing while B loses it, say exactly that, in the finding's own direction. Getting this backwards tells him he is safe when he is not.
- NEVER WRITE "THE ONLY WAY" unless a finding says it in those words. Same for "always", "never", "all".
- A DATED CHANGE IS NEVER CUT. If a finding gives a date on which something is removed, retired, deprecated or changes price, it gets its own bullet with that date, even if it seems unlikely to matter. Everything else here is optional reading; that is not.
- DO NOT INVENT PRECISION. No number, multiplier, version or default a finding did not give. If two findings give different numbers for different things, do not merge them into one figure.
- WHEN A FINDING LISTS WHAT SOMETHING AUTO-APPROVES, DELETES OR OVERWRITES, KEEP THE WHOLE LIST — and if you must shorten it, keep the DESTRUCTIVE entries and drop the harmless ones. Reporting "auto-approves mkdir and mv" from a list that also contained rm and rmdir tells him a mode is safe when it is not. Same for anything that removes files, force-pushes, or bypasses a prompt.
- IF A KEY COMBINATION CYCLES OR TOGGLES, SAY SO AND SAY WHERE IT LANDS FIRST. "Press X to enter <safe mode>" is wrong when X cycles through a permissive mode on the way, and would leave him acting in the wrong one.
- NEVER SAY "SILENTLY" unless a finding says the tool gives no indication. Guessing that a failure is silent sends him looking for an invisible cause.
- COPY COMMANDS EXACTLY as the finding writes them, including every space. A reader will paste them.
- LEAVE OUT ANYTHING NEEDING AN ADMIN CONSOLE, a workspace owner, a team plan or a managed policy file. He is one person with a personal subscription; those bullets are slots taken from things he could act on.

HOUSE RULES
- No hype words: no "powerful", "seamless", "unlock", "leverage", "game-changer", "supercharge". If something is minor, say so.
- No "you can" chains. Say what it does.
- Never claim he does or does not do something the profile does not state.
- If two findings disagree, say what each says rather than picking one.
- Do not describe the documentation ("the docs explain…"). Describe the tool.
- If a bullet's only point is that something is minor or does not apply, cut it. The docs keep the record.
- Explain a term the first time you use it, in half a sentence — every time, including in the last section.

THE FINDINGS

${blocks}`;
}

// ------------------------------------------------- checking what came back

const isBullet = (line) => /^\s*([-*+]|\d+\.)\s+/.test(line);

export function citedCandidates(text) {
  const out = new Set();
  for (const m of String(text || "").matchAll(/\[c\s*(\d+)\s*\]/gi)) out.add(Number(m[1]));
  return out;
}

export function stripCitations(text) {
  return String(text || "")
    .replace(/\[c\s*\d+\s*\]/gi, "")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+$/gm, "");
}

/**
 * Split the reduce pass's answer at its `##` headings and match each to a
 * skeleton section by title. A heading we did not ask for is dropped and
 * reported — better a missing section than text filed under an invented one.
 */
export function splitByHeading(markdown) {
  const wanted = new Map(GUIDE_SECTIONS.map((s) => [normTitle(s.title), s.id]));
  const found = new Map();
  const unknown = [];
  let current = null;
  let buf = [];

  const flush = () => {
    if (!current) return;
    const body = buf.join("\n").trim();
    if (body) found.set(current, body);
    buf = [];
  };

  for (const line of String(markdown || "").split("\n")) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) {
      flush();
      const id = wanted.get(normTitle(h[1]));
      if (!id) {
        unknown.push(h[1].trim());
        current = null;
        continue;
      }
      current = id;
      continue;
    }
    if (current) buf.push(line);
  }
  flush();
  return { found, unknown };
}

/** Drop every bullet that cites nothing real. Prose paragraphs are checked as a block. */
export function enforceCitations(body, allowed) {
  const kept = [];
  let dropped = 0;
  let bullets = 0;
  for (const line of String(body || "").split("\n")) {
    if (!isBullet(line)) {
      kept.push(line);
      continue;
    }
    bullets += 1;
    const cited = [...citedCandidates(line)].filter((n) => allowed.has(n));
    if (cited.length === 0) {
      dropped += 1;
      continue;
    }
    kept.push(line);
  }
  return { body: kept.join("\n").trim(), dropped, bullets };
}

/**
 * Put "(desktop app)" or "(cloud)" in front of a bullet whose every source says
 * so. Attached from the citations in code, for the same reason the links are: a
 * model asked to remember which surface a feature belongs to forgets on exactly
 * the pages where forgetting costs the most.
 *
 * Only when EVERY cited source agrees, and never when one of them says CLI —
 * a bullet merging a CLI flag with a desktop shortcut is about both, and a badge
 * claiming otherwise would be worse than no badge.
 */
export function prefixSurface(body, byNumber, { cliSurface = "CLI" } = {}) {
  return String(body || "")
    .split("\n")
    .map((line) => {
      if (!isBullet(line) || /^\s*[-*+]\s+\*\(/.test(line)) return line;
      const surfaces = [...citedCandidates(line)]
        .map((n) => byNumber.get(n)?.surface)
        .filter(Boolean);
      const cited = [...citedCandidates(line)].filter((n) => byNumber.has(n)).length;
      if (surfaces.length === 0 || surfaces.length !== cited) return line;
      const unique = [...new Set(surfaces)];
      if (unique.length !== 1 || unique[0] === cliSurface) return line;
      return line.replace(/^(\s*[-*+]\s+)/, `$1*(${unique[0]})* `);
    })
    .join("\n");
}

/**
 * Attach the source link for each bullet, looked up from the numbers the bullet
 * itself cites. Never asked of the model — see the header.
 */
export function appendSourceLinks(body, byNumber, { max = 2 } = {}) {
  return String(body || "")
    .split("\n")
    .map((line) => {
      if (!isBullet(line) || /\]\(https?:\/\//.test(line)) return line;
      const seen = new Set();
      const bits = [];
      for (const n of citedCandidates(line)) {
        const c = byNumber.get(n);
        if (!c?.url || seen.has(c.url)) continue;
        seen.add(c.url);
        bits.push(`[${linkLabel(c)}](${c.url})`);
        if (bits.length >= max) break;
      }
      if (!bits.length) return line;
      return `${line.replace(/\s+$/, "")} — ${bits.join(" · ")}`;
    })
    .join("\n");
}

function linkLabel(c) {
  const t = String(c.pageTitle || "").trim();
  if (!t) {
    try {
      return new URL(c.url).hostname.replace(/^www\./, "");
    } catch {
      return "source";
    }
  }
  return t.length > 46 ? `${t.slice(0, 45)}…` : t;
}

/**
 * Every backticked command, flag or config key in the guide, checked against
 * the corpus it was written from.
 *
 * The first real build shipped `--output-schema./schema.json` — the docs say
 * `--output-schema ./schema.json` and a space went missing somewhere between
 * the page and the sentence. A reader copies that and it does not run. No
 * amount of "be careful with commands" in a prompt catches a dropped space;
 * comparing against the source text does.
 *
 * Reported, not deleted: a guide is allowed to write `~/.codex/config.toml`
 * when the docs only ever show `config.toml`, and cutting a whole bullet over a
 * path prefix would be worse than the problem. The list lands next to the build
 * so it can be read.
 */
const SNIPPET = /`([^`\n]{4,120})`/g;
// `!=` and `==` earn their place here: a guide shipped
// `[ "$CLAUDE_CODE_REMOTE"!= "true" ]`, where the missing space makes the test
// fail with "unary operator expected" and the guard never fires — so the very
// command it was written to fence off runs anyway.
const LOOKS_LIKE_CODE = /^[-$]|--|\s=\s|[!=]=|\/|\.(toml|json|md|mjs|sh)\b|^\w+\.\w+/;

export function unverifiedSnippets(markdown, corpusText) {
  const out = [];
  const seen = new Set();
  for (const m of String(markdown || "").matchAll(SNIPPET)) {
    const snippet = m[1].trim();
    if (seen.has(snippet) || !LOOKS_LIKE_CODE.test(snippet)) continue;
    seen.add(snippet);
    // Whitespace-insensitive: the docs may wrap a long command across lines.
    const needle = snippet.replace(/\s+/g, " ");
    if (corpusText.includes(needle)) continue;
    out.push(snippet);
  }
  return out;
}

/**
 * Repair a command whose spacing got mangled, but ONLY when the repair makes it
 * match the documentation exactly.
 *
 * `--output-schema./schema.json` came back a second time after the prompt was
 * told to copy commands exactly, which is the signal that it belongs in code.
 * The rule is narrow and self-checking: try a small set of spacing repairs, and
 * accept one only if the result appears verbatim in the corpus. A repair that
 * cannot be verified is not applied, so this can never invent a command — the
 * worst case is that the snippet stays as written and stays on the report.
 */
const REPAIRS = [
  [/(--[a-z][\w-]*)(?=[./~"'])/g, "$1 "],
  [/(--[a-z][\w-]*)(?=[A-Za-z]+\/)/g, "$1 "],
  [/([\w.\]]+)=(["'\w[])/g, "$1 = $2"],
  // A comparison glued to either side. In shell this is not a style problem:
  // `[ "$X"!= "y" ]` passes `test` two arguments where it expects an operator,
  // so it reports an error, returns false, and the guarded branch runs anyway.
  [/(["'\w\])])\s*(!=|==)\s*(["'\w])/g, "$1 $2 $3"],
];

/**
 * A flag glued to a value the docs never spell out.
 *
 * `claude --plugin-dir./path/to/plugin` survived the whole-snippet check
 * because the docs mention `--plugin-dir` but never with an example path, so
 * there was no verbatim string to match against. The flag is still real and a
 * flag is still always separated from its value — that is CLI syntax, not a
 * guess — so the check moves down a level: verify the FLAG exists in the docs
 * as its own token, then put the space back.
 */
const GLUED_FLAG = /(--[a-z][\w-]*)(?=[./~])/;

function flagIsReal(flag, corpusText) {
  return new RegExp(`${flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\`,.)=]`).test(corpusText);
}

export function repairSnippets(markdown, corpusText) {
  const fixes = [];
  let out = String(markdown || "");
  for (const snippet of unverifiedSnippets(out, corpusText)) {
    let candidate = null;
    for (const [re, to] of REPAIRS) {
      const tried = snippet.replace(re, to).replace(/\s{2,}/g, " ").trim();
      if (tried !== snippet && corpusText.includes(tried)) {
        candidate = tried;
        break;
      }
    }
    // Second chance: the whole command is not in the docs, but the flag is.
    if (!candidate) {
      const glued = GLUED_FLAG.exec(snippet);
      if (glued && flagIsReal(glued[1], corpusText)) {
        candidate = snippet.replace(GLUED_FLAG, "$1 ").replace(/\s{2,}/g, " ").trim();
      }
    }
    if (!candidate || candidate === snippet) continue;
    out = out.split(`\`${snippet}\``).join(`\`${candidate}\``);
    fixes.push({ from: snippet, to: candidate });
  }
  return { markdown: out, fixes };
}

/** A paragraph section (the opener) that cites nothing is replaced, not deleted. */
export function checkProse(body, allowed, replacement) {
  const cited = [...citedCandidates(body)].filter((n) => allowed.has(n));
  return cited.length ? { body, replaced: false } : { body: replacement, replaced: true };
}

// ------------------------------------------------------------ the offline copy

export function offlineSections(candidates) {
  const byTopic = new Map();
  for (const c of candidates) {
    if (!byTopic.has(c.topic)) byTopic.set(c.topic, []);
    byTopic.get(c.topic).push(c);
  }
  const out = [];
  for (const spec of GUIDE_SECTIONS) {
    const list = byTopic.get(spec.id);
    if (!list?.length) continue;
    const lines = [`## ${spec.title}`, ""];
    for (const c of list) {
      lines.push(`- **${c.title}** — ${c.text}${c.url ? ` — [${linkLabel(c)}](${c.url})` : ""}`);
    }
    out.push({ id: spec.id, body: lines.join("\n") });
  }
  return out;
}

/**
 * Read every chunk, reusing whatever an earlier run already answered.
 *
 * THE CACHE IS KEYED BY WHICH PAGES WERE READ, NOT BY POSITION. It used to be
 * `map-01.json`, `map-02.json`… by chunk index, which is only correct while the
 * page set never changes. Excluding 33 Agent-SDK pages took Claude Code from 42
 * chunks to 37 — and an index-keyed resume would have loaded the first 37 files
 * and silently thrown away the findings in the last five, which were about real
 * pages. Nothing downstream could have noticed: the guide would simply have been
 * missing whatever those pages documented.
 *
 * So every cached answer records the page numbers it covers, a chunk is skipped
 * only when all of its pages are already covered, and new answers are named by
 * content. Findings about a page no longer included are dropped in
 * mergeCandidates, which is also what carries a new exclusion through an old
 * cache without re-reading anything.
 */
export async function resumeMap({ buildDir, chunks, label, cfg, log = () => {}, runners = {}, resume = true }) {
  const practicesFor = [];
  const mappedBy = {};
  const cached = [];

  if (resume && fs.existsSync(buildDir)) {
    for (const f of fs.readdirSync(buildDir).filter((n) => /^map-.*\.json$/.test(n))) {
      try {
        const c = JSON.parse(fs.readFileSync(path.join(buildDir, f), "utf8"));
        if (Array.isArray(c.pages) && Array.isArray(c.practices)) cached.push(c);
      } catch {
        /* a half-written cache file is not worth failing a whole build over */
      }
    }
  }

  const covered = new Set(cached.flatMap((c) => c.pages));
  for (const c of cached) {
    practicesFor.push(...c.practices);
    mappedBy[c.by || "cache"] = (mappedBy[c.by || "cache"] || 0) + 1;
  }
  if (cached.length) log(`  reusing ${cached.length} cached chunk answer(s) covering ${covered.size} page(s)`);

  for (let i = 0; i < chunks.length; i += 1) {
    if (chunks[i].every((p) => covered.has(p.n))) continue;
    const started = Date.now();
    const res = await mapChunk({ chunk: chunks[i], label, cfg, log, runners });
    const pageNumbers = chunks[i].map((p) => p.n);
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(
      path.join(buildDir, `map-${chunkTag(chunks[i])}.json`),
      `${JSON.stringify({ ...res, pages: pageNumbers }, null, 2)}\n`,
    );
    for (const n of pageNumbers) covered.add(n);
    practicesFor.push(...res.practices);
    if (res.by) mappedBy[res.by] = (mappedBy[res.by] || 0) + 1;
    log(
      `  chunk ${i + 1}/${chunks.length}: ${res.practices.length} practice(s)` +
        `${res.by ? ` via ${res.by}` : " — BOTH LEGS FAILED"} (${Math.round((Date.now() - started) / 1000)}s)`,
    );
  }
  return { practicesFor, mappedBy };
}

// -------------------------------------------------------------------- the build

export async function buildGuide({
  product,
  config,
  dataDir = DATA,
  root = ROOT,
  resume = true,
  mapOnly = false,
  preview = false,
  limitChunks = 0,
  log = () => {},
  runners = {},
}) {
  const corpusCfg = (config.archive?.corpora || []).find((c) => c.id === product);
  if (!corpusCfg) throw new Error(`no corpus named "${product}" in config.archive.corpora`);
  const cfg = config.guides || {};
  const corpus = loadCorpus(product, dataDir);

  const skip = corpusCfg.guideSkipPattern ? new RegExp(corpusCfg.guideSkipPattern) : null;
  const kept = corpus.pages.filter((p) => p.text && !(skip && skip.test(p.slug)));
  const skipped = corpus.pages.length - kept.length;

  // Work out each page's surface once, then drop the ones he cannot reach at
  // all. Codex publishes 15 pages under /enterprise/ — access tokens created in
  // an admin console, policy files a workspace owner distributes — and the first
  // build spent bullets in his most actionable section on two of them.
  for (const p of kept) p.surface = detectSurface(p);
  const pages = kept.filter((p) => !SURFACES_HE_DOES_NOT_USE.includes(p.surface));
  const leftOut = kept.length - pages.length;
  const pagesByNumber = new Map(pages.map((p) => [p.n, p]));

  const chunks = chunkPages(pages, { chunkBytes: cfg.chunkBytes ?? 400000 });
  const used = limitChunks > 0 ? chunks.slice(0, limitChunks) : chunks;
  const totalKb = (pages.reduce((s, p) => s + p.text.length, 0) / 1024).toFixed(0);
  log(
    `${product}: ${pages.length} page(s), ${totalKb} KB, ${used.length} chunk(s)` +
      (skipped ? `; ${skipped} skipped by guideSkipPattern` : "") +
      (leftOut ? `; ${leftOut} page(s) left out as admin-console or Agent-SDK material` : ""),
  );

  // --- map -----------------------------------------------------------------
  const buildDir = path.join(dataDir, "guide-build", product);
  fs.mkdirSync(buildDir, { recursive: true });
  const all = [];
  const mappedBy = {};

  // THE CACHE IS KEYED BY WHICH PAGES WERE READ, NOT BY POSITION.
  //
  // It used to be `map-01.json`, `map-02.json`… by chunk index, which is only
  // correct while the page set never changes. Excluding 33 Agent-SDK pages took
  // Claude Code from 42 chunks to 37 — and an index-keyed resume would have
  // loaded the first 37 files and silently thrown away the findings in the last
  // five, which were about real pages. Nothing downstream could have noticed:
  // the guide would simply have been missing whatever those pages documented.
  //
  // So every cached answer records the page numbers it covers, a chunk is
  // skipped only when every one of its pages is already covered, and new files
  // are named by content. Findings about a page that is no longer included are
  // dropped later, in mergeCandidates.
  const mapped = await resumeMap({ buildDir, chunks: used, label: corpusCfg.label, cfg, log, runners, resume });
  all.push(...mapped.practicesFor);
  Object.assign(mappedBy, mapped.mappedBy);

  const courses = courseCandidates(pages);
  if (courses.length) log(`courses: ${courses.length} archived course(s) added as candidates directly`);
  all.push(...courses);

  const dated = datedChangeCandidates(pages);
  if (dated.length) log(`dated changes: ${dated.length} found in the corpus by date, not left to the map pass`);
  all.push(...dated);

  const { candidates, droppedForCap, orphaned } = mergeCandidates(all, pagesByNumber, {
    max: cfg.maxCandidates ?? 150,
    maxChars: cfg.maxCandidateChars ?? 700,
  });
  log(
    `map: ${all.length} raw → ${candidates.length} candidate(s)` +
      (droppedForCap ? ` (${droppedForCap} over the cap were dropped)` : "") +
      (orphaned ? ` (${orphaned} from left-out pages were dropped)` : "") +
      ` [${Object.entries(mappedBy).map(([k, v]) => `${v} via ${k}`).join(", ") || "none"}]`,
  );
  if (candidates.length === 0) throw new Error("the map pass produced nothing — nothing to write a guide from");
  if (mapOnly) return { product, candidates, wrote: null };

  // --- reduce --------------------------------------------------------------
  const docsCount = pages.filter((p) => p.kind === "docs").length;
  const academyCount = pages.filter((p) => p.kind === "academy").length;
  const sourceNote =
    `Below are ${candidates.length} findings pulled out of ${docsCount} pages of the official ${corpusCfg.label} documentation` +
    (academyCount ? ` and ${academyCount} ${corpusCfg.academy?.label || "academy"} course pages` : "") +
    `, read in full.`;

  const reduceCfg = cfg.reduce || { model: "opus", timeoutMs: 1800000 };
  const allowed = new Set(candidates.map((c) => c.c));
  const byNumber = new Map(candidates.map((c) => [c.c, c]));
  let sections = [];
  let usedFallback = false;
  let failure = null;
  let totalDropped = 0;

  try {
    log(`reduce: one ${reduceCfg.model} call over ${candidates.length} candidate(s)…`);
    const started = Date.now();
    const raw = await (runners.claude || runClaude)(buildReducePrompt({ label: corpusCfg.label, candidates, sourceNote }), {
      model: reduceCfg.model,
      timeoutMs: reduceCfg.timeoutMs ?? 1800000,
    });
    log(`reduce: answered in ${Math.round((Date.now() - started) / 1000)}s`);
    const { found, unknown } = splitByHeading(raw);
    if (unknown.length) log(`reduce: dropped ${unknown.length} heading(s) that are not in the skeleton — ${unknown.join("; ")}`);
    if (found.size === 0) throw new Error("none of its headings matched the guide's sections");

    for (const spec of GUIDE_SECTIONS) {
      const body = found.get(spec.id);
      if (!body) continue;
      let text = body;
      if (spec.id === "what-it-is") {
        // Prose, not bullets, so the per-bullet check cannot police it. An
        // opener that cites nothing is dropped rather than kept: a guide is
        // allowed to start at "Using it day to day", but it is not allowed to
        // open with a paragraph nobody sourced.
        const checked = checkProse(text, allowed, "");
        if (checked.replaced) {
          log("reduce: the opening paragraph cited nothing on the findings list — dropped");
          continue;
        }
        text = checked.body;
      } else {
        const enforced = enforceCitations(text, allowed);
        totalDropped += enforced.dropped;
        if (!enforced.body.trim()) continue;
        text = enforced.body;
      }
      text = prefixSurface(text, byNumber);
      text = appendSourceLinks(text, byNumber);
      sections.push({ id: spec.id, body: `## ${spec.title}\n\n${stripCitations(text).trim()}` });
    }
    if (totalDropped) log(`reduce: dropped ${totalDropped} bullet(s) that cited nothing real`);
    if (sections.length === 0) throw new Error("every section it wrote was empty after the citation check");
  } catch (err) {
    log(`reduce failed (${err.message}) — writing the offline guide instead; it still ships`);
    usedFallback = true;
    failure = err.message;
    sections = offlineSections(candidates);
  }

  // --- assemble ------------------------------------------------------------
  // LOCAL date, not `toISOString()`. A build finished at 10pm Pacific is dated
  // tomorrow in UTC, which would put a guide, its change-log line and the build
  // that produced it on three different days in Anthony's own records.
  const today = localDate();
  sections.push({
    id: "recently-noted",
    body: `## ${sectionById("recently-noted").title}\n\n*Nothing yet. The Sunday run files anything here that does not fit a section above.*`,
  });
  sections.push({
    id: "what-changed",
    body:
      `## ${sectionById("what-changed").title}\n\n` +
      `- **${today}** — first build, from ${docsCount} pages of official documentation` +
      (academyCount ? ` and ${academyCount} academy course pages` : "") +
      `.`,
  });

  const intro = [
    `*${corpusCfg.label} · built ${today} from ${docsCount} pages of the official documentation` +
      (academyCount ? ` and ${academyCount} academy course pages` : "") +
      `*`,
    "",
    usedFallback
      ? `> This build could not be written up (${failure}), so what follows is the raw list of findings, grouped and linked. ` +
        `Every line is real and came from the page it links to — none of it has been put into plain language.`
      : `> Everything here traces to a page in the official documentation, linked at the end of each line. ` +
        `Nothing was written from memory. It is kept up to date by the Sunday run, which edits one section at a time.`,
  ];

  let markdown = renderGuide({ title: `${corpusCfg.label} — your working guide`, intro, sections });
  const guidePath = corpusCfg.guide || `guides/${product}.md`;
  const mapPath = guidePath.replace(/\.md$/, ".map.json");
  const map = buildMap({
    product,
    label: corpusCfg.label,
    guidePath,
    markdown,
    sources: {
      indexUrl: corpusCfg.url,
      docsPages: docsCount,
      academyPages: academyCount,
      candidates: candidates.length,
      chunks: used.length,
      mappedBy,
      usedFallback,
    },
  });

  // Every command and config key in the guide, checked against the pages it was
  // written from. Reported next to the build, and in the run's output, so a
  // dropped space in a command Anthony would copy does not ship unnoticed.
  const corpusText = pages.map((p) => p.text).join("\n").replace(/\s+/g, " ");
  const repaired = repairSnippets(markdown, corpusText);
  markdown = repaired.markdown;
  for (const f of repaired.fixes) log(`fixed a mangled command: \`${f.from}\` → \`${f.to}\``);
  const unverified = unverifiedSnippets(markdown, corpusText);
  fs.writeFileSync(
    path.join(buildDir, "unverified-snippets.txt"),
    [
      unverified.length
        ? `${unverified.length} snippet(s) in the guide do not appear verbatim in the corpus.`
        : "Every command and config key in the guide appears verbatim in the corpus.",
      "",
      "Most of these are normal: a placeholder the guide made up to explain a command",
      "(`codex mcp add <name>`), a key shortcut written as Cmd/Ctrl, or a config key quoted",
      "without its surrounding table. What to look for is a command with a space missing or",
      "a filename that does not exist — those are real and a reader would copy them.",
      "",
      ...unverified.map((s) => `  ${s}`),
      "",
      ...(repaired.fixes.length
        ? ["Repaired automatically (the repair was checked against the docs before it was applied):", ...repaired.fixes.map((f) => `  ${f.from}  ->  ${f.to}`)]
        : []),
    ].join("\n"),
  );
  if (unverified.length) {
    log(`worth an eye — ${unverified.length} snippet(s) are not verbatim in the docs: ${unverified.slice(0, 5).join(" · ")}`);
    log(`  full list, with what is normal and what is not: data/guide-build/${product}/unverified-snippets.txt`);
  } else {
    log("every command and config key in the guide appears verbatim in the corpus");
  }

  if (preview) {
    const dir = path.join(dataDir, "guide-preview");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, path.basename(guidePath)), markdown);
    log(`preview written to data/guide-preview/${path.basename(guidePath)} — guides/ untouched`);
    return { product, candidates, markdown, map, wrote: null, usedFallback, dropped: totalDropped };
  }

  fs.mkdirSync(path.join(root, path.dirname(guidePath)), { recursive: true });
  fs.writeFileSync(path.join(root, guidePath), markdown);
  fs.writeFileSync(path.join(root, mapPath), `${JSON.stringify(map, null, 2)}\n`);
  log(`wrote ${guidePath} (${(markdown.length / 1024).toFixed(1)} KB) and ${mapPath}`);
  return { product, candidates, markdown, map, wrote: guidePath, usedFallback, dropped: totalDropped };
}

const HELP = `docs-scout — build a living guide from a pulled corpus

  --product <id>     one of the ids in config.archive.corpora
  --map-only         run the map pass and stop (fills the cache, spends no opus)
  --no-resume        ignore the cached map chunks and redo them
  --preview          write to data/guide-preview/ instead of guides/
  --chunks <n>       only the first n chunks (a cheap smoke test)
`;

export async function main(argv = process.argv.slice(2)) {
  const args = { product: null, mapOnly: false, resume: true, preview: false, chunks: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--product") args.product = argv[++i];
    else if (a === "--map-only") args.mapOnly = true;
    else if (a === "--no-resume") args.resume = false;
    else if (a === "--preview") args.preview = true;
    else if (a === "--chunks") args.chunks = Number(argv[++i]) || 0;
    else if (a === "--help" || a === "-h") args.help = true;
  }
  if (args.help || !args.product) {
    process.stdout.write(HELP);
    return 0;
  }
  try {
    await buildGuide({
      product: args.product,
      config: loadConfig(),
      resume: args.resume,
      mapOnly: args.mapOnly,
      preview: args.preview,
      limitChunks: args.chunks,
      log: (m) => process.stdout.write(`${m}\n`),
    });
    return 0;
  } catch (err) {
    process.stderr.write(`${args.product}: ${err.message}\n`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().then((code) => {
    process.exitCode = code;
  });
}
