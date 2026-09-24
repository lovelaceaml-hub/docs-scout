/** Shared privacy and manifest boundaries for transcripts, OCR and Drive media. */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MANIFEST_FILE, _internal as exportInternal } from "./export-text.mjs";
import { buildToc } from "./toc.mjs";
import { syncArchiveToDrive, validateDriveTarget } from "./sync-drive.mjs";

const { safeRelative, writeIfChanged } = exportInternal;

export function slug(value, max = 100) {
  const clean = String(value || "item")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (clean || "item").slice(0, max).replace(/-+$/g, "") || "item";
}

export function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function lstatNoSymlink(candidate) {
  try {
    if (fs.lstatSync(candidate).isSymbolicLink()) throw new Error(`refusing to use a symlinked media path: ${candidate}`);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

function isInside(root, candidate, { allowRoot = false } = {}) {
  const rel = path.relative(path.resolve(root), path.resolve(candidate));
  return (allowRoot && rel === "") || (rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Validate one descendant of Media, including every existing path component.
 * Lexical prefix checks alone are not enough: a product folder or final media
 * file could be replaced by a symlink that resolves outside Drive.
 */
export function assertSafeMediaPath(mediaRoot, candidate, { allowRoot = false } = {}) {
  const root = path.resolve(mediaRoot);
  const target = path.resolve(candidate);
  if (!isInside(root, target, { allowRoot })) {
    throw new Error(`media path escapes Docs Scout Drive Media: ${candidate}`);
  }

  const relative = path.relative(root, target);
  const parts = relative ? relative.split(path.sep) : [];
  for (const current of [root, ...parts.map((_, index) => path.join(root, ...parts.slice(0, index + 1)))]) {
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) throw new Error(`refusing to use a symlinked media path: ${current}`);
    } catch (error) {
      if (error?.code === "ENOENT") break;
      throw error;
    }
  }

  if (fs.existsSync(root)) {
    const realRoot = fs.realpathSync.native(root);
    let existing = target;
    while (!fs.existsSync(existing) && existing !== root) existing = path.dirname(existing);
    const realExisting = fs.realpathSync.native(existing);
    if (!isInside(realRoot, realExisting, { allowRoot: true })) {
      throw new Error(`media path resolves outside Docs Scout Drive Media: ${candidate}`);
    }
    if (fs.existsSync(target)) {
      const realTarget = fs.realpathSync.native(target);
      if (!isInside(realRoot, realTarget, { allowRoot })) {
        throw new Error(`media path resolves outside Docs Scout Drive Media: ${candidate}`);
      }
    }
  }
  return target;
}

export function ensureSafeMediaDirectory(mediaRoot, directory) {
  const target = assertSafeMediaPath(mediaRoot, directory, { allowRoot: true });
  fs.mkdirSync(target, { recursive: true });
  assertSafeMediaPath(mediaRoot, target, { allowRoot: true });
  return target;
}

/** Media may exist only below the exact mounted Drive/Docs Scout/Media leaf. */
export function validateMediaRoot({
  driveFolder,
  mediaSubfolder = "Media",
  cloudStorageRoot = path.join(os.homedir(), "Library", "CloudStorage"),
}) {
  if (mediaSubfolder !== "Media") throw new Error(`unsafe Drive media subfolder: ${mediaSubfolder}`);
  const docsScout = path.resolve(driveFolder || "");
  const folderParent = path.dirname(docsScout);
  const myDrive = path.basename(folderParent) === "Automation" ? path.dirname(folderParent) : folderParent;
  const mount = path.dirname(myDrive);
  const folderRelativeToMyDrive = path.relative(myDrive, docsScout);
  const isDocsScoutFolder = folderRelativeToMyDrive === "Docs Scout" || folderRelativeToMyDrive === path.join("Automation", "Docs Scout");
  const cloud = path.resolve(cloudStorageRoot);
  const inside = path.relative(cloud, docsScout);
  if (
    !driveFolder || inside.startsWith("..") || path.isAbsolute(inside) ||
    !isDocsScoutFolder || path.basename(myDrive) !== "My Drive" ||
    !/^GoogleDrive-[^/]+$/.test(path.basename(mount)) || path.dirname(mount) !== cloud
  ) {
    throw new Error(`refusing media outside mounted Google Drive/Docs Scout: ${docsScout}`);
  }
  const mediaRoot = path.join(docsScout, mediaSubfolder);
  const automation = path.join(myDrive, "Automation");
  for (const candidate of [cloud, mount, myDrive, ...(folderRelativeToMyDrive.startsWith(`Automation${path.sep}`) ? [automation] : []), docsScout, mediaRoot]) lstatNoSymlink(candidate);
  if (fs.existsSync(mediaRoot)) assertSafeMediaPath(docsScout, mediaRoot);
  return mediaRoot;
}

export function readManifest(archiveRoot) {
  const file = path.join(archiveRoot, MANIFEST_FILE);
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(parsed.items)) throw new Error("archive manifest has no items array");
  return parsed;
}

export function upsertArtifact({ archiveRoot, item, text, now = new Date() }) {
  if (!new Set(["transcript", "ocr"]).has(item.type)) throw new Error(`unsupported media text type: ${item.type}`);
  const repoPath = safeRelative(item.repoPath);
  const manifest = readManifest(archiveRoot);
  manifest.version = Math.max(2, Number(manifest.version) || 0);
  // One signed-in course page can contain several lesson videos, and one docs
  // page can contain several diagrams. The Drive media path is therefore part
  // of identity; source URL alone would make the second artifact erase the
  // first manifest row.
  const keyOf = (row) => `${row.product}|${row.type}|${row.sourceUrl || ""}|${row.mediaPath || row.drivePath || row.repoPath}`;
  const pending = { ...item, repoPath };
  const key = keyOf(pending);
  const ownersByPath = new Map();
  for (const row of manifest.items) {
    const existingPath = safeRelative(row.repoPath);
    const existingKey = keyOf(row);
    const owner = ownersByPath.get(existingPath);
    if (owner && owner !== existingKey) {
      throw new Error(`archive manifest has duplicate repoPath across distinct artifacts: ${existingPath}`);
    }
    ownersByPath.set(existingPath, existingKey);
  }
  const pathOwner = ownersByPath.get(repoPath);
  if (pathOwner && pathOwner !== key) {
    throw new Error(`refusing to overwrite another artifact at repoPath: ${repoPath}`);
  }
  const previous = manifest.items.find((row) => keyOf(row) === key);
  const hash = sha256(text);
  const day = new Date(now).toISOString().slice(0, 10);
  const next = {
    product: item.product,
    productLabel: item.productLabel || item.product,
    type: item.type,
    title: item.title,
    sourceUrl: item.sourceUrl || "",
    repoPath,
    drivePath: item.drivePath || "",
    mediaPath: item.mediaPath || "",
    engine: item.engine || "",
    language: item.language || "",
    sha256: hash,
    bytes: Buffer.byteLength(text),
    capturedAt: previous?.capturedAt || day,
    updatedAt: previous?.sha256 === hash ? (previous.updatedAt || previous.capturedAt || day) : day,
  };
  const file = path.join(archiveRoot, repoPath);
  // Collision checks must finish before text is written. Otherwise a malformed
  // manifest row could overwrite a different lesson even though registration
  // eventually throws.
  writeIfChanged(file, text);
  manifest.items = manifest.items.filter((row) => keyOf(row) !== key);
  manifest.items.push(next);
  manifest.items.sort((a, b) => a.product.localeCompare(b.product) || a.type.localeCompare(b.type) || a.repoPath.localeCompare(b.repoPath));
  writeIfChanged(path.join(archiveRoot, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  return { item: next, file, manifest };
}

export async function refreshArchiveIndexes({ config, projectRoot, log = () => {} }) {
  const archiveRoot = config.archive.repository;
  const driveRoot = driveRootRelative(config.output.driveFolder);
  const migration = migrateArchiveManifestDrivePaths({ archiveRoot, driveFolder: config.output.driveFolder });
  if (migration.changedPaths) log(`archive: migrated ${migration.changedPaths} Drive path(s) in ${migration.changedRows} manifest row(s); backup ${migration.backupFile}`);
  const toc = buildToc({
    archiveRoot,
    outputFile: path.join(projectRoot, "ARCHIVE-TOC.md"),
    repositoryWeb: config.archive.repositoryWeb,
    driveRelativeRoot: `${driveRoot}/${config.archive.driveSubfolder || "Text Archive"}`,
    log,
  });
  const drive = await syncArchiveToDrive({
    archiveRoot,
    tocFile: toc.file,
    driveFolder: config.output.driveFolder,
    driveSubfolder: config.archive.driveSubfolder || "Text Archive",
    log,
  });
  return { toc, drive };
}

export function driveRelative(config, absolute) {
  const root = path.resolve(config.output.driveFolder);
  const rel = path.relative(root, path.resolve(absolute));
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`path is not inside Docs Scout Drive folder: ${absolute}`);
  return `${driveRootRelative(root)}/${rel.split(path.sep).join("/")}`;
}

export function driveRootRelative(driveFolder) {
  const folder = path.resolve(driveFolder || "");
  const folderParent = path.dirname(folder);
  const myDrive = path.basename(folderParent) === "Automation" ? path.dirname(folderParent) : folderParent;
  const relative = path.relative(myDrive, folder);
  if (
    path.basename(myDrive) !== "My Drive" ||
    !new Set(["Docs Scout", path.join("Automation", "Docs Scout")]).has(relative)
  ) throw new Error(`refusing to construct Docs Scout Drive path outside its known folder: ${folder}`);
  return `My Drive/${relative.split(path.sep).join("/")}`;
}

/**
 * Rewrite only archived Drive path metadata after the Drive folder has moved.
 * The guard deliberately refuses to run while the old folder still exists or
 * the new folder is absent, so the Automation placeholder cannot trigger it.
 */
export function migrateArchiveManifestDrivePaths({
  archiveRoot,
  driveFolder,
  cloudStorageRoot = path.join(os.homedir(), "Library", "CloudStorage"),
}) {
  const driveRoot = driveRootRelative(driveFolder);
  if (driveRoot !== "My Drive/Automation/Docs Scout") {
    return { changedRows: 0, changedPaths: 0, backupFile: null };
  }

  validateDriveTarget({ driveFolder, driveSubfolder: "Text Archive", cloudStorageRoot });
  const target = path.resolve(driveFolder);
  const folderParent = path.dirname(target);
  const myDrive = path.dirname(folderParent);
  const legacyFolder = path.join(myDrive, "Docs Scout");
  let targetStat;
  try {
    targetStat = fs.lstatSync(target);
  } catch (error) {
    if (error?.code === "ENOENT") throw new Error(`refusing to migrate archive paths before the new Drive folder exists: ${target}`);
    throw error;
  }
  if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
    throw new Error(`refusing to migrate archive paths through a non-directory or symlink: ${target}`);
  }
  try {
    fs.lstatSync(legacyFolder);
    throw new Error(`refusing to migrate archive paths while the old Drive folder still exists: ${legacyFolder}`);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const manifestFile = path.join(archiveRoot, MANIFEST_FILE);
  lstatNoSymlink(manifestFile);
  const originalText = fs.readFileSync(manifestFile, "utf8");
  const manifestStat = fs.statSync(manifestFile);
  const manifest = JSON.parse(originalText);
  if (!Array.isArray(manifest.items)) throw new Error(`archive manifest has no items array: ${manifestFile}`);
  const from = "My Drive/Docs Scout/";
  const to = `${driveRoot}/`;
  let changedRows = 0;
  let changedPaths = 0;
  for (const item of manifest.items) {
    let changed = false;
    for (const field of ["drivePath", "mediaPath"]) {
      if (typeof item[field] === "string" && item[field].startsWith(from)) {
        item[field] = `${to}${item[field].slice(from.length)}`;
        changed = true;
        changedPaths += 1;
      }
    }
    if (changed) changedRows += 1;
  }
  if (changedPaths === 0) return { changedRows, changedPaths, backupFile: null };

  const backupFile = `${manifestFile}.pre-automation-path-migration.bak`;
  lstatNoSymlink(backupFile);
  if (fs.existsSync(backupFile)) {
    const backup = JSON.parse(fs.readFileSync(backupFile, "utf8"));
    if (!Array.isArray(backup.items)) throw new Error(`existing archive manifest backup is invalid: ${backupFile}`);
  } else {
    fs.copyFileSync(manifestFile, backupFile, fs.constants.COPYFILE_EXCL);
  }

  const tmp = `${manifestFile}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", mode: manifestStat.mode & 0o777, flag: "wx" });
    fs.renameSync(tmp, manifestFile);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch { /* no partial file remains */ }
    throw error;
  }
  return { changedRows, changedPaths, backupFile };
}
