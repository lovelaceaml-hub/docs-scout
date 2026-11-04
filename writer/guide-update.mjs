/** Safely file useful daily facts into the living guides during the Sunday run. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runClaude } from "./ai.mjs";
import { appendChangeLog, buildMap, parseGuide, readSection, sectionById, spliceSection } from "./lib/guideStructure.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");
const GUIDE_AREAS = new Map([["vercel", "vercel"], ["supabase", "supabase"], ["local-ai", "local-free-ai"]]);

function readJsonLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}

function writeJsonLines(file, records) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, records.length ? `${records.map((r) => JSON.stringify(r)).join("\n")}\n` : "", "utf8");
}

export function inboxPaths(dataDir = DATA) {
  const dir = path.join(dataDir, "guide-inbox");
  return { dir, pending: path.join(dir, "pending.jsonl"), processed: path.join(dir, "processed.jsonl") };
}

/** Daily owns the inbox because that is where every fact has just been triaged. */
export function queuePracticeItems({ facts = [], results = [], now = new Date().toISOString(), dataDir = DATA, log = () => {} } = {}) {
  const paths = inboxPaths(dataDir);
  const pending = readJsonLines(paths.pending);
  const seen = new Set([...pending, ...readJsonLines(paths.processed)].map((r) => r.key).filter(Boolean));
  const queued = [];
  for (const result of results) {
    const fact = facts[(result?.lineNo || 0) - 1];
    if (!result?.practice || !fact?.key || seen.has(fact.key)) continue;
    queued.push({ key: fact.key, queuedAt: now, fact });
    seen.add(fact.key);
  }
  if (queued.length) writeJsonLines(paths.pending, [...pending, ...queued]);
  log(`guides: queued ${queued.length} new PRACTICE item(s)`);
  return queued;
}

function guideForFact(fact) { return GUIDE_AREAS.get(fact?.area) || null; }
function briefForGuide(product) { return product === "local-free-ai" ? "ai-news" : "web-stack"; }
function sourceToken(n) { return `[[source:${n}]]`; }

function sectionPrompt({ map, items }) {
  const menu = map.sections.filter((s) => s.id !== map.unfiled && s.id !== map.changeLog).map((s) => `${s.id}: ${s.belongs}`).join("\n");
  const facts = items.map((item, i) => `[${i + 1}] title: ${item.fact.title}\ntext: ${item.fact.text || "(no body)"}\nsource: ${item.fact.url || "(none)"}`).join("\n\n");
  return `File every useful fact in exactly one section of this guide.\n\nSECTIONS:\n${menu}\n\nFACTS:\n${facts}\n\nReply with exactly one line per fact: <number>|<section-id>. If none fits truthfully, use ${map.unfiled}. No other text.`;
}

export function parseSectionChoices(text, count, map) {
  const valid = new Set(map.sections.map((s) => s.id));
  const choices = new Map();
  for (const raw of String(text || "").split("\n")) {
    const m = raw.trim().match(/^(\d+)\s*\|\s*([a-z0-9-]+)\s*$/i);
    if (!m) continue;
    const n = Number(m[1]); const id = m[2];
    if (n >= 1 && n <= count && valid.has(id) && id !== map.changeLog) choices.set(n, id);
  }
  return choices.size === count ? choices : null;
}

function rewritePrompt({ spec, current, items }) {
  const facts = items.map((item, i) => `[${i + 1}] ${item.fact.title}\n${item.fact.text || "(no body)"}\nsource: ${item.fact.url || "(none)"}`).join("\n\n");
  return `Rewrite ONLY this practical-guide section for a non-programmer. Keep accurate existing advice, add every new fact, and invent nothing.\n\nSECTION: ${spec.title}\nWHAT BELONGS HERE: ${spec.belongs}\n\nCURRENT SECTION:\n${current || `(New section; start with ## ${spec.title})`}\n\nNEW FACTS:\n${facts}\n\nReturn only the complete markdown section, starting exactly with ## ${spec.title}. Every new fact must be in a bullet ending with its exact marker: ${items.map((_, i) => sourceToken(i + 1)).join(", ")}. Keep each marker once. Never write URLs, anchors, another section, or a change log.`;
}

function attachSources(markdown, items) {
  let out = String(markdown || "").trim();
  for (let i = 0; i < items.length; i += 1) {
    const token = sourceToken(i + 1);
    if (!out.includes(token)) return null;
    const label = items[i].fact.title || "source";
    out = out.replace(token, items[i].fact.url ? `[${label}](${items[i].fact.url})` : label);
  }
  return /\[\[source:\d+\]\]/.test(out) ? null : out;
}

function verbatimUnfiled(current, items, title) {
  const old = current || `## ${title}`;
  const entries = items.map((item) => {
    const text = String(item.fact.text || "").replace(/\s+/g, " ").trim();
    return `- **${item.fact.title}**${text ? ` — ${text}` : ""}${item.fact.url ? ` — [source](${item.fact.url})` : ""}`;
  });
  return `${old.trim()}\n\n${entries.join("\n")}`;
}

function localDate(now) { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(now)); }
function loadMap(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }

/**
 * Prepare all guides in memory before any write. A model or anchor failure
 * leaves guides and inbox untouched, so a later Sunday can retry safely.
 */
