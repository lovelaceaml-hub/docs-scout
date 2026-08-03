/**
 * Copy the proven, normalised corpora into the separate text-archive repo.
 *
 * data/corpus is regenerable input for guide building. The archive repository
 * is the durable output Anthony can browse, diff and restore. This exporter is
 * deliberately deterministic: unchanged source text leaves the archive byte-
 * identical, and only paths previously owned by the manifest may be removed.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const MANIFEST_FILE = "archive-manifest.json";

function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function safeRelative(value) {
  const normal = path.posix.normalize(String(value || "").replaceAll("\\", "/"));
  if (!normal || normal === "." || normal.startsWith("../") || path.posix.isAbsolute(normal)) {
    throw new Error(`unsafe archive path: ${value}`);
  }
  return normal;
}

function writeIfChanged(file, text) {
  try {
    if (fs.readFileSync(file, "utf8") === text) return false;
  } catch {
    /* new file */
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, file);
  return true;
}

function today(value = new Date()) {
  return (value instanceof Date ? value : new Date(value)).toISOString().slice(0, 10);
}

function itemDates(previous, hash, capturedAt, now) {
  if (!previous) return { capturedAt: capturedAt || now, updatedAt: capturedAt || now };
  return {
    capturedAt: previous.capturedAt || capturedAt || now,
    updatedAt: previous.sha256 === hash ? previous.updatedAt || previous.capturedAt || now : now,
  };
}

function academyCatalog({ label, product, academyItems }) {
  const lines = [
    `# ${label} learning catalog`,
    "",
    "This catalog is generated from the public course and learning pages Docs Scout could read.",
    "Video and sign-in-only lesson capture is handled separately.",
    "",
  ];
  if (academyItems.length === 0) {
    lines.push("No public academy items were available in this capture.", "");
  } else {
    for (const item of academyItems) {
      lines.push(`- [${String(item.title || item.sourceUrl).replaceAll("[", "\\[").replaceAll("]", "\\]")}](${item.sourceUrl}) — \`${item.repoPath}\``);
    }
    lines.push("");
  }
  lines.push(`Archive product: \`${product}\``, "");
  return lines.join("\n");
}

/**
 * @param {object} input
 * @param {string} input.dataDir      docs-scout/data
 * @param {string} input.archiveRoot separate repository root
 * @param {{id:string,label:string}[]} input.corpora
 */
