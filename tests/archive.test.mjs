import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { exportTextArchive } from "../archive/export-text.mjs";
import { buildToc } from "../archive/toc.mjs";
import { syncArchiveToDrive, validateDriveTarget } from "../archive/sync-drive.mjs";
import { verifyArchive } from "../archive/verify.mjs";
import { refreshTextArchive } from "../archive/refresh.mjs";

function temp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-archive-test-"));
}

function seedCorpus(dataDir, text = "# Hooks\n\nFirst copy.\n", fetchedAt = "2026-08-01T10:00:00.000Z") {
  const root = path.join(dataDir, "corpus", "claude-code");
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  fs.mkdirSync(path.join(root, "academy"), { recursive: true });
  fs.writeFileSync(path.join(root, "docs", "hooks.md"), text);
  fs.writeFileSync(path.join(root, "academy", "course.md"), "# Course\n\nLesson text.\n");
  fs.writeFileSync(
    path.join(root, "manifest.json"),
    JSON.stringify({
      pages: [
        { slug: "hooks", file: "docs/hooks.md", kind: "docs", title: "Hooks", url: "https://example.com/hooks", fetchedAt },
        { slug: "academy--course", file: "academy/course.md", kind: "academy", title: "Course", url: "https://academy.example/course", fetchedAt },
      ],
    }),
  );
}

const corpus = {
  id: "claude-code",
  label: "Claude Code",
  url: "https://example.com/llms.txt",
  academy: { url: "https://academy.example/" },
};

test("the exporter preserves docs, academy text and a course catalog with stable dates", () => {
  const root = temp();
  const dataDir = path.join(root, "data");
  const archiveRoot = path.join(root, "archive");
  seedCorpus(dataDir);
  const first = exportTextArchive({ dataDir, archiveRoot, corpora: [corpus], now: new Date("2026-08-03T10:00:00Z") });
  assert.equal(first.items, 3);
  assert.equal(fs.readFileSync(path.join(archiveRoot, "claude-code", "docs", "hooks.md"), "utf8"), "# Hooks\n\nFirst copy.\n");
  assert.match(fs.readFileSync(path.join(archiveRoot, "claude-code", "academy", "CATALOG.md"), "utf8"), /Course/);

  seedCorpus(dataDir, "# Hooks\n\nChanged source.\n", "2026-08-04T10:00:00.000Z");
  const second = exportTextArchive({ dataDir, archiveRoot, corpora: [corpus], now: new Date("2026-08-04T10:00:00Z") });
  const hooks = second.manifest.items.find((item) => item.repoPath.endsWith("docs/hooks.md"));
  assert.equal(hooks.capturedAt, "2026-08-01");
  assert.equal(hooks.updatedAt, "2026-08-04");
  assert.equal(fs.readFileSync(path.join(archiveRoot, hooks.repoPath), "utf8"), "# Hooks\n\nChanged source.\n");
});

test("stale cleanup removes only paths the prior manifest owned", () => {
  const root = temp();
  const dataDir = path.join(root, "data");
  const archiveRoot = path.join(root, "archive");
  seedCorpus(dataDir);
  exportTextArchive({ dataDir, archiveRoot, corpora: [corpus] });
  fs.writeFileSync(path.join(archiveRoot, "claude-code", "docs", "Anthony-note.md"), "keep me");
  const manifestFile = path.join(dataDir, "corpus", "claude-code", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile));
  manifest.pages = manifest.pages.filter((page) => page.kind !== "academy");
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  exportTextArchive({ dataDir, archiveRoot, corpora: [corpus] });
  assert.equal(fs.existsSync(path.join(archiveRoot, "claude-code", "academy", "academy--course.md")), false);
  assert.equal(fs.readFileSync(path.join(archiveRoot, "claude-code", "docs", "Anthony-note.md"), "utf8"), "keep me");
});

