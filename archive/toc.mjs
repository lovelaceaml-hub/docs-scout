/** Build the one browseable table of contents for the text and media archive. */
import fs from "node:fs";
import path from "node:path";
import { MANIFEST_FILE, _internal as exportInternal } from "./export-text.mjs";

const { writeIfChanged } = exportInternal;

function cell(value) {
  return String(value ?? "").replaceAll("|", "\\|").replaceAll("\n", " ").trim();
}

function repoLink(base, repoPath) {
  return `${String(base).replace(/\/$/, "")}/blob/main/${repoPath.split("/").map(encodeURIComponent).join("/")}`;
}

export function renderToc({ manifest, repositoryWeb, driveRelativeRoot = "My Drive/Docs Scout/Text Archive" }) {
  const textItems = manifest.items.filter((item) => !["transcript", "ocr"].includes(item.type));
  const mediaItems = manifest.items.filter((item) => ["transcript", "ocr"].includes(item.type));
  const lines = [
    "# Docs Scout content archive",
    "",
    "This is the table of contents for the full-text documentation and learning archive.",
    "Text is versioned in the private GitHub archive and mirrored into Google Drive. Large media stays only in the private Docs Scout Drive folder.",
    "",
    `**Archived documentation/academy items:** ${textItems.length}`,
    "",
    `**Transcript/OCR items:** ${mediaItems.length}`,
    "",
  ];
  const products = [...new Set(textItems.map((item) => item.product))];
  for (const product of products) {
    const mine = textItems.filter((item) => item.product === product);
    lines.push(`## ${mine[0]?.productLabel || product}`, "", "| Type | Title | Private text copy | Drive copy | Original | Captured | Updated |", "| --- | --- | --- | --- | --- | --- | --- |");
    for (const item of mine) {
      const text = `[open](${repoLink(repositoryWeb, item.repoPath)})`;
      const drive = `\`${driveRelativeRoot}/${item.repoPath}\``;
      const original = item.sourceUrl ? `[source](${item.sourceUrl})` : "—";
      lines.push(`| ${cell(item.type)} | ${cell(item.title)} | ${text} | ${drive} | ${original} | ${cell(item.capturedAt)} | ${cell(item.updatedAt)} |`);
    }
    lines.push("");
  }
  lines.push("## Media", "");
  if (mediaItems.length === 0) {
    lines.push("No transcript or OCR items have been captured yet.", "");
  } else {
    lines.push("Large video/audio/image files stay only in the private Docs Scout Google Drive folder. Readable transcript and OCR text is versioned in the private archive repository and copied beside its media in Drive.", "");
    lines.push("| Type | Product | Title | Private text copy | Drive text | Media | Original | Engine | Captured | Updated |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const item of mediaItems) {
      const text = `[open](${repoLink(repositoryWeb, item.repoPath)})`;
      const drive = item.drivePath ? `\`${cell(item.drivePath)}\`` : `\`${driveRelativeRoot}/${cell(item.repoPath)}\``;
      const media = item.mediaPath ? `\`${cell(item.mediaPath)}\`` : "—";
      const original = item.sourceUrl ? `[source](${item.sourceUrl})` : "—";
      lines.push(`| ${cell(item.type)} | ${cell(item.productLabel || item.product)} | ${cell(item.title)} | ${text} | ${drive} | ${media} | ${original} | ${cell(item.engine) || "—"} | ${cell(item.capturedAt)} | ${cell(item.updatedAt)} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function buildToc({ archiveRoot, outputFile, repositoryWeb, driveRelativeRoot, log = () => {} }) {
  const manifest = JSON.parse(fs.readFileSync(path.join(archiveRoot, MANIFEST_FILE), "utf8"));
  const markdown = renderToc({ manifest, repositoryWeb, driveRelativeRoot });
  const changed = writeIfChanged(outputFile, markdown);
  log(`archive: TOC ${changed ? "updated" : "unchanged"} — ${manifest.items.length} row(s)`);
  return { file: outputFile, changed, rows: manifest.items.length, markdown, manifest };
}