export function exportTextArchive({ dataDir, archiveRoot, corpora, now = new Date(), log = () => {} }) {
  const manifestFile = path.join(archiveRoot, MANIFEST_FILE);
  const previousManifest = readJson(manifestFile, { items: [] });
  const previousByKey = new Map((previousManifest.items || []).map((item) => [`${item.product}|${item.type}|${item.sourceUrl || item.repoPath}`, item]));
  const nowDate = today(now);
  const items = [];
  const wantedPaths = new Set();
  let copied = 0;

  fs.mkdirSync(archiveRoot, { recursive: true });
  // Section 10's transcript/OCR writers share this manifest. They are durable
  // text artifacts, not regenerable docs corpus rows, so the text exporter
  // carries them forward and never claims ownership of their paths.
  for (const item of previousManifest.items || []) {
    if (!["transcript", "ocr"].includes(item.type)) continue;
    const rel = safeRelative(item.repoPath);
    if (!fs.existsSync(path.join(archiveRoot, rel))) {
      throw new Error(`media manifest names a missing file: ${rel}`);
    }
    items.push(item);
    wantedPaths.add(rel);
  }
  const readme = path.join(archiveRoot, "README.md");
  if (!fs.existsSync(readme)) {
    writeIfChanged(
      readme,
      "# Docs Scout Archive\n\n## Quick links\n\n- Website: none — this archive runs through Docs Scout.\n- Status: live text archive; transcript and OCR capture comes next.\n- [Archive TOC](https://github.com/lovelaceaml-hub/docs-scout/blob/main/ARCHIVE-TOC.md)\n- [User manual](https://github.com/lovelaceaml-hub/docs-scout/blob/main/docs/USER-MANUAL.md)\n\nPrivate, personal-use full-text copies of official documentation and public learning pages collected by Docs Scout.\n\n- Text is organized by product under `docs/` and `academy/`.\n- `archive-manifest.json` is the machine-readable index.\n- The readable `ARCHIVE-TOC.md` lives in the main Docs Scout repository and Google Drive.\n- Videos, audio, transcripts and OCR are handled separately; large media is never committed here.\n",
    );
    copied += 1;
  }

  for (const corpus of corpora) {
    const corpusRoot = path.join(dataDir, "corpus", corpus.id);
    const sourceManifest = readJson(path.join(corpusRoot, "manifest.json"), null);
    if (!sourceManifest?.pages?.length) throw new Error(`no complete corpus manifest for ${corpus.id}`);

    const academyItems = [];
    for (const page of sourceManifest.pages) {
      const sourceFile = path.join(corpusRoot, safeRelative(page.file));
      if (!fs.existsSync(sourceFile)) throw new Error(`${corpus.id} manifest names a missing file: ${page.file}`);
      const text = fs.readFileSync(sourceFile, "utf8");
      const type = page.kind === "academy" ? "academy" : "docs";
      const name = `${safeRelative(page.slug || path.basename(page.file, path.extname(page.file)))}.md`;
      const repoPath = safeRelative(path.posix.join(corpus.id, type, name));
      if (wantedPaths.has(repoPath)) throw new Error(`two archive items resolve to ${repoPath}`);
      wantedPaths.add(repoPath);
      if (writeIfChanged(path.join(archiveRoot, repoPath), text)) copied += 1;
      const hash = sha256(text);
      const key = `${corpus.id}|${type}|${page.url || repoPath}`;
      const dates = itemDates(previousByKey.get(key), hash, page.fetchedAt?.slice(0, 10), nowDate);
      const item = {
        product: corpus.id,
        productLabel: corpus.label,
        type,
        title: page.title || page.slug || page.url,
        sourceUrl: page.url || page.mdUrl || "",
        repoPath,
        sha256: hash,
        bytes: Buffer.byteLength(text),
        ...dates,
      };
      items.push(item);
      if (type === "academy") academyItems.push(item);
    }

    academyItems.sort((a, b) => a.title.localeCompare(b.title));
    const catalogPath = safeRelative(path.posix.join(corpus.id, "academy", "CATALOG.md"));
    const catalogText = academyCatalog({ label: corpus.label, product: corpus.id, academyItems });
    wantedPaths.add(catalogPath);
    if (writeIfChanged(path.join(archiveRoot, catalogPath), catalogText)) copied += 1;
    const catalogHash = sha256(catalogText);
    const catalogSource = corpus.academy?.url || corpus.academy?.listings?.[0] || corpus.url;
    const catalogKey = `${corpus.id}|catalog|${catalogSource}`;
    items.push({
      product: corpus.id,
      productLabel: corpus.label,
      type: "catalog",
      title: `${corpus.label} learning catalog`,
      sourceUrl: catalogSource,
      repoPath: catalogPath,
      sha256: catalogHash,
      bytes: Buffer.byteLength(catalogText),
      ...itemDates(previousByKey.get(catalogKey), catalogHash, nowDate, nowDate),
    });

    log(`archive: ${corpus.label} — ${sourceManifest.pages.length} text item(s) + catalog`);
  }

  // Remove only files the prior manifest said this exporter owned. A hand-made
  // note in the archive repository can never be swept up by a refresh.
  let removed = 0;
  for (const old of previousManifest.items || []) {
    if (wantedPaths.has(old.repoPath)) continue;
    const rel = safeRelative(old.repoPath);
    const file = path.join(archiveRoot, rel);
    if (!file.startsWith(`${path.resolve(archiveRoot)}${path.sep}`)) throw new Error(`refusing to remove outside archive: ${file}`);
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
      removed += 1;
    }
  }

  items.sort((a, b) => a.product.localeCompare(b.product) || a.type.localeCompare(b.type) || a.repoPath.localeCompare(b.repoPath));
  const manifest = { version: 2, products: corpora.map((c) => c.id), items };
  if (writeIfChanged(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)) copied += 1;
  return { manifest, copied, removed, items: items.length, manifestFile };
}

export const _internal = { academyCatalog, safeRelative, sha256, writeIfChanged };