export async function runGuideUpdates({ config = {}, dataDir = DATA, root = ROOT, now = new Date().toISOString(), dryRun = false, runModel = runClaude, log = () => {} } = {}) {
  const paths = inboxPaths(dataDir);
  const pending = readJsonLines(paths.pending);
  const relevant = pending.filter((item) => guideForFact(item.fact));
  if (!relevant.length) return { updates: [], processed: 0, error: null };
  const byGuide = new Map();
  for (const item of relevant) {
    const product = guideForFact(item.fact);
    if (!byGuide.has(product)) byGuide.set(product, []);
    byGuide.get(product).push(item);
  }

  const prepared = [];
  try {
    for (const [product, items] of byGuide) {
      const guideFile = path.join(root, "guides", `${product}.md`);
      const mapFile = path.join(root, "guides", `${product}.map.json`);
      if (!fs.existsSync(guideFile) || !fs.existsSync(mapFile)) throw new Error(`${product} guide or map is missing`);
      const original = fs.readFileSync(guideFile, "utf8");
      const originalMap = fs.readFileSync(mapFile, "utf8");
      const map = loadMap(mapFile);
      const actual = new Set(parseGuide(original).sections.map((s) => s.id));
      for (const s of map.sections) if (s.present && !actual.has(s.id)) throw new Error(`${product}: ${s.id} is marked present but its anchors are missing`);
      const raw = await runModel(sectionPrompt({ map, items }), { model: config.ai?.guideUpdate?.model || "sonnet", timeoutMs: config.ai?.guideUpdate?.timeoutMs || 600000 });
      const choices = parseSectionChoices(raw, items.length, map);
      if (!choices) throw new Error(`${product}: the section mapper did not classify every fact safely`);
      const bySection = new Map();
      items.forEach((item, i) => { const id = choices.get(i + 1); if (!bySection.has(id)) bySection.set(id, []); bySection.get(id).push(item); });
      let next = original; const changed = [];
      for (const [sectionId, sectionItems] of bySection) {
        const spec = sectionById(sectionId); const current = readSection(next, sectionId);
        let body;
        if (sectionId === map.unfiled) body = verbatimUnfiled(current, sectionItems, spec.title);
        else {
          const rewritten = await runModel(rewritePrompt({ spec, current, items: sectionItems }), { model: config.ai?.guideUpdate?.model || "sonnet", timeoutMs: config.ai?.guideUpdate?.timeoutMs || 600000 });
          if (!String(rewritten || "").trim().startsWith(`## ${spec.title}`)) throw new Error(`${product}: ${sectionId} rewrite had the wrong heading`);
          body = attachSources(rewritten, sectionItems);
          if (!body || /<!--\s*\/?section:/i.test(body)) throw new Error(`${product}: ${sectionId} rewrite was unsafe to splice`);
        }
        next = spliceSection(next, sectionId, body, { requireExisting: map.sections.find((s) => s.id === sectionId)?.present === true });
        changed.push(sectionId);
      }
      next = appendChangeLog(next, localDate(now), `Filed ${items.length} new practice item${items.length === 1 ? "" : "s"} in ${[...new Set(changed)].join(", ")}.`);
      parseGuide(next);
      const nextMap = buildMap({ product, label: map.label, guidePath: map.guide, markdown: next, sources: map.sources, builtAt: now });
      prepared.push({ product, label: map.label, original, originalMap, next, guideFile, mapFile, nextMap, items, changed });
    }
  } catch (err) {
    log(`guides: no updates applied — ${err.message}`);
    return { updates: [], processed: 0, error: err.message };
  }

  if (dryRun) {
    const dir = path.join(dataDir, "guide-preview"); fs.mkdirSync(dir, { recursive: true });
    for (const change of prepared) fs.writeFileSync(path.join(dir, path.basename(change.guideFile)), change.next, "utf8");
    return { updates: prepared.flatMap(summaryFor), processed: 0, error: null };
  }
  try {
    for (const change of prepared) {
      const tmp = `${change.guideFile}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, change.next, "utf8"); fs.renameSync(tmp, change.guideFile);
      fs.writeFileSync(change.mapFile, `${JSON.stringify(change.nextMap, null, 2)}\n`, "utf8");
    }
  } catch (err) {
    // Put back both halves of every guide, so a guide and its .map.json never disagree.
    for (const change of prepared) {
      fs.writeFileSync(change.guideFile, change.original, "utf8");
      fs.writeFileSync(change.mapFile, change.originalMap, "utf8");
    }
    return { updates: [], processed: 0, error: err.message };
  }
  const processed = new Set(relevant.map((item) => item.key));
  writeJsonLines(paths.pending, pending.filter((item) => !processed.has(item.key)));
  writeJsonLines(paths.processed, [...readJsonLines(paths.processed), ...relevant.map((item) => ({ ...item, processedAt: now }))]);
  return { updates: prepared.flatMap(summaryFor), processed: relevant.length, error: null };
}

function summaryFor(change) {
  return [...new Set(change.changed)].map((section) => ({ guide: change.label, summary: `filed ${change.items.length} newly useful item${change.items.length === 1 ? "" : "s"}`, section, brief: briefForGuide(change.product) }));
}
