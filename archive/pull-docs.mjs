#!/usr/bin/env node
/**
 * Pull a product's whole documentation corpus, as markdown, onto this Mac.
 *
 *   node archive/pull-docs.mjs --product claude-code
 *   node archive/pull-docs.mjs --product codex --limit 20 --dry-run
 *   node archive/pull-docs.mjs --all --force
 *
 * This is the input half of the guides (Sections 7–8) and, later, of the content
 * archive itself (Section 9). It is NOT a watcher: it does not diff, does not
 * produce facts, and does not care what changed. It fetches every page an
 * llms.txt index lists, normalises it, and writes it to disk with a manifest.
 *
 * FOUR RULES, EACH ONE PAID FOR IN A LIVE TRAP (see the plan's Section 1–2 log):
 *
 *   1. DRIVE FROM THE INDEX, NEVER GUESS A PATH. developers.openai.com
 *      advertises a /codex/llms.txt that is a dead redirect. Every URL fetched
 *      here comes out of an index we actually read.
 *
 *   2. NEVER FETCH llms-full.txt. 5–25MB of the same content in one blob.
 *      `docsindex.isIndexUrl()` filters those out of every index it parses.
 *
 *   3. A 200 IS NOT A PAGE. vercel.com/docs/<anything>.md answers HTTP 200 with
 *      content-type text/markdown and a body reading "# Page Not Found" — only
 *      `mdpage.looksMissing()` catches that. And a handful of pages listed as
 *      markdown answer with text/html (developers.openai.com's
 *      codex/community/codex-for-oss.md does); the content-type assert rejects
 *      those and they are COUNTED, never parsed.
 *
 *   4. STRIP THE PRELUDE. code.claude.com and developers.openai.com prepend an
 *      identical "fetch the complete documentation index at…" blockquote to
 *      every markdown page. Left in, it is a paragraph of noise on every page
 *      of the corpus and it steers a summarising model toward the boilerplate.
 *      `mdpage.normalise()` removes it and the frontmatter.
 *
 * Output lives under data/corpus/<product>/ (gitignored — it is regenerable,
 * and it is large). Section 9 is what copies text into the archive repo.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fetchText, contentHash } from "../collector/lib/http.mjs";
import { parseLlmsIndex, selectPages } from "../collector/lib/docsindex.mjs";
import { normalise, looksMissing } from "../collector/lib/mdpage.mjs";
import { pullAcademy } from "./pull-academy.mjs";
import { htmlToText } from "../collector/lib/scrape.mjs";
import { parseFeed } from "../collector/lib/feeds.mjs";
import { loadConfig as loadProjectConfig } from "../collector/lib/config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");

export function loadConfig(root = ROOT) {
  return loadProjectConfig({ root });
}

/**
 * A stable, readable filename for a page URL.
 *
 * Path-derived rather than hashed, because a human (and Anthony) will open this
 * folder: `hooks.md`, `mcp.md`, `sdk-headless.md`. Collisions across different
 * directories are resolved by keeping more of the path, not by a counter, so the
 * same URL always lands on the same filename run after run.
 */
export function slugFor(url, taken = new Set()) {
  let parts;
  try {
    parts = new URL(url).pathname.replace(/\.md$/i, "").split("/").filter(Boolean);
  } catch {
    parts = [String(url).replace(/\W+/g, "-")];
  }
  if (parts.length === 0) parts = ["index"];
  for (let keep = 1; keep <= parts.length; keep += 1) {
    const slug = parts
      .slice(-keep)
      .join("--")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120);
    if (slug && !taken.has(slug)) return slug;
  }
  let n = 2;
  const base = parts.join("--").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(0, 110);
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

