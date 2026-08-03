import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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
  const driveFolder = path.join(driveParent, "Docs Scout");
  fs.mkdirSync(driveParent, { recursive: true });
  seedCorpus(dataDir);
  exportTextArchive({ dataDir, archiveRoot, corpora: [corpus] });
  const tocFile = path.join(root, "ARCHIVE-TOC.md");
  buildToc({ archiveRoot, outputFile: tocFile, repositoryWeb: "https://github.com/example/private", driveRelativeRoot: "My Drive/Docs Scout/Text Archive" });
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
  const driveFolder = path.join(root, "GoogleDrive-test", "My Drive", "Docs Scout");
  fs.mkdirSync(path.dirname(driveFolder), { recursive: true });
  assert.throws(() => validateDriveTarget({ driveFolder, driveSubfolder: "..", cloudStorageRoot: root }), /unsafe/);
  assert.throws(() => validateDriveTarget({ driveFolder, driveSubfolder: "Other Archive", cloudStorageRoot: root }), /unsafe/);
  assert.equal(validateDriveTarget({ driveFolder, driveSubfolder: "Text Archive", cloudStorageRoot: root }), path.join(driveFolder, "Text Archive"));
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
    output: { driveFolder: path.join(root, "drive") },
  };
  const pullFn = async () => {
    seedCorpus(dataDir, sourceText, "2026-08-03T10:00:00.000Z");
    return JSON.parse(fs.readFileSync(path.join(dataDir, "corpus", "claude-code", "manifest.json")));
  };
  const noopCommit = async () => ({ committed: false, pushed: false, nothingToCommit: true, error: null });
  const first = await refreshTextArchive({ config, dataDir, projectRoot, syncDrive: false, push: false, pullFn, commitFn: noopCommit });
  assert.equal(first.ok, true);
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
    output: { driveFolder: path.join(root, "drive") },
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