test("TOC, local archive and Drive mirror verify byte-for-byte", async () => {
  const root = temp();
  const dataDir = path.join(root, "data");
  const archiveRoot = path.join(root, "archive");
  const driveParent = path.join(root, "GoogleDrive-test", "My Drive");
  const driveFolder = path.join(driveParent, "Automation", "Docs Scout");
  fs.mkdirSync(path.dirname(driveFolder), { recursive: true });
  seedCorpus(dataDir);
  exportTextArchive({ dataDir, archiveRoot, corpora: [corpus] });
  const tocFile = path.join(root, "ARCHIVE-TOC.md");
  buildToc({ archiveRoot, outputFile: tocFile, repositoryWeb: "https://github.com/example/private", driveRelativeRoot: "My Drive/Automation/Docs Scout/Text Archive" });
  const fakeRsync = (cmd, args, opts, cb) => {
    const source = args.at(-2);
    const destination = args.at(-1);
    fs.cpSync(source, destination, { recursive: true });
    cb(null, "", "");
  };
  await syncArchiveToDrive({ archiveRoot, tocFile, driveFolder, driveSubfolder: "Text Archive", cloudStorageRoot: root, execImpl: fakeRsync });
  const result = verifyArchive({ archiveRoot, tocFile, repositoryWeb: "https://github.com/example/private", driveFolder, driveSubfolder: "Text Archive" });
  assert.deepEqual(result, { ok: true, checked: 3, failures: [] });

  fs.writeFileSync(path.join(driveFolder, "Text Archive", "claude-code", "docs", "hooks.md"), "tampered");
  const broken = verifyArchive({ archiveRoot, tocFile, repositoryWeb: "https://github.com/example/private", driveFolder, driveSubfolder: "Text Archive" });
  assert.equal(broken.ok, false);
  assert.match(broken.failures.join("\n"), /Drive hash mismatch/);
});

test("Drive sync refuses a broad or ambiguous target", () => {
  const root = temp();
  const driveFolder = path.join(root, "GoogleDrive-test", "My Drive", "Automation", "Docs Scout");
  fs.mkdirSync(path.dirname(driveFolder), { recursive: true });
  assert.throws(() => validateDriveTarget({ driveFolder, driveSubfolder: "..", cloudStorageRoot: root }), /unsafe/);
  assert.throws(() => validateDriveTarget({ driveFolder, driveSubfolder: "Other Archive", cloudStorageRoot: root }), /unsafe/);
  assert.equal(validateDriveTarget({ driveFolder, driveSubfolder: "Text Archive", cloudStorageRoot: root }), path.join(driveFolder, "Text Archive"));
  assert.equal(validateDriveTarget({ driveFolder: path.join(root, "GoogleDrive-test", "My Drive", "Docs Scout"), driveSubfolder: "Text Archive", cloudStorageRoot: root }), path.join(root, "GoogleDrive-test", "My Drive", "Docs Scout", "Text Archive"));
  const broad = path.join(root, "foo");
  fs.mkdirSync(path.dirname(broad), { recursive: true });
  assert.throws(() => validateDriveTarget({ driveFolder: broad, driveSubfolder: "Text Archive", cloudStorageRoot: root }), /refusing to sync outside/);

  const realTarget = path.join(root, "real-target");
  fs.mkdirSync(realTarget);
  fs.mkdirSync(driveFolder, { recursive: true });
  fs.symlinkSync(realTarget, path.join(driveFolder, "Text Archive"));
  assert.throws(() => validateDriveTarget({ driveFolder, driveSubfolder: "Text Archive", cloudStorageRoot: root }), /symlink/);
});

test("a changed docs page flows through the weekly refresh into the same archive file", async () => {
  const root = temp();
  const dataDir = path.join(root, "data");
  const archiveRoot = path.join(root, "archive");
  const projectRoot = path.join(root, "project");
  fs.mkdirSync(projectRoot, { recursive: true });
  let sourceText = "# Hooks\n\nVersion one has enough real text for the archive.\n";
  const config = {
    archive: { repository: archiveRoot, repositoryWeb: "https://github.com/example/archive", products: ["claude-code"], corpora: [corpus], driveSubfolder: "Text Archive" },
    output: { driveFolder: path.join(root, "GoogleDrive-test", "My Drive", "Automation", "Docs Scout") },
  };
  const pullFn = async () => {
    seedCorpus(dataDir, sourceText, "2026-08-03T10:00:00.000Z");
    return JSON.parse(fs.readFileSync(path.join(dataDir, "corpus", "claude-code", "manifest.json")));
  };
  const noopCommit = async () => ({ committed: false, pushed: false, nothingToCommit: true, error: null });
  const first = await refreshTextArchive({ config, dataDir, projectRoot, syncDrive: false, push: false, pullFn, commitFn: noopCommit });
  assert.equal(first.ok, true);
  assert.match(fs.readFileSync(path.join(projectRoot, "ARCHIVE-TOC.md"), "utf8"), /My Drive\/Automation\/Docs Scout\/Text Archive/);
  const archived = path.join(archiveRoot, "claude-code", "docs", "hooks.md");
  assert.match(fs.readFileSync(archived, "utf8"), /Version one/);

  sourceText = "# Hooks\n\nVersion two is the changed source page and must replace version one.\n";
  const second = await refreshTextArchive({ config, dataDir, projectRoot, syncDrive: false, push: false, pullFn, commitFn: noopCommit, now: new Date("2026-08-04T10:00:00Z") });
  assert.equal(second.ok, true);
  assert.match(fs.readFileSync(archived, "utf8"), /Version two/);
  assert.doesNotMatch(fs.readFileSync(archived, "utf8"), /Version one/);
});