/** The first `# Heading` of a page, when the index's own title is thin. */
export function firstHeading(md) {
  const m = String(md || "").match(/^#\s+(.+?)\s*$/m);
  return m ? m[1].trim() : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Fetch one page and decide what it is.
 *
 * Returns a `kind` rather than throwing, because at corpus scale the interesting
 * output is the tally: 214 pages, 3 not-markdown, 1 soft-404. A run that throws
 * on the first oddity would never finish.
 */
export async function fetchPage(entry, { http, fetchImpl = fetchText } = {}) {
  try {
    const format = entry.format || "markdown";
    const expect = format === "html" ? "html" : format === "xml" ? "xml" : format === "text" ? ["markdown", "text"] : "markdown";
    const res = await fetchImpl(entry.mdUrl, { expect, http });
    const body = normalisePage(res.body, format);
    if (format === "markdown" && looksMissing(res.body)) {
      return { kind: "missing", why: "200 but the body is a 'Page Not Found' stub", url: entry.mdUrl };
    }
    return { kind: "ok", body, finalUrl: res.finalUrl || entry.mdUrl, bytes: body.length };
  } catch (err) {
    if (err?.kind === "format") return { kind: "wrong-type", why: err.message.split(" — ")[0], url: entry.mdUrl };
    if (err?.status === 404) return { kind: "missing", why: "HTTP 404", url: entry.mdUrl };
    return { kind: "failed", why: `${err?.kind || "error"}: ${err?.message || err}`, url: entry.mdUrl };
  }
}

function normalisePage(body, format) {
  if (format === "html") return htmlToText(body).trim();
  if (format === "xml") {
    const { items } = parseFeed(body);
    return items
      .slice(0, 10)
      .map((item) => `# ${item.title}\n\nSource: ${item.url || "(no link)"}\n\n${item.text || item.summary || ""}`)
      .join("\n\n---\n\n")
      .trim();
  }
  return normalise(body);
}

async function recoverAcademyPages(outDir) {
  const dir = path.join(outDir, "academy");
  if (!fs.existsSync(dir)) return [];
  const pages = [];
  for (const name of fs.readdirSync(dir).filter((file) => file.endsWith(".md")).sort()) {
    const file = path.join(dir, name);
    const text = fs.readFileSync(file, "utf8");
    const source = text.match(/^Source:\s+(https?:\/\/\S+)\s*$/m)?.[1];
    if (!source) continue;
    const base = path.basename(name, ".md");
    pages.push({
      slug: `academy--${base}`,
      file: path.relative(outDir, file),
      url: source,
      mdUrl: source,
      finalUrl: source,
      title: firstHeading(text) || base,
      section: "Academy",
      description: "",
      kind: "academy",
      bytes: text.length,
      sha256: await contentHash(text),
      fetchedAt: fs.statSync(file).mtime.toISOString(),
    });
  }
  return pages;
}

function manualEntries(corpus) {
  return (corpus.manualPages || []).map((page) => ({
    url: page.url,
    mdUrl: page.mdUrl || page.url,
    title: page.title || page.url,
    description: page.description || "",
    section: page.section || "Supplemental source",
    format: page.format || "markdown",
    kind: page.kind || "docs",
    keepMd: page.keepMd === true,
  }));
}

/**
 * Pull one product's corpus.
 *
 * @param {object} input
 * @param {object} input.corpus     a config.archive.corpora entry
 * @param {object} [input.http]     http settings from config
 * @param {string} [input.dataDir]
 * @param {number} [input.limit]    stop after this many pages (for a quick look)
 * @param {boolean} [input.force]   re-fetch pages already on disk
 * @param {boolean} [input.dryRun]  list what would be fetched, write nothing
 * @param {number} [input.spacingMs] politeness gap between page fetches
 * @param {(msg:string)=>void} [input.log]
 */
export async function pullCorpus({
  corpus,
  http = {},
  dataDir = DATA,
  limit = 0,
  force = false,
  dryRun = false,
  spacingMs = 120,
  log = () => {},
  fetchImpl = fetchText,
  academyImpl = pullAcademy,
}) {
  const outDir = path.join(dataDir, "corpus", corpus.id);
  const pagesDir = path.join(outDir, "docs");

  log(`index: ${corpus.url}`);
  const index = await fetchImpl(corpus.url, { expect: ["markdown", "text"], http });
  const parsed = parseLlmsIndex(index.body);
  let entries = selectPages(parsed.entries, {
    sectionPrefix: corpus.sectionPrefix,
    pathPrefix: corpus.pathPrefix,
    appendMd: corpus.appendMd === true,
  });
  if (corpus.excludePattern) {
    const re = new RegExp(corpus.excludePattern);
    entries = entries.filter((e) => !re.test(e.url));
  }
  // A publisher can add a formerly-manual supplemental page to its index. Do
  // not archive it twice merely because our safety-net entry still exists.
  const indexedUrls = new Set(entries.map((entry) => entry.url));
  for (const entry of manualEntries(corpus)) {
    if (!indexedUrls.has(entry.url)) {
      entries.push(entry);
      indexedUrls.add(entry.url);
    }
  }
  log(`index lists ${parsed.entries.length} page(s); ${entries.length} in scope for this corpus`);
  if (entries.length === 0) {
    throw new Error(`${corpus.url} yielded no pages in scope — the index format has changed, or the filters are wrong`);
  }
  if (limit > 0) entries = entries.slice(0, limit);

  if (dryRun) {
    for (const e of entries.slice(0, 20)) log(`  would fetch ${e.mdUrl}`);
    if (entries.length > 20) log(`  …and ${entries.length - 20} more`);
    return { product: corpus.id, planned: entries.length, dryRun: true, pages: [], tally: {} };
  }

  fs.mkdirSync(pagesDir, { recursive: true });

  const previous = readManifest(outDir);
  const bySourceUrl = new Map((previous?.pages || []).map((p) => [p.url, p]));

  const taken = new Set();
  const pages = [];
  const problems = [];
  const tally = { ok: 0, cached: 0, stale: 0, missing: 0, "wrong-type": 0, failed: 0 };
  // A large corpus can outlive an interactive terminal window. Keep a minimal
  // checkpoint after each completed batch: a rerun then reuses the verified
  // pages instead of starting at page one. The final manifest below replaces
  // this with the complete counts and academy metadata.
  const checkpoint = () => {
    fs.writeFileSync(path.join(outDir, "manifest.json"), `${JSON.stringify({ product: corpus.id, pages }, null, 2)}\n`);
  };

  for (const entry of entries) {
    const slug = slugFor(entry.url, taken);
    taken.add(slug);
    const file = path.join(pagesDir, `${slug}.md`);
    const cached = bySourceUrl.get(entry.url);

    if (!force && cached && fs.existsSync(file)) {
      tally.cached += 1;
      pages.push({ ...cached, slug, file: path.relative(outDir, file) });
      continue;
    }

    const res = await fetchPage(entry, { http, fetchImpl });
    if (res.kind !== "ok") {
      tally[res.kind] = (tally[res.kind] || 0) + 1;
      problems.push({ url: entry.mdUrl, kind: res.kind, why: res.why });
      // A weekly refresh must never turn a transient network failure into a
      // deletion from GitHub and Drive. Keep the last verified copy in the
      // manifest, mark it stale, and try again next Sunday.
      if (cached && fs.existsSync(file)) {
        tally.stale += 1;
        pages.push({ ...cached, slug, file: path.relative(outDir, file), staleBecause: res.why });
      }
      await sleep(spacingMs);
      continue;
    }

    fs.writeFileSync(file, res.body);
    tally.ok += 1;
    pages.push({
      slug,
      file: path.relative(outDir, file),
      url: entry.url,
      mdUrl: entry.mdUrl,
      finalUrl: res.finalUrl,
      title: entry.title || firstHeading(res.body) || slug,
      section: entry.section || null,
      description: entry.description || "",
      kind: entry.kind || "docs",
      keepMd: entry.keepMd === true,
      bytes: res.bytes,
      sha256: await contentHash(res.body),
      fetchedAt: new Date().toISOString(),
    });
    if (pages.length % 25 === 0) {
      checkpoint();
      log(`  ${pages.length}/${entries.length} pages`);
    }
    await sleep(spacingMs);
  }

  // --- the academy half, when this product has one -------------------------
  let academy = { pages: [], notes: [] };
  if (corpus.academy && corpus.academy.enabled !== false) {
    try {
      academy = await academyImpl({
        academy: corpus.academy,
        outDir,
        http,
        log: (m) => log(`  academy: ${m}`),
        fetchImpl,
        force,
      });
      for (const p of academy.pages) pages.push(p);
      // If a listed course page failed, keep its prior verified text. If one
      // of several listing pages failed, keep every prior course not present
      // in this partial catalog. A link must vanish from a complete catalog
      // before its archived text may be removed.
      const currentAcademyUrls = new Set(academy.pages.map((page) => page.url));
      const failedAcademyUrls = new Set(academy.failedUrls || []);
      let previousAcademy = (previous?.pages || []).filter(
        (page) => page.kind === "academy" && fs.existsSync(path.join(outDir, page.file)),
      );
      if (previousAcademy.length === 0 && (failedAcademyUrls.size > 0 || academy.catalogComplete === false)) {
        previousAcademy = await recoverAcademyPages(outDir);
      }
      for (const page of previousAcademy) {
        const mustKeep = failedAcademyUrls.has(page.url) || (academy.catalogComplete === false && !currentAcademyUrls.has(page.url));
        if (mustKeep && !currentAcademyUrls.has(page.url)) {
          pages.push({ ...page, staleBecause: "academy page or listing failed during refresh" });
        }
      }
      log(`academy: ${academy.pages.length} item(s) captured`);
    } catch (err) {
      // The academy is a bonus source; losing it must not cost the docs corpus
      // OR erase last week's verified course pages from the durable archive.
      let previousAcademy = (previous?.pages || []).filter(
        (page) => page.kind === "academy" && fs.existsSync(path.join(outDir, page.file)),
      );
      if (previousAcademy.length === 0) previousAcademy = await recoverAcademyPages(outDir);
      for (const page of previousAcademy) {
        pages.push({ ...page, staleBecause: `academy refresh failed: ${err.message}` });
      }
      problems.push({ url: corpus.academy.url, kind: "failed", why: `academy: ${err.message}` });
      log(
        `academy failed (${err.message}) — the docs corpus is unaffected` +
          (previousAcademy.length ? `; kept ${previousAcademy.length} last verified academy item(s)` : ""),
      );
    }
  }

  // Numbering is assigned here, once, and is what the guide builder cites. It is
  // positional in this manifest, so a rebuild of the same corpus gives the same
  // page the same number as long as the index order holds.
  pages.forEach((p, i) => {
    p.n = i + 1;
  });

  const manifest = {
    product: corpus.id,
    label: corpus.label,
    indexUrl: corpus.url,
    builtAt: new Date().toISOString(),
    counts: {
      listed: entries.length,
      docs: pages.filter((p) => p.kind === "docs").length,
      academy: pages.filter((p) => p.kind === "academy").length,
      bytes: pages.reduce((sum, p) => sum + (p.bytes || 0), 0),
      ...tally,
    },
    problems,
    notes: academy.notes || [],
    pages,
  };
  fs.writeFileSync(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  log(
    `${corpus.id}: ${manifest.counts.docs} docs page(s) + ${manifest.counts.academy} academy item(s), ` +
      `${(manifest.counts.bytes / 1024).toFixed(0)} KB` +
      (problems.length ? `, ${problems.length} skipped (${summarise(tally)})` : ""),
  );
  return manifest;
}

function summarise(tally) {
  return Object.entries(tally)
    .filter(([k, v]) => v > 0 && k !== "ok" && k !== "cached")
    .map(([k, v]) => `${v} ${k}`)
    .join(", ");
}

export function readManifest(outDir) {
  const file = path.join(outDir, "manifest.json");
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** The corpus a product's guide is built from, loaded off disk. */
export function loadCorpus(product, dataDir = DATA) {
  const outDir = path.join(dataDir, "corpus", product);
  const manifest = readManifest(outDir);
  if (!manifest) {
    throw new Error(`no corpus for "${product}" — run: node archive/pull-docs.mjs --product ${product}`);
  }
  const pages = manifest.pages.map((p) => ({
    ...p,
    text: fs.existsSync(path.join(outDir, p.file)) ? fs.readFileSync(path.join(outDir, p.file), "utf8") : "",
  }));
  return { ...manifest, dir: outDir, pages };
}

const HELP = `docs-scout — pull a documentation corpus

  --product <id>   one of the ids in config.archive.corpora
  --all            every corpus in the config
  --limit <n>      stop after n pages (a quick look, not a corpus)
  --force          re-fetch pages already on disk
  --dry-run        list what would be fetched, write nothing
`;

export async function main(argv = process.argv.slice(2)) {
  const args = { product: null, all: false, limit: 0, force: false, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--product") args.product = argv[++i];
    else if (a === "--all") args.all = true;
    else if (a === "--limit") args.limit = Number(argv[++i]) || 0;
    else if (a === "--force") args.force = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--help" || a === "-h") args.help = true;
  }
  if (args.help || (!args.product && !args.all)) {
    process.stdout.write(HELP);
    return 0;
  }

  const config = loadConfig();
  const corpora = config.archive?.corpora || [];
  const chosen = args.all ? corpora : corpora.filter((c) => c.id === args.product);
  if (chosen.length === 0) {
    process.stderr.write(`no corpus named "${args.product}" in config.archive.corpora\n`);
    return 1;
  }

  let failed = 0;
  for (const corpus of chosen) {
    try {
      await pullCorpus({ corpus, http: config.http, limit: args.limit, force: args.force, dryRun: args.dryRun, log: say });
    } catch (err) {
      failed += 1;
      process.stderr.write(`${corpus.id}: ${err.message}\n`);
    }
  }
  return failed === 0 ? 0 : 1;
}

function say(msg) {
  process.stdout.write(`${msg}\n`);
}

// Section 1's trap: process.exit() truncates a large stdout write. Set the code
// and let Node exit on its own.
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().then((code) => {
    process.exitCode = code;
  });
}
