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
import { loadCorpus } from "../archive/pull-docs.mjs";
import { runClaude } from "../writer/ai.mjs";
import { GUIDE_SECTIONS, sectionById, renderGuide, buildMap } from "../writer/lib/guideStructure.mjs";
import { loadConfig as loadProjectConfig } from "../collector/lib/config.mjs";
import { localDate } from "./build-guide/common.mjs";
import { detectSurface, SURFACES_HE_DOES_NOT_USE } from "./build-guide/surfaces.mjs";
import { chunkPages, courseCandidates, datedChangeCandidates, mergeCandidates, resumeMap } from "./build-guide/candidates.mjs";
import { buildReducePrompt } from "./build-guide/prompts.mjs";
import {
  splitByHeading,
  enforceCitations,
  checkProse,
  prefixSurface,
  appendSourceLinks,
  stripCitations,
  offlineSections,
  unverifiedSnippets,
  repairSnippets,
} from "./build-guide/citations.mjs";

// Re-exported so existing importers (tests, writer) keep the same names.
export { localDate, humanUrl, renderChunk, cleanPageTitle } from "./build-guide/common.mjs";
export { chunkPages, chunkTag, sanitisePractices, mapChunk, courseCandidates, isUpcoming, datedChangeCandidates, mergeCandidates, resumeMap } from "./build-guide/candidates.mjs";
export { buildMapPrompt, buildReducePrompt } from "./build-guide/prompts.mjs";
export { detectSurface, SURFACES_HE_DOES_NOT_USE } from "./build-guide/surfaces.mjs";
export { citedCandidates, stripCitations, splitByHeading, enforceCitations, prefixSurface, appendSourceLinks, unverifiedSnippets, repairSnippets, checkProse, offlineSections } from "./build-guide/citations.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");

function loadConfig(root = ROOT) {
  return loadProjectConfig({ root });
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