test("the weekly refresh consumes at most one public video queue item", async () => {
  const root = temp();
  const dataDir = path.join(root, "data");
  const archiveRoot = path.join(root, "archive");
  const projectRoot = path.join(root, "project");
  fs.mkdirSync(projectRoot, { recursive: true });
  seedCorpus(dataDir);
  const config = {
    archive: {
      repository: archiveRoot,
      repositoryWeb: "https://github.com/example/archive",
      products: ["claude-code"],
      corpora: [corpus],
      driveSubfolder: "Text Archive",
      media: { enabled: true },
    },
    output: { driveFolder: path.join(root, "GoogleDrive-test", "My Drive", "Automation", "Docs Scout") },
  };
  let publicCalls = 0;
  const result = await refreshTextArchive({
    config,
    dataDir,
    projectRoot,
    pull: false,
    syncDrive: false,
    push: false,
    queueFn: () => ({ counts: { total: 2, manual: 0, public: 2 } }),
    watchFn: async () => ({ imported: 0, results: [] }),
    publicFn: async () => { publicCalls += 1; return { attempted: 1, ok: true, id: "one-public-item" }; },
    commitFn: async () => ({ committed: false, pushed: false, nothingToCommit: true, error: null }),
  });
  assert.equal(result.ok, true);
  assert.equal(publicCalls, 1);
  assert.equal(result.publicVideo.attempted, 1);
});

test("the weekly refresh skips public videos with a note when Video Transcriber is absent", async () => {
  const root = temp();
  const dataDir = path.join(root, "data");
  const projectRoot = path.join(root, "project");
  const companion = path.join(root, "video-transcriber", "companion");
  fs.mkdirSync(projectRoot, { recursive: true });
  seedCorpus(dataDir);
  const queueFile = path.join(dataDir, "video-queue", "queue.json");
  fs.mkdirSync(path.dirname(queueFile), { recursive: true });
  const before = JSON.stringify({ version: 1, items: [{ id: "waiting", mode: "public", status: "retry-wait", attempts: 2 }] });
  fs.writeFileSync(queueFile, before);
  let publicCalls = 0;
  let imports = 0;
  const notes = [];
  const run = () => refreshTextArchive({
    config: {
      archive: {
        repository: path.join(root, "archive"),
        repositoryWeb: "https://github.com/example/archive",
        products: ["claude-code"],
        corpora: [corpus],
        media: { enabled: true, companion },
      },
      output: { driveFolder: path.join(root, "GoogleDrive-test", "My Drive", "Automation", "Docs Scout") },
    },
    dataDir,
    projectRoot,
    pull: false,
    syncDrive: false,
    push: false,
    queueFn: () => ({ queueFile, queue: JSON.parse(before), counts: { total: 1, manual: 0, public: 1 } }),
    watchFn: async () => { imports += 1; return { imported: 0, results: [] }; },
    publicFn: async () => { publicCalls += 1; return { attempted: 1, ok: true, id: "waiting" }; },
    commitFn: async () => ({ committed: false, pushed: false, nothingToCommit: true, error: null }),
    log: (line) => notes.push(line),
  });

  const result = await run();
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.equal(publicCalls, 0);
  assert.equal(imports, 1, "finished videos dropped in by hand are still imported");
  assert.equal(result.publicVideo.skipped, true);
  assert.equal(notes.filter((line) => line.includes("public videos skipped")).length, 1);
  assert.equal(fs.readFileSync(queueFile, "utf8"), before, "the queue is untouched");
  assert.ok(result.exported, "the text archive is still written");

  fs.mkdirSync(companion, { recursive: true });
  await run();
  assert.equal(publicCalls, 1, "with the tool back, videos resume");
});

