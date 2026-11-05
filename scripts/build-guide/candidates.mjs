/**
 * Candidate sourcing: chunking pages, the map pass (one model call per chunk,
 * with fallbacks and a resumable cache), code-built course and dated-change
 * candidates, and merging everything into one numbered candidate list.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runClaude, runCodex, runAntigravity, runStructured } from "../../writer/ai.mjs";
import { SECTION_IDS } from "../../writer/lib/guideStructure.mjs";
import { cleanPageTitle, humanUrl, normTitle } from "./common.mjs";
import { MAP_SCHEMA, buildMapPrompt } from "./prompts.mjs";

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

