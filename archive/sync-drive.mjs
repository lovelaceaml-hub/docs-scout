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
  const myDrive = path.dirname(resolvedFolder);
  const googleMount = path.dirname(myDrive);
  const withinCloudStorage = path.relative(resolvedCloudStorage, resolvedFolder);
  if (
    withinCloudStorage.startsWith("..") ||
    path.isAbsolute(withinCloudStorage) ||
    path.basename(resolvedFolder) !== "Docs Scout" ||
    path.basename(myDrive) !== "My Drive" ||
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
  for (const candidate of [resolvedCloudStorage, googleMount, myDrive, resolvedFolder, target]) {
    try {
      if (fs.lstatSync(candidate).isSymbolicLink()) throw new Error(`refusing to sync through a symlink: ${candidate}`);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return target;
}

export async function syncArchiveToDrive({
  archiveRoot,
  tocFile,
  driveFolder,
  driveSubfolder = "Text Archive",
  cloudStorageRoot,
  rsync = "/usr/bin/rsync",
  execImpl = execFileCb,
  log = () => {},
}) {
  const target = validateDriveTarget({ driveFolder, driveSubfolder, cloudStorageRoot });
  fs.mkdirSync(driveFolder, { recursive: true });
  fs.mkdirSync(target, { recursive: true });
  const source = `${path.resolve(archiveRoot)}${path.sep}`;
  const destination = `${path.resolve(target)}${path.sep}`;
  const run = await execFileP(execImpl, rsync, [
    "-a",
    "--delete",
    "--exclude", ".git",
    "--exclude", ".DS_Store",
    source,
    destination,
  ]);
  if (run.error) throw new Error(`rsync failed: ${(run.stderr || run.error.message).trim().slice(0, 500)}`);
  fs.copyFileSync(tocFile, path.join(driveFolder, "ARCHIVE-TOC.md"));
  log(`archive: mirrored text to ${target}`);
  return { target, toc: path.join(driveFolder, "ARCHIVE-TOC.md") };
}

export const _internal = { execFileP };