test("syncArchiveToDrive passes --whole-file and --max-delete but NOT --ignore-times in rsync argument list", async () => {
  const root = temp();
  const archiveRoot = path.join(root, "archive");
  const driveParent = path.join(root, "GoogleDrive-test", "My Drive");
  const driveFolder = path.join(driveParent, "Docs Scout");
  fs.mkdirSync(driveParent, { recursive: true });
  fs.mkdirSync(path.join(archiveRoot, "docs"), { recursive: true });
  fs.writeFileSync(path.join(archiveRoot, "docs", "file1.md"), "hello");
  const tocFile = path.join(root, "ARCHIVE-TOC.md");
  fs.writeFileSync(tocFile, "# TOC");

  let capturedArgs = null;
  const mockExec = (cmd, args, opts, cb) => {
    capturedArgs = args;
    cb(null, "", "");
  };

  await syncArchiveToDrive({
    archiveRoot,
    tocFile,
    driveFolder,
    driveSubfolder: "Text Archive",
    cloudStorageRoot: root,
    execImpl: mockExec,
  });

  assert.equal(Array.isArray(capturedArgs), true);
  assert.equal(capturedArgs.includes("--whole-file"), true);
  // --ignore-times made rsync open every existing Drive file, and openrsync
  // mmap()s them; on a cloud-only placeholder that is EDEADLK.
  assert.equal(capturedArgs.includes("--ignore-times"), false);
  assert.equal(capturedArgs.includes("--delete"), true);
  assert.equal(capturedArgs.some((arg) => arg.startsWith("--max-delete=")), true);
});

test("syncArchiveToDrive replaces out-of-date Drive files by temp+rename before rsync, and leaves current ones untouched", async () => {
  const root = temp();
  const archiveRoot = path.join(root, "archive");
  const driveParent = path.join(root, "GoogleDrive-test", "My Drive");
  const driveFolder = path.join(driveParent, "Automation", "Docs Scout");
  const target = path.join(driveFolder, "Text Archive");
  fs.mkdirSync(path.join(archiveRoot, "docs"), { recursive: true });
  fs.mkdirSync(path.join(archiveRoot, ".git"), { recursive: true });
  fs.mkdirSync(path.join(target, "docs"), { recursive: true });
  const old = new Date("2026-09-06T15:51:00Z");
  const fresh = new Date("2026-09-27T16:02:00Z");

  // Changed since the last mirror: different size and mtime.
  fs.writeFileSync(path.join(archiveRoot, "archive-manifest.json"), '{"items":[1,2,3]}\n');
  fs.utimesSync(path.join(archiveRoot, "archive-manifest.json"), fresh, fresh);
  fs.writeFileSync(path.join(target, "archive-manifest.json"), '{"items":[1]}\n');
  fs.utimesSync(path.join(target, "archive-manifest.json"), old, old);
  const oldInode = fs.statSync(path.join(target, "archive-manifest.json")).ino;
  // Unchanged: same size and same second.
  fs.writeFileSync(path.join(archiveRoot, "docs", "same.md"), "same");
  fs.utimesSync(path.join(archiveRoot, "docs", "same.md"), old, old);
  fs.writeFileSync(path.join(target, "docs", "same.md"), "SAME"); // same size; content must be left alone
  fs.utimesSync(path.join(target, "docs", "same.md"), old, old);
  const sameInode = fs.statSync(path.join(target, "docs", "same.md")).ino;
  // New file: left for rsync. .git: never touched.
  fs.writeFileSync(path.join(archiveRoot, "docs", "new.md"), "new");
  fs.writeFileSync(path.join(archiveRoot, ".git", "HEAD"), "ref");
  const tocFile = path.join(root, "ARCHIVE-TOC.md");
  fs.writeFileSync(tocFile, "# TOC");

  let sawAtRsync = null;
  const logs = [];
  const result = await syncArchiveToDrive({
    archiveRoot,
    tocFile,
    driveFolder,
    driveSubfolder: "Text Archive",
    cloudStorageRoot: root,
    stateFile: path.join(root, "drive-sync.json"),
    execImpl: (cmd, args, opts, cb) => {
      sawAtRsync = fs.readFileSync(path.join(target, "archive-manifest.json"), "utf8");
      cb(null, "", "");
    },
    log: (m) => logs.push(m),
  });

  assert.equal(result.replaced, 1);
  assert.equal(sawAtRsync, '{"items":[1,2,3]}\n', "the changed file is replaced before rsync runs");
  const replacedStat = fs.statSync(path.join(target, "archive-manifest.json"));
  assert.notEqual(replacedStat.ino, oldInode, "replaced by rename, not rewritten in place");
  assert.equal(Math.floor(replacedStat.mtimeMs / 1000), Math.floor(fresh.getTime() / 1000), "source mtime carried so rsync's quick check then skips it");
  assert.equal(fs.readFileSync(path.join(target, "docs", "same.md"), "utf8"), "SAME");
  assert.equal(fs.statSync(path.join(target, "docs", "same.md")).ino, sameInode);
  assert.equal(fs.existsSync(path.join(target, "docs", "new.md")), false, "new files are rsync's job");
  assert.equal(fs.existsSync(path.join(target, ".git")), false);
  assert.deepEqual(fs.readdirSync(target).filter((n) => n.endsWith(".tmp")), []);
  assert.equal(fs.readFileSync(path.join(driveFolder, "ARCHIVE-TOC.md"), "utf8"), "# TOC");
  assert.ok(logs.some((l) => l.includes("replaced 1 out-of-date Drive file")));
});

