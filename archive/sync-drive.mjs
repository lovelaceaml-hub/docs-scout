/** Mirror archive text to the mounted Google Drive folder with rsync. */
import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function execFileP(execImpl, cmd, args) {
  return new Promise((resolve) => {
    try {
      execImpl(cmd, args, { timeout: 300000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
        resolve({ error, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      });
    } catch (error) {
      resolve({ error, stdout: "", stderr: String(error?.message || error) });
    }
  });
}

export function validateDriveTarget({
  driveFolder,
  driveSubfolder,
  cloudStorageRoot = path.join(os.homedir(), "Library", "CloudStorage"),
}) {
  if (driveSubfolder !== "Text Archive") {
    throw new Error(`unsafe Drive archive subfolder: ${driveSubfolder}`);
  }
  const parent = path.dirname(driveFolder);
  if (!fs.existsSync(parent)) throw new Error(`${parent} is not mounted`);
  const resolvedFolder = path.resolve(driveFolder);
  const resolvedCloudStorage = path.resolve(cloudStorageRoot);
  const folderParent = path.dirname(resolvedFolder);
  const myDrive = path.basename(folderParent) === "Automation" ? path.dirname(folderParent) : folderParent;
  const folderRelativeToMyDrive = path.relative(myDrive, resolvedFolder);
  const googleMount = path.dirname(myDrive);
  const isDocsScoutFolder = folderRelativeToMyDrive === "Docs Scout" || folderRelativeToMyDrive === path.join("Automation", "Docs Scout");
  const withinCloudStorage = path.relative(resolvedCloudStorage, resolvedFolder);
  if (
    withinCloudStorage.startsWith("..") ||
    path.isAbsolute(withinCloudStorage) ||
    path.basename(myDrive) !== "My Drive" ||
    !isDocsScoutFolder ||
    !/^GoogleDrive-[^/]+$/.test(path.basename(googleMount)) ||
    path.dirname(googleMount) !== resolvedCloudStorage
  ) {
    throw new Error(`refusing to sync outside a mounted Google Drive/Docs Scout folder: ${resolvedFolder}`);
  }
  const target = path.join(resolvedFolder, driveSubfolder);
  if (path.basename(target) !== driveSubfolder) throw new Error(`unsafe Drive archive target: ${target}`);
  // `rsync --delete` must never follow a symlink into an unrelated folder.
  // Check every existing part of the mounted-Drive tail before creating the
  // archive folder; this also catches a symlinked `Text Archive` left behind
  // after an external move.
  const automation = path.join(myDrive, "Automation");
  for (const candidate of [resolvedCloudStorage, googleMount, myDrive, ...(folderRelativeToMyDrive.startsWith(`Automation${path.sep}`) ? [automation] : []), resolvedFolder, target]) {
    try {
      if (fs.lstatSync(candidate).isSymbolicLink()) throw new Error(`refusing to sync through a symlink: ${candidate}`);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return target;
}

export function countArchiveEntries(dir) {
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === ".DS_Store") continue;
    count += 1;
    if (entry.isDirectory()) {
      count += countArchiveEntries(path.join(dir, entry.name));
    }
  }
  return count;
}

/**
 * Replace a Drive file WITHOUT ever opening the old copy: write a hidden temp
 * file beside it with the source's mode and times, then rename it over.
 * rename(2) only unlinks the old inode, so a cloud-only placeholder is never
 * read. A crash leaves at most one hidden .tmp, which the next run's
 * rsync --delete removes (it is not in the source).
 */
function replaceWithoutReading(src, dest, srcStat = fs.statSync(src)) {
  const tmp = path.join(path.dirname(dest), `.${path.basename(dest)}.docs-scout-${process.pid}.tmp`);
  try {
    fs.copyFileSync(src, tmp);
    fs.chmodSync(tmp, srcStat.mode & 0o777);
    fs.utimesSync(tmp, srcStat.atime, srcStat.mtime);
    fs.renameSync(tmp, dest);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * Why this exists: Google Drive evicts mirror files to cloud-only placeholders
 * (`ls -lO` shows `compressed,dataless`; 461 of 464 were on 2026-09-30).
 * macOS's /usr/bin/rsync is openrsync, and its receiver mmap()s the EXISTING
 * destination file of anything it updates, --whole-file or not. A page fault
 * on a dataless file cannot fetch from the network, so mmap fails with EDEADLK
 * ("archive-manifest.json: mmap: Resource deadlock avoided") and the whole
 * rsync aborts. So every out-of-date file whose Drive copy already exists is
 * replaced here first, never reading the old copy. rsync then finds nothing
 * left to update but new files, deletions and directory metadata, and its
 * size+mtime quick check skips unchanged placeholders without opening them.
 * The quick check is safe: export-text writes a file (temp + rename, so a new
 * mtime) only when its content changed.
 */
export function replaceOutdatedDriveFiles(sourceDir, targetDir) {
  let replaced = 0;
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === ".DS_Store") continue;
    const src = path.join(sourceDir, entry.name);
    const dest = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      replaced += replaceOutdatedDriveFiles(src, dest);
      continue;
    }
    if (!entry.isFile()) continue;
    let destStat;
    try {
      destStat = fs.lstatSync(dest);
    } catch (err) {
      if (err?.code === "ENOENT" || err?.code === "ENOTDIR") continue; // new file: rsync creates it
      throw err;
    }
    if (!destStat.isFile()) continue;
    const srcStat = fs.statSync(src);
    const sameSecond = Math.floor(destStat.mtimeMs / 1000) === Math.floor(srcStat.mtimeMs / 1000);
    if (destStat.size === srcStat.size && sameSecond) continue;
    replaceWithoutReading(src, dest, srcStat);
    replaced += 1;
  }
  return replaced;
}

export async function syncArchiveToDrive({
  archiveRoot,
  tocFile,
  driveFolder,
  driveSubfolder = "Text Archive",
  cloudStorageRoot,
  rsync = "/usr/bin/rsync",
  execImpl = execFileCb,
  maxDelete = 50,
  acceptShrink = false,
  stateFile,
  log = () => {},
}) {
  const target = validateDriveTarget({ driveFolder, driveSubfolder, cloudStorageRoot });
  fs.mkdirSync(driveFolder, { recursive: true });
  fs.mkdirSync(target, { recursive: true });

  const resolvedArchiveRoot = path.resolve(archiveRoot);
  const entryCount = countArchiveEntries(resolvedArchiveRoot);
  if (entryCount === 0) {
    throw new Error(`refusing to sync empty source archive: ${resolvedArchiveRoot}`);
  }

  const resolvedStateFile = stateFile || path.join(path.dirname(tocFile), "data", "state", "drive-sync.json");
  let previousCount = 0;
  try {
    if (fs.existsSync(resolvedStateFile)) {
      const parsed = JSON.parse(fs.readFileSync(resolvedStateFile, "utf8"));
      previousCount = Number(parsed?.lastEntryCount) || 0;
    }
  } catch {
    previousCount = 0;
  }

  // A small drop (pages removed upstream) is allowed up to the same limit rsync
  // gets as --max-delete. The lower count becomes the floor once this run succeeds
  // (the state file is written below). A bigger drop needs acceptShrink, set on
  // purpose with --accept-drive-shrink. With no positive maxDelete, nothing is allowed.
  const allowedDrop = typeof maxDelete === "number" && maxDelete > 0 ? maxDelete : 0;
  const drop = previousCount - entryCount;
  if (previousCount > 0 && drop > 0 && !acceptShrink && drop > allowedDrop) {
    throw new Error(
      `refusing to sync: source entry count (${entryCount}) is below previous successful run count (${previousCount}) by ${drop}, ` +
        `more than the allowed ${allowedDrop}. If these removals are intended, run the refresh once with --accept-drive-shrink to accept the smaller count.`,
    );
  }
  if (previousCount > 0 && drop > 0) {
    log(`archive: source has ${drop} fewer entries than the last successful sync; the new count ${entryCount} becomes the floor`);
  }

  const replaced = replaceOutdatedDriveFiles(resolvedArchiveRoot, path.resolve(target));
  if (replaced) log(`archive: replaced ${replaced} out-of-date Drive file(s) without reading the old copies`);

  const source = `${resolvedArchiveRoot}${path.sep}`;
  const destination = `${path.resolve(target)}${path.sep}`;
  // No --ignore-times: it made rsync re-open every existing Drive file every
  // week, and nearly all of them are placeholders (see replaceOutdatedDriveFiles).
  const rsyncArgs = [
    "-a",
    "--whole-file",
    "--delete",
  ];
  // An accepted shrink is a deliberate one-off: rsync's own delete limit would
  // otherwise stop the very run that was meant to carry the removals across.
  if (!acceptShrink && typeof maxDelete === "number" && maxDelete > 0) {
    rsyncArgs.push(`--max-delete=${maxDelete}`);
  }
  rsyncArgs.push(
    "--exclude", ".git",
    "--exclude", ".DS_Store",
    source,
    destination,
  );

  const run = await execFileP(execImpl, rsync, rsyncArgs);
  if (run.error) throw new Error(`rsync failed: ${(run.stderr || run.error.message).trim().slice(0, 500)}`);
  replaceWithoutReading(tocFile, path.join(driveFolder, "ARCHIVE-TOC.md"));

  try {
    fs.mkdirSync(path.dirname(resolvedStateFile), { recursive: true });
    const tmp = `${resolvedStateFile}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, `${JSON.stringify({ lastEntryCount: entryCount, syncedAt: new Date().toISOString() }, null, 2)}\n`, "utf8");
    fs.renameSync(tmp, resolvedStateFile);
  } catch (err) {
    log(`archive: warning, failed to update drive-sync state file: ${err.message}`);
  }

  log(`archive: mirrored text to ${target}`);
  return { target, toc: path.join(driveFolder, "ARCHIVE-TOC.md"), entryCount, replaced };
}

export const _internal = { countArchiveEntries, execFileP, replaceWithoutReading };
