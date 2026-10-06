#!/usr/bin/env node
/** Check that manifest, TOC, local archive and Drive mirror agree byte-for-byte. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MANIFEST_FILE } from "./export-text.mjs";
import { renderToc } from "./toc.mjs";
import { driveRootRelative } from "./media.mjs";
import { loadConfig as loadProjectConfig } from "../collector/lib/config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function hashFile(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function walkFiles(root, current = root) {
  const files = [];
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    // Finder creates these opportunistically in mounted/local folders. They are
    // operating-system metadata, not part of the versioned text archive.
    if (entry.name === ".git" || entry.name === ".DS_Store") continue;
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(root, absolute));
    else if (entry.isFile()) files.push(path.relative(root, absolute).split(path.sep).join("/"));
  }
  return files.sort();
}

export function verifyArchive({ archiveRoot, tocFile, repositoryWeb, driveFolder = null, driveSubfolder = "Text Archive" }) {
  const failures = [];
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(archiveRoot, MANIFEST_FILE), "utf8"));
  } catch (err) {
    return { ok: false, checked: 0, failures: [`manifest unreadable: ${err.message}`] };
  }
  const driveRoot = driveFolder ? driveRootRelative(driveFolder) : "My Drive/Docs Scout";
  const expectedToc = renderToc({ manifest, repositoryWeb, driveRelativeRoot: `${driveRoot}/${driveSubfolder}` });
  try {
    if (fs.readFileSync(tocFile, "utf8") !== expectedToc) failures.push("ARCHIVE-TOC.md does not exactly match archive-manifest.json");
  } catch (err) {
    failures.push(`TOC unreadable: ${err.message}`);
  }
  for (const item of manifest.items) {
    const local = path.join(archiveRoot, item.repoPath);
    if (!fs.existsSync(local)) failures.push(`local file missing: ${item.repoPath}`);
    else if (hashFile(local) !== item.sha256) failures.push(`local hash mismatch: ${item.repoPath}`);
    if (driveFolder) {
      const mirror = path.join(driveFolder, driveSubfolder, item.repoPath);
      if (!fs.existsSync(mirror)) failures.push(`Drive file missing: ${item.repoPath}`);
      else if (hashFile(mirror) !== item.sha256) failures.push(`Drive hash mismatch: ${item.repoPath}`);
      for (const [field, label] of [["drivePath", "Drive text"], ["mediaPath", "Drive media"]]) {
        if (!item[field]) continue;
        const prefix = `${driveRoot}/`;
        if (!item[field].startsWith(prefix)) {
          failures.push(`${label} path is outside Docs Scout: ${item[field]}`);
          continue;
        }
        const absolute = path.join(driveFolder, item[field].slice(prefix.length));
        const rel = path.relative(path.resolve(driveFolder), path.resolve(absolute));
        if (rel.startsWith("..") || path.isAbsolute(rel) || !fs.existsSync(absolute)) failures.push(`${label} missing: ${item[field]}`);
        else if (field === "drivePath" && hashFile(absolute) !== item.sha256) failures.push(`${label} hash mismatch: ${item[field]}`);
      }
    }
  }
  if (driveFolder) {
    const driveToc = path.join(driveFolder, "ARCHIVE-TOC.md");
    if (!fs.existsSync(driveToc)) failures.push("Drive TOC missing");
    else if (fs.readFileSync(driveToc, "utf8") !== expectedToc) failures.push("Drive TOC differs from project TOC");
    const mirrorRoot = path.join(driveFolder, driveSubfolder);
    if (fs.existsSync(mirrorRoot)) {
      const localFiles = walkFiles(archiveRoot);
      const driveFiles = walkFiles(mirrorRoot);
      if (JSON.stringify(localFiles) !== JSON.stringify(driveFiles)) failures.push("Drive file list differs from the local archive");
      for (const rel of localFiles.filter((file) => driveFiles.includes(file))) {
        if (hashFile(path.join(archiveRoot, rel)) !== hashFile(path.join(mirrorRoot, rel))) {
          const message = `Drive hash mismatch: ${rel}`;
          if (!failures.includes(message)) failures.push(message);
        }
      }
    }
  }
  return { ok: failures.length === 0, checked: manifest.items.length, failures };
}

async function main() {
  const config = loadProjectConfig({ root: ROOT });
  const result = verifyArchive({
    archiveRoot: config.archive.repository,
    tocFile: path.join(ROOT, "ARCHIVE-TOC.md"),
    repositoryWeb: config.archive.repositoryWeb,
    driveFolder: config.output.driveFolder,
    driveSubfolder: config.archive.driveSubfolder,
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  return result.ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().then((code) => { process.exitCode = code; });
}