test("syncArchiveToDrive refuses to sync an empty archive or an archive below previous entry count", async () => {
  const root = temp();
  const archiveRoot = path.join(root, "archive");
  const driveParent = path.join(root, "GoogleDrive-test", "My Drive");
  const driveFolder = path.join(driveParent, "Docs Scout");
  fs.mkdirSync(driveParent, { recursive: true });
  fs.mkdirSync(archiveRoot, { recursive: true });
  const tocFile = path.join(root, "ARCHIVE-TOC.md");
  fs.writeFileSync(tocFile, "# TOC");

  // Empty archive must be refused
  await assert.rejects(
    syncArchiveToDrive({
      archiveRoot,
      tocFile,
      driveFolder,
      driveSubfolder: "Text Archive",
      cloudStorageRoot: root,
      execImpl: (cmd, args, opts, cb) => cb(null, "", ""),
    }),
    /refusing to sync empty source archive/,
  );

  // Add 3 files
  fs.mkdirSync(path.join(archiveRoot, "docs"), { recursive: true });
  fs.writeFileSync(path.join(archiveRoot, "docs", "f1.md"), "1");
  fs.writeFileSync(path.join(archiveRoot, "docs", "f2.md"), "2");
  fs.writeFileSync(path.join(archiveRoot, "docs", "f3.md"), "3");

  const stateFile = path.join(root, "drive-sync.json");
  await syncArchiveToDrive({
    archiveRoot,
    tocFile,
    driveFolder,
    driveSubfolder: "Text Archive",
    cloudStorageRoot: root,
    stateFile,
    execImpl: (cmd, args, opts, cb) => cb(null, "", ""),
  });

  const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  assert.equal(state.lastEntryCount > 0, true);

  // Now delete files so entry count drops below previous
  fs.unlinkSync(path.join(archiveRoot, "docs", "f1.md"));
  fs.unlinkSync(path.join(archiveRoot, "docs", "f2.md"));
  fs.unlinkSync(path.join(archiveRoot, "docs", "f3.md"));
  fs.rmdirSync(path.join(archiveRoot, "docs"));
  fs.writeFileSync(path.join(archiveRoot, "only-one.md"), "one");

  // The drop is 3 entries; with maxDelete 2 that is larger than allowed, so it is still refused.
  await assert.rejects(
    syncArchiveToDrive({
      archiveRoot,
      tocFile,
      driveFolder,
      driveSubfolder: "Text Archive",
      cloudStorageRoot: root,
      stateFile,
      maxDelete: 2,
      execImpl: (cmd, args, opts, cb) => cb(null, "", ""),
    }),
    /below previous successful run count/,
  );
});

