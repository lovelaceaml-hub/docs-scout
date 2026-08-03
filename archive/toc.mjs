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
  const lines = [
    "# Docs Scout content archive",
    "",
    "This is the table of contents for the full-text documentation and learning archive.",
    "Text is versioned in the private GitHub archive and mirrored into Google Drive. Media paths are added by the video pipeline.",
    "",
    `**Archived text items:** ${manifest.items.length}`,
    "",
  ];
  const products = [...new Set(manifest.items.map((item) => item.product))];
  for (const product of products) {
    const mine = manifest.items.filter((item) => item.product === product);
    lines.push(`## ${mine[0]?.productLabel || product}`, "", "| Type | Title | Private text copy | Drive copy | Original | Captured | Updated |", "| --- | --- | --- | --- | --- | --- | --- |");
    for (const item of mine) {
      const text = `[open](${repoLink(repositoryWeb, item.repoPath)})`;
      const drive = `\`${driveRelativeRoot}/${item.repoPath}\``;
      const original = item.sourceUrl ? `[source](${item.sourceUrl})` : "—";
      lines.push(`| ${cell(item.type)} | ${cell(item.title)} | ${text} | ${drive} | ${original} | ${cell(item.capturedAt)} | ${cell(item.updatedAt)} |`);
    }
    lines.push("");
  }
  lines.push("## Media", "", "Video, audio, transcripts and OCR entries are added in Section 10. Until then, the archive is text-only.", "");
  return lines.join("\n");
}

export function buildToc({ archiveRoot, outputFile, repositoryWeb, driveRelativeRoot, log = () => {} }) {
  const manifest = JSON.parse(fs.readFileSync(path.join(archiveRoot, MANIFEST_FILE), "utf8"));
  const markdown = renderToc({ manifest, repositoryWeb, driveRelativeRoot });
  const changed = writeIfChanged(outputFile, markdown);
  log(`archive: TOC ${changed ? "updated" : "unchanged"} — ${manifest.items.length} row(s)`);
  return { file: outputFile, changed, rows: manifest.items.length, markdown, manifest };
}
