#!/usr/bin/env node
/** Weekly full-text refresh: pull -> export -> TOC -> Drive -> private GitHub. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pullCorpus } from "./pull-docs.mjs";
import { exportTextArchive } from "./export-text.mjs";
import { buildToc } from "./toc.mjs";
import { syncArchiveToDrive } from "./sync-drive.mjs";
import { driveRootRelative, migrateArchiveManifestDrivePaths } from "./media.mjs";
import { consumePublicQueue, importWatchFolder, isTerminalStatus, refreshQueue } from "./videos.mjs";
import { commitAndPush, githubSlug } from "../writer/lib/gitCommit.mjs";
import { loadConfig as loadProjectConfig } from "../collector/lib/config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function refreshTextArchive({
  config,
  dataDir = path.join(ROOT, "data"),
  projectRoot = ROOT,
  pull = true,
  syncDrive = true,
  push = true,
  pullFn = pullCorpus,
  exportFn = exportTextArchive,
  tocFn = buildToc,
  driveFn = syncArchiveToDrive,
  commitFn = commitAndPush,
  queueFn = refreshQueue,
  watchFn = importWatchFolder,
  publicFn = consumePublicQueue,
  now = new Date(),
  acceptDriveShrink = false,
  log = () => {},
} = {}) {
  const archiveCfg = config.archive || {};
  // The cloud profile sets archive.syncDrive to false: GitHub is the archive copy there.
  if (archiveCfg.syncDrive === false) syncDrive = false;
  const selected = new Set(archiveCfg.products || []);
  const corpora = (archiveCfg.corpora || []).filter((corpus) => selected.has(corpus.id));
  if (!archiveCfg.repository || !archiveCfg.repositoryWeb || corpora.length === 0) {
    return { ok: false, errors: ["archive repository/products are not configured"] };
  }
  // Only commit and push to the repo this config names; refuse if the folder is a different checkout.
  const expectRemote = githubSlug(archiveCfg.repositoryWeb);
  if (!expectRemote) {
    return { ok: false, errors: ["archive remote check failed: repositoryWeb is not a GitHub repository URL"] };
  }
  const errors = [];
  const pulls = [];
  if (pull) {
    for (const corpus of corpora) {
      try {
        pulls.push(await pullFn({ corpus, http: config.http, dataDir, force: true, log }));
      } catch (err) {
        errors.push(`${corpus.id} pull failed: ${err.message}`);
        log(`archive: ${errors.at(-1)}: keeping the last complete local copy`);
      }
    }
  }

  let videoQueue = null;
  let watchImport = null;
  let publicVideo = null;
  let terminalBefore = 0;
  let terminalAfter = 0;
  if (archiveCfg.media?.enabled) {
    try {
      videoQueue = queueFn({ config, dataDir, now });
      terminalBefore = (videoQueue?.queue?.items || []).filter(isTerminalStatus).length;
      watchImport = await watchFn({ config, dataDir, refreshIndexes: false, log });
      const importFailures = (watchImport.results || []).filter((row) => !row.ok);
      if (importFailures.length) errors.push(`${importFailures.length} manual video import(s) need attention`);
      // One public item at most. Heavy download/transcription work therefore
      // cannot turn the weekly archive refresh into an unbounded batch.
      const tool = archiveCfg.media.companion;
      if (tool && !fs.existsSync(tool)) {
        // Retired in December 2026. Checked before any download, so the queue
        // stays as it is and the rest of the weekly run can succeed.
        publicVideo = { attempted: 0, ok: true, skipped: true, reason: "Video Transcriber is not on this machine" };
        log(`archive: public videos skipped: ${publicVideo.reason}`);
      } else {
        publicVideo = await publicFn({ config, dataDir, now, log });
      }

      try {
        const queueFile = videoQueue?.queueFile || path.join(dataDir, "video-queue", "queue.json");
        if (fs.existsSync(queueFile)) {
          const latestQueue = JSON.parse(fs.readFileSync(queueFile, "utf8"));
          terminalAfter = (latestQueue.items || []).filter(isTerminalStatus).length;
        } else {
          terminalAfter = terminalBefore;
        }
      } catch {
        terminalAfter = terminalBefore;
      }

      const terminalIncreased = terminalAfter > terminalBefore;
      if (terminalIncreased) {
        errors.push(`video queue: terminal items increased from ${terminalBefore} to ${terminalAfter}`);
      } else if (terminalAfter > 1) {
        errors.push(`video queue: ${terminalAfter} items need review`);
      } else if (publicVideo && !publicVideo.ok) {
        errors.push(`public video ${publicVideo.id} needs retry: ${publicVideo.error}`);
      }
      log(`archive: video queue ${videoQueue.counts.total} item(s); ${watchImport.imported} manual import(s); ${publicVideo.attempted} public attempt; ${terminalAfter} terminal`);
    } catch (err) {
      errors.push(`video queue/import failed: ${err.message}`);
    }
  }

  let exported;
  let toc;
  let drive = null;
  let commit = null;
  try {
    exported = exportFn({ dataDir, archiveRoot: archiveCfg.repository, corpora, now, log });
    if (syncDrive) {
      const migration = migrateArchiveManifestDrivePaths({ archiveRoot: archiveCfg.repository, driveFolder: config.output.driveFolder });
      if (migration.changedPaths) log(`archive: migrated ${migration.changedPaths} Drive path(s) in ${migration.changedRows} manifest row(s); backup ${migration.backupFile}`);
    }
    toc = tocFn({
      archiveRoot: archiveCfg.repository,
      outputFile: path.join(projectRoot, "ARCHIVE-TOC.md"),
      repositoryWeb: archiveCfg.repositoryWeb,
      driveRelativeRoot: `${driveRootRelative(config.output.driveFolder)}/${archiveCfg.driveSubfolder || "Text Archive"}`,
      log,
    });
    if (syncDrive) {
      drive = await driveFn({
        archiveRoot: archiveCfg.repository,
        tocFile: toc.file,
        driveFolder: config.output?.driveFolder,
        driveSubfolder: archiveCfg.driveSubfolder || "Text Archive",
        stateFile: path.join(dataDir, "state", "drive-sync.json"),
        maxDelete: archiveCfg.maxDelete ?? 50,
        acceptShrink: acceptDriveShrink,
        log,
      });
    }
    commit = await commitFn({
      cwd: archiveCfg.repository,
      paths: [...corpora.map((c) => c.id), "README.md", "archive-manifest.json"],
      message: `Refresh text archive: ${new Date(now).toISOString().slice(0, 10)}`,
      push,
      expectRemote,
      log,
    });
    if (commit.error) errors.push(commit.error);
  } catch (err) {
    errors.push(err.message);
  }
  return { ok: errors.length === 0, errors, pulls, videoQueue, watchImport, publicVideo, terminalVideos: terminalAfter, exported, toc, drive, commit };
}

async function main(argv) {
  const config = loadProjectConfig({ root: ROOT });
  const pull = !argv.includes("--no-pull");
  const syncDrive = !argv.includes("--skip-drive");
  const push = !argv.includes("--no-push");
  // Explicit, one-off acceptance of a larger-than-allowed drop in the Drive mirror count.
  const acceptDriveShrink = argv.includes("--accept-drive-shrink");
  const result = await refreshTextArchive({ config, pull, syncDrive, push, acceptDriveShrink, log: (m) => process.stderr.write(`${m}\n`) });
  process.stdout.write(`${JSON.stringify({ ok: result.ok, errors: result.errors, items: result.exported?.items || 0, drive: result.drive?.target || null, commit: result.commit, terminalVideos: result.terminalVideos })}\n`);
  return result.ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