test("syncArchiveToDrive survives an unparseable state file without crashing", async () => {
  const root = temp();
  const archiveRoot = path.join(root, "archive");
  const driveParent = path.join(root, "GoogleDrive-test", "My Drive");
  const driveFolder = path.join(driveParent, "Docs Scout");
  fs.mkdirSync(driveParent, { recursive: true });
  fs.mkdirSync(path.join(archiveRoot, "docs"), { recursive: true });
  fs.writeFileSync(path.join(archiveRoot, "docs", "file.md"), "content");
  const tocFile = path.join(root, "ARCHIVE-TOC.md");
  fs.writeFileSync(tocFile, "# TOC");

  const stateFile = path.join(root, "drive-sync.json");
  fs.writeFileSync(stateFile, "CORRUPT NON-JSON {{{");

  const result = await syncArchiveToDrive({
    archiveRoot,
    tocFile,
    driveFolder,
    driveSubfolder: "Text Archive",
    cloudStorageRoot: root,
    stateFile,
    execImpl: (cmd, args, opts, cb) => cb(null, "", ""),
  });
  assert.equal(result.entryCount > 0, true);
});

test("a single long-standing terminal video stays quiet and does not make refreshTextArchive ok:false", async () => {
  const root = temp();
  const dataDir = path.join(root, "data");
  const archiveRoot = path.join(root, "archive");
  const projectRoot = path.join(root, "project");
  fs.mkdirSync(projectRoot, { recursive: true });
  seedCorpus(dataDir);
  const config = {
    archive: {
      repository: archiveRoot,
      repositoryWeb: "https://github.com/example/archive",
      products: ["claude-code"],
      corpora: [corpus],
      driveSubfolder: "Text Archive",
      media: { enabled: true },
    },
    output: { driveFolder: path.join(root, "GoogleDrive-test", "My Drive", "Automation", "Docs Scout") },
  };

  // Seed video queue with 1 long-standing needs-review item
  const qDir = path.join(dataDir, "video-queue");
  fs.mkdirSync(qDir, { recursive: true });
  fs.writeFileSync(
    path.join(qDir, "queue.json"),
    JSON.stringify({
      version: 1,
      items: [
        {
          id: "long-standing-terminal-1",
          mode: "public",
          status: "needs-review",
          attempts: 4,
          lastError: "unrecoverable source error",
        },
      ],
    }),
  );

  const result = await refreshTextArchive({
    config,
    dataDir,
    projectRoot,
    pull: false,
    syncDrive: false,
    push: false,
    queueFn: () => ({
      queueFile: path.join(qDir, "queue.json"),
      queue: JSON.parse(fs.readFileSync(path.join(qDir, "queue.json"), "utf8")),
      counts: { total: 1, manual: 0, public: 1 },
    }),
    watchFn: async () => ({ imported: 0, results: [] }),
    publicFn: async () => ({ attempted: 0, ok: true, reason: "no eligible public video" }),
    commitFn: async () => ({ committed: false, pushed: false, nothingToCommit: true, error: null }),
  });

  assert.equal(result.ok, true);
  assert.equal(result.terminalVideos, 1);
  assert.equal(result.errors.length, 0);
});

