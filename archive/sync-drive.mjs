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

export async function syncArchiveToDrive({
  archiveRoot,
  tocFile,
  driveFolder,
  driveSubfolder = "Text Archive",
  cloudStorageRoot,
  rsync = "/usr/bin/rsync",
  execImpl = execFileCb,
  maxDelete = 50,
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

  if (previousCount > 0 && entryCount < previousCount) {
    throw new Error(`refusing to sync: source entry count (${entryCount}) is below previous successful run count (${previousCount})`);
  }

  const source = `${resolvedArchiveRoot}${path.sep}`;
  const destination = `${path.resolve(target)}${path.sep}`;
  const rsyncArgs = [
    "-a",
    "--whole-file",
    "--ignore-times",
    "--delete",
  ];
  if (typeof maxDelete === "number" && maxDelete > 0) {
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
  fs.copyFileSync(tocFile, path.join(driveFolder, "ARCHIVE-TOC.md"));

  try {
    fs.mkdirSync(path.dirname(resolvedStateFile), { recursive: true });
    const tmp = `${resolvedStateFile}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, `${JSON.stringify({ lastEntryCount: entryCount, syncedAt: new Date().toISOString() }, null, 2)}\n`, "utf8");
    fs.renameSync(tmp, resolvedStateFile);
  } catch (err) {
    log(`archive: warning, failed to update drive-sync state file: ${err.message}`);
  }

  log(`archive: mirrored text to ${target}`);
  return { target, toc: path.join(driveFolder, "ARCHIVE-TOC.md"), entryCount };
}

export const _internal = { countArchiveEntries, execFileP };