test("refreshTextArchive reports ok:false when terminal video count increases or exceeds 1", async () => {
  const root = temp();
  const dataDir = path.join(root, "data");
  const archiveRoot = path.join(root, "archive");
  const projectRoot = path.join(root, "project");
  fs.mkdirSync(projectRoot, { recursive: true });
  seedCorpus(dataDir);
  const config = {
    archive: {
      repository: archiveRoot,
      repositoryWeb: "https://github.com/example/archive",
      products: ["claude-code"],
      corpora: [corpus],
      driveSubfolder: "Text Archive",
      media: { enabled: true },
    },
    output: { driveFolder: path.join(root, "GoogleDrive-test", "My Drive", "Automation", "Docs Scout") },
  };

  const qDir = path.join(dataDir, "video-queue");
  fs.mkdirSync(qDir, { recursive: true });
  const queueFile = path.join(qDir, "queue.json");

  // Case A: terminal items increase from 0 to 1 during the run
  fs.writeFileSync(
    queueFile,
    JSON.stringify({
      version: 1,
      items: [{ id: "item-fails-to-terminal", mode: "public", status: "queued", attempts: 3 }],
    }),
  );

  const resultIncrease = await refreshTextArchive({
    config,
    dataDir,
    projectRoot,
    pull: false,
    syncDrive: false,
    push: false,
    queueFn: () => ({
      queueFile,
      queue: JSON.parse(fs.readFileSync(queueFile, "utf8")),
      counts: { total: 1, manual: 0, public: 1 },
    }),
    watchFn: async () => ({ imported: 0, results: [] }),
    publicFn: async () => {
      // Transition item to needs-review
      fs.writeFileSync(
        queueFile,
        JSON.stringify({
          version: 1,
          items: [{ id: "item-fails-to-terminal", mode: "public", status: "needs-review", attempts: 4, lastError: "boom" }],
        }),
      );
      return { attempted: 1, ok: false, id: "item-fails-to-terminal", error: "boom", terminal: true };
    },
    commitFn: async () => ({ committed: false, pushed: false, nothingToCommit: true, error: null }),
  });

  assert.equal(resultIncrease.ok, false);
  assert.equal(resultIncrease.terminalVideos, 1);
  assert.match(resultIncrease.errors.join("; "), /terminal items increased/);

  // Case B: more than one item is terminal (spreading failure)
  fs.writeFileSync(
    queueFile,
    JSON.stringify({
      version: 1,
      items: [
        { id: "term-1", mode: "public", status: "needs-review", attempts: 4 },
        { id: "term-2", mode: "public", status: "needs-review", attempts: 4 },
      ],
    }),
  );

  const resultMultiple = await refreshTextArchive({
    config,
    dataDir,
    projectRoot,
    pull: false,
    syncDrive: false,
    push: false,
    queueFn: () => ({
      queueFile,
      queue: JSON.parse(fs.readFileSync(queueFile, "utf8")),
      counts: { total: 2, manual: 0, public: 2 },
    }),
    watchFn: async () => ({ imported: 0, results: [] }),
    publicFn: async () => ({ attempted: 0, ok: true, reason: "no eligible public video" }),
    commitFn: async () => ({ committed: false, pushed: false, nothingToCommit: true, error: null }),
  });

  assert.equal(resultMultiple.ok, false);
  assert.equal(resultMultiple.terminalVideos, 2);
  assert.match(resultMultiple.errors.join("; "), /2 items need review/);
});

test("allowlist files do not contain em dash or en dash characters", () => {
  const allowlist = [
    "archive/sync-drive.mjs",
    "archive/refresh.mjs",
    "archive/videos.mjs",
    "archive/media.mjs",
    "writer/weekly.mjs",
    "tests/archive.test.mjs",
    "tests/media.test.mjs",
    "docs/HANDOFF.md",
  ];
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (const rel of allowlist) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, "utf8");
    const hasEmDash = content.includes("\u2014");
    const hasEnDash = content.includes("\u2013");
    assert.equal(hasEmDash, false, `${rel} contains em dash (U+2014)`);
    assert.equal(hasEnDash, false, `${rel} contains en dash (U+2013)`);
  }
});

// --- Drive floor: small drops are allowed, larger drops need an explicit override ---

function driveShrinkFixture() {
  const root = temp();
  const archiveRoot = path.join(root, "archive");
  const driveParent = path.join(root, "GoogleDrive-test", "My Drive");
  const driveFolder = path.join(driveParent, "Docs Scout");
  fs.mkdirSync(driveParent, { recursive: true });
  const tocFile = path.join(root, "ARCHIVE-TOC.md");
  fs.writeFileSync(tocFile, "# TOC");
  const stateFile = path.join(root, "drive-sync.json");
  const setFiles = (names) => {
    fs.rmSync(archiveRoot, { recursive: true, force: true });
    fs.mkdirSync(archiveRoot, { recursive: true });
    for (const name of names) fs.writeFileSync(path.join(archiveRoot, name), name);
  };
  const sync = (extra = {}) =>
    syncArchiveToDrive({
      archiveRoot,
      tocFile,
      driveFolder,
      driveSubfolder: "Text Archive",
      cloudStorageRoot: root,
      stateFile,
      execImpl: (cmd, args, opts, cb) => cb(null, "", ""),
      ...extra,
    });
  const floor = () => JSON.parse(fs.readFileSync(stateFile, "utf8")).lastEntryCount;
  return { setFiles, sync, floor };
}

test("a small drop (within maxDelete) is allowed and the new count becomes the floor", async () => {
  const fx = driveShrinkFixture();
  fx.setFiles(["a.md", "b.md", "c.md", "d.md", "e.md"]);
  await fx.sync();
  assert.equal(fx.floor(), 5);

  fx.setFiles(["a.md", "b.md", "c.md"]);
  const result = await fx.sync();
  assert.equal(result.entryCount, 3);
  assert.equal(fx.floor(), 3, "the smaller count is now the floor");

  // Once the floor has moved down, the next run at the same size is fine too.
  await fx.sync();
  assert.equal(fx.floor(), 3);
});

test("a drop larger than maxDelete is refused, with the way to accept it on purpose", async () => {
  const fx = driveShrinkFixture();
  fx.setFiles(["a.md", "b.md", "c.md", "d.md", "e.md"]);
  await fx.sync();

  fx.setFiles(["a.md", "b.md"]);
  await assert.rejects(fx.sync({ maxDelete: 2 }), (err) => {
    assert.match(err.message, /below previous successful run count \(5\) by 3, more than the allowed 2/);
    assert.match(err.message, /--accept-drive-shrink/);
    return true;
  });
  assert.equal(fx.floor(), 5, "a refused run leaves the floor where it was");
});

test("acceptShrink allows a drop larger than maxDelete, once, and sets the new floor", async () => {
  const fx = driveShrinkFixture();
  fx.setFiles(["a.md", "b.md", "c.md", "d.md", "e.md"]);
  await fx.sync();

  fx.setFiles(["a.md", "b.md"]);
  const result = await fx.sync({ maxDelete: 2, acceptShrink: true });
  assert.equal(result.entryCount, 2);
  assert.equal(fx.floor(), 2);
});

test("an empty source is still refused, even with acceptShrink", async () => {
  const fx = driveShrinkFixture();
  fx.setFiles(["a.md", "b.md", "c.md"]);
  await fx.sync();

  fx.setFiles([]);
  await assert.rejects(fx.sync({ acceptShrink: true }), /refusing to sync empty source archive/);
  await assert.rejects(fx.sync(), /refusing to sync empty source archive/);
  assert.equal(fx.floor(), 3);
});

test("refreshTextArchive hands the GitHub slug of repositoryWeb to the commit as expectRemote", async () => {
  const root = temp();
  const archiveRoot = path.join(root, "archive");
  fs.mkdirSync(archiveRoot, { recursive: true });
  const tocFile = path.join(root, "ARCHIVE-TOC.md");
  fs.writeFileSync(tocFile, "# TOC");
  const config = {
    archive: { repository: archiveRoot, repositoryWeb: "https://github.com/Example/Archive", products: ["claude-code"], corpora: [corpus], driveSubfolder: "Text Archive" },
    output: { driveFolder: path.join(root, "GoogleDrive-test", "My Drive", "Automation", "Docs Scout") },
  };
  const seen = {};
  const result = await refreshTextArchive({
    config,
    dataDir: path.join(root, "data"),
    projectRoot: root,
    pull: false,
    syncDrive: false,
    push: false,
    exportFn: () => ({ items: 0 }),
    tocFn: () => ({ file: tocFile }),
    commitFn: async (args) => { seen.commit = args; return { committed: false, pushed: false, nothingToCommit: true, error: null }; },
  });
  assert.equal(seen.commit.expectRemote, "example/archive");
  assert.equal(result.ok, true);
});

test("a repositoryWeb that is not a GitHub repo stops the refresh before anything is committed", async () => {
  let committed = false;
  const result = await refreshTextArchive({
    config: { archive: { repository: "/tmp/none", repositoryWeb: "https://example.com/archive", products: ["claude-code"], corpora: [corpus] } },
    pull: false,
    syncDrive: false,
    push: false,
    commitFn: async () => { committed = true; return {}; },
  });
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /archive remote check failed/);
  assert.equal(committed, false);
});
