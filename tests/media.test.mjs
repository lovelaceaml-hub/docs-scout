import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { exportTextArchive } from "../archive/export-text.mjs";
import { assertSafeMediaPath, slug, upsertArtifact, validateMediaRoot } from "../archive/media.mjs";
import { buildToc, renderToc } from "../archive/toc.mjs";
import { assessReadability, renderTranscript, transcriptMetadata, transcribeMedia } from "../archive/transcribe.mjs";
import { ocrImage } from "../archive/ocr.mjs";
import { consumePublicQueue, downloadQueueItem, enumerateCandidates, importWatchFolder, refreshQueue, retryQueueItem, _internal as videoInternal } from "../archive/videos.mjs";
import { verifyArchive } from "../archive/verify.mjs";

function temp() { return fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-media-test-")); }

function setup() {
  const root = temp();
  const driveFolder = path.join(root, "GoogleDrive-test", "My Drive", "Docs Scout");
  const archiveRoot = path.join(root, "archive");
  const dataDir = path.join(root, "data");
  fs.mkdirSync(driveFolder, { recursive: true });
  fs.mkdirSync(archiveRoot, { recursive: true });
  fs.writeFileSync(path.join(archiveRoot, "archive-manifest.json"), JSON.stringify({ version: 2, products: ["claude-code", "codex", "supabase"], items: [] }));
  const config = {
    output: { driveFolder },
    archive: {
      repository: archiveRoot,
      repositoryWeb: "https://github.com/example/private",
      driveSubfolder: "Text Archive",
      media: { enabled: true, mediaSubfolder: "Media", manualInbox: "Manual Inbox", ytDlp: "/usr/bin/true" },
    },
  };
  return { root, driveFolder, archiveRoot, dataDir, config };
}

function seedQueueCorpus(dataDir) {
  for (const product of ["claude-code", "codex", "supabase"]) fs.mkdirSync(path.join(dataDir, "corpus", product), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "corpus", "claude-code", "manifest.json"), JSON.stringify({ pages: [
    { kind: "academy", title: "Claude Code 101", url: "https://anthropic.skilljar.com/claude-code-101", file: "academy/claude.md" },
  ] }));
  fs.writeFileSync(path.join(dataDir, "corpus", "codex", "manifest.json"), JSON.stringify({ pages: [
    { kind: "academy", title: "Intro to Codex", url: "https://academy.openai.com/public/videos/intro-to-codex", file: "academy/codex.md" },
    { kind: "academy", title: "Prompting resource", url: "https://academy.openai.com/public/resources/prompting", file: "academy/prompt.md" },
  ] }));
  fs.mkdirSync(path.join(dataDir, "corpus", "supabase", "docs"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "corpus", "supabase", "docs", "videos.xml.md"), "# Public Supabase lesson\n\nSource: https://www.youtube.com/watch?v=abc123\n");
  fs.writeFileSync(path.join(dataDir, "corpus", "supabase", "manifest.json"), JSON.stringify({ pages: [
    { kind: "academy", title: "Supabase YouTube academy", url: "https://www.youtube.com/feeds/videos.xml?channel_id=x", file: "docs/videos.xml.md" },
  ] }));
}

test("media root accepts only the exact mounted Docs Scout/Media leaf", () => {
  const { root, driveFolder } = setup();
  assert.equal(validateMediaRoot({ driveFolder, cloudStorageRoot: root }), path.join(driveFolder, "Media"));
  assert.throws(() => validateMediaRoot({ driveFolder: path.join(root, "other"), cloudStorageRoot: root }), /refusing media outside/);
  assert.throws(() => validateMediaRoot({ driveFolder, mediaSubfolder: "Videos", cloudStorageRoot: root }), /unsafe/);
  fs.mkdirSync(path.join(driveFolder, "Media"));
  fs.symlinkSync(path.join(root, "other-target"), path.join(driveFolder, "Media", "bad-link"));
  assert.equal(validateMediaRoot({ driveFolder, cloudStorageRoot: root }), path.join(driveFolder, "Media"));
  assert.throws(() => assertSafeMediaPath(path.join(driveFolder, "Media"), path.join(driveFolder, "Media", "bad-link", "video.mp4")), /symlink/);
});

test("queue prioritizes Anthropic, then OpenAI videos, then Supabase YouTube", () => {
  const { root, dataDir, config } = setup();
  seedQueueCorpus(dataDir);
  const candidates = enumerateCandidates({ dataDir });
  assert.deepEqual(candidates.map((item) => item.priority), [1, 2, 3]);
  assert.deepEqual(candidates.map((item) => item.mode), ["manual-assist", "manual-assist", "public"]);
  const result = refreshQueue({ config, dataDir, cloudStorageRoot: root, now: new Date("2026-08-03T12:00:00Z") });
  assert.deepEqual(result.counts, { total: 3, manual: 2, public: 1 });
  const waiting = fs.readFileSync(result.waitingFile, "utf8");
  assert.match(waiting, /will not bypass or automate a login/);
  assert.match(waiting, new RegExp(result.manualInbox.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(waiting, /click the Video Transcriber extension/);
});

test("manual watch-folder import moves a real pair, registers provenance and keeps the course partial", async () => {
  const { root, dataDir, config, archiveRoot } = setup();
  seedQueueCorpus(dataDir);
  const queue = refreshQueue({ config, dataDir, cloudStorageRoot: root });
  fs.mkdirSync(queue.manualInbox, { recursive: true });
  const item = queue.queue.items.find((row) => row.product === "claude-code");
  const lessonUrl = `${item.sourceUrl}/486901`;
  const media = path.join(queue.manualInbox, "Claude Code lesson.mp4");
  fs.writeFileSync(media, "fake-media");
  fs.writeFileSync(path.join(queue.manualInbox, "Claude Code lesson.md"), `# Claude Code lesson\n\n- **Source:** ${lessonUrl}\n- **Language:** English\n- **Transcribed with:** mlx-whisper (Apple GPU)\n\n---\n\n**[00:00:00]** This is a readable manual assist transcript with enough distinct spoken words to prove the lesson was captured clearly and can be searched safely later.\n`);
  const result = await importWatchFolder({ config, dataDir, cloudStorageRoot: root, refreshIndexes: false });
  assert.equal(result.imported, 1);
  assert.equal(fs.existsSync(media), false);
  const manifest = JSON.parse(fs.readFileSync(path.join(archiveRoot, "archive-manifest.json")));
  const transcript = manifest.items.find((row) => row.type === "transcript");
  assert.equal(transcript.sourceUrl, lessonUrl);
  assert.match(transcript.mediaPath, /^My Drive\/Docs Scout\/Media\/claude-code\//);
  let updated = JSON.parse(fs.readFileSync(queue.queueFile)).items.find((row) => row.id === item.id);
  assert.equal(updated.status, "partial");
  assert.equal(updated.captures[0].sourceUrl, lessonUrl);
  assert.equal(updated.readability.readable, true);
  assert.match(fs.readFileSync(queue.waitingFile, "utf8"), /Lessons captured: 1/);
});

test("manual queue matching accepts only an Anthropic course's numeric lesson URL", () => {
  const items = [
    { mode: "manual-assist", sourceUrl: "https://anthropic.skilljar.com/claude-code-in-action" },
    { mode: "manual-assist", sourceUrl: "https://academy.openai.com/public/videos/intro-to-codex" },
  ];
  assert.equal(videoInternal.manualQueueItem(items, "https://anthropic.skilljar.com/claude-code-in-action/486901"), items[0]);
  assert.equal(videoInternal.manualQueueItem(items, "https://anthropic.skilljar.com/claude-code-in-action/486901/extra"), null);
  assert.equal(videoInternal.manualQueueItem(items, "https://anthropic.skilljar.com/another-course/486901"), null);
  assert.equal(videoInternal.manualQueueItem(items, "https://academy.openai.com/public/videos/intro-to-codex"), items[1]);
});

test("public download uses yt-dlp without browser-cookie automation and lands directly in Drive Media", async () => {
  const { root, dataDir, config } = setup();
  seedQueueCorpus(dataDir);
  const queue = refreshQueue({ config, dataDir, cloudStorageRoot: root });
  const item = queue.queue.items.find((row) => row.mode === "public");
  let seenArgs;
  const execImpl = (command, args, options, callback) => {
    seenArgs = args;
    const template = args[args.indexOf("--output") + 1];
    const finished = template.replace("%(ext)s", "mp4");
    fs.mkdirSync(path.dirname(finished), { recursive: true });
    fs.writeFileSync(finished, "video");
    callback(null, `${finished}\n`, "");
  };
  const result = await downloadQueueItem({ config, dataDir, id: item.id, execImpl, transcribe: false, cloudStorageRoot: root });
  assert.match(result.mediaFile, /Docs Scout\/Media\/supabase/);
  assert.equal(seenArgs.includes("--cookies-from-browser"), false);
  assert.equal(seenArgs.includes("--cookies"), false);
  assert.equal(seenArgs.includes("--js-runtimes"), true);
  assert.equal(seenArgs[seenArgs.indexOf("--js-runtimes") + 1], "node");
});

test("public download passes a configured js runtime to yt-dlp", async () => {
  const { root, dataDir, config } = setup();
  config.archive.media.jsRuntimes = "node:/custom/node";
  seedQueueCorpus(dataDir);
  const queue = refreshQueue({ config, dataDir, cloudStorageRoot: root });
  const item = queue.queue.items.find((row) => row.mode === "public");
  let seenArgs;
  const execImpl = (command, args, options, callback) => {
    seenArgs = args;
    const template = args[args.indexOf("--output") + 1];
    const finished = template.replace("%(ext)s", "mp4");
    fs.mkdirSync(path.dirname(finished), { recursive: true });
    fs.writeFileSync(finished, "video");
    callback(null, `${finished}\n`, "");
  };
  await downloadQueueItem({ config, dataDir, id: item.id, execImpl, transcribe: false, cloudStorageRoot: root });
  assert.equal(seenArgs[seenArgs.indexOf("--js-runtimes") + 1], "node:/custom/node");
});

test("Docs Scout exposes no cookie-file input path", () => {
  const source = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "..", "archive", "videos.mjs"), "utf8");
  assert.doesNotMatch(source, /--cookies-file/);
  assert.doesNotMatch(source, /cookieFile/);
  assert.doesNotMatch(source, /args\.push\("--cookies"/);
});

test("public download rejects a symlinked product folder before yt-dlp runs", async () => {
  const { root, dataDir, config } = setup();
  seedQueueCorpus(dataDir);
  const queue = refreshQueue({ config, dataDir, cloudStorageRoot: root });
  const item = queue.queue.items.find((row) => row.mode === "public");
  fs.mkdirSync(queue.mediaRoot, { recursive: true });
  const outside = path.join(root, "outside-product");
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(queue.mediaRoot, item.product));
  let ran = false;
  await assert.rejects(
    downloadQueueItem({ config, dataDir, id: item.id, cloudStorageRoot: root, transcribe: false, execImpl() { ran = true; } }),
    /symlink/,
  );
  assert.equal(ran, false);
});

test("public download rejects a symlinked final media target", async () => {
  const { root, dataDir, config } = setup();
  seedQueueCorpus(dataDir);
  const queue = refreshQueue({ config, dataDir, cloudStorageRoot: root });
  const item = queue.queue.items.find((row) => row.mode === "public");
  const product = path.join(queue.mediaRoot, item.product);
  fs.mkdirSync(product, { recursive: true });
  const target = path.join(product, `${slug(item.title)}--${item.id}.mp4`);
  const outside = path.join(root, "outside-video.mp4");
  fs.writeFileSync(outside, "outside");
  fs.symlinkSync(outside, target);
  let ran = false;
  await assert.rejects(
    downloadQueueItem({ config, dataDir, id: item.id, cloudStorageRoot: root, transcribe: false, execImpl() { ran = true; } }),
    /symlink/,
  );
  assert.equal(ran, false);
});

test("transcript rendering preserves timestamps and catches repetition", () => {
  const segments = Array.from({ length: 24 }, (_, i) => ({ start: i * 4, end: i * 4 + 3, text: `Distinct spoken sentence number ${i} about safe AI tooling.` }));
  assert.deepEqual(assessReadability(segments), { readable: true, words: 216, repeatedShare: 0.042 });
  const markdown = renderTranscript({ title: "Lesson", sourceUrl: "https://example.com/video", language: "en", engine: "mlx-whisper large-v3", segments, capturedAt: new Date("2026-08-03") });
  assert.match(markdown, /\*\*\[00:00:00\]\*\*/);
  assert.match(markdown, /\*\*\[00:00:24\]\*\*/);
  assert.deepEqual(transcriptMetadata(markdown), { title: "Lesson", sourceUrl: "https://example.com/video", language: "en", engine: "mlx-whisper large-v3" });
  assert.equal(assessReadability(Array.from({ length: 20 }, () => ({ text: "Thank you." }))).readable, false);
});

test("an unreadable direct transcription leaves media but persists no text or manifest row", async () => {
  const { root, config, archiveRoot } = setup();
  const mediaRoot = path.join(config.output.driveFolder, "Media");
  const mediaFile = path.join(mediaRoot, "supabase", "bad.mp4");
  fs.mkdirSync(path.dirname(mediaFile), { recursive: true });
  fs.writeFileSync(mediaFile, "video");
  const python = path.join(root, "python");
  const companion = path.join(root, "companion");
  fs.writeFileSync(python, "python");
  fs.mkdirSync(companion);
  const result = { segments: Array.from({ length: 20 }, () => ({ start: 0, end: 1, text: "Thank you." })), language: "en", engine: "mlx-whisper test" };
  const execImpl = (command, args, options, callback) => callback(null, `\n__DOCS_SCOUT_JSON__\n${JSON.stringify(result)}\n`, "");
  await assert.rejects(
    transcribeMedia({ config, product: "supabase", title: "Bad transcript", sourceUrl: "https://example.com/bad", mediaFile, python, companion, execImpl, cloudStorageRoot: root, refreshIndexes: false }),
    (error) => error.code === "UNREADABLE_TRANSCRIPT",
  );
  assert.equal(fs.existsSync(mediaFile), true);
  assert.equal(fs.existsSync(path.join(path.dirname(mediaFile), "bad.md")), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(archiveRoot, "archive-manifest.json"))).items.length, 0);
});

test("download path keeps unreadable media and moves the queue to explicit review", async () => {
  const { root, dataDir, config, archiveRoot } = setup();
  seedQueueCorpus(dataDir);
  const queue = refreshQueue({ config, dataDir, cloudStorageRoot: root });
  const item = queue.queue.items.find((row) => row.mode === "public");
  const execImpl = (command, args, options, callback) => {
    const finished = args[args.indexOf("--output") + 1].replace("%(ext)s", "mp4");
    fs.mkdirSync(path.dirname(finished), { recursive: true });
    fs.writeFileSync(finished, "video");
    callback(null, `${finished}\n`, "");
  };
  const transcribeFn = async () => {
    const error = new Error("Transcript needs review/retry");
    error.code = "UNREADABLE_TRANSCRIPT";
    error.readability = { readable: false, words: 2, repeatedShare: 1 };
    throw error;
  };
  await assert.rejects(downloadQueueItem({ config, dataDir, id: item.id, execImpl, transcribeFn, cloudStorageRoot: root, refreshIndexes: false }), /needs review/);
  let updated = JSON.parse(fs.readFileSync(queue.queueFile)).items.find((row) => row.id === item.id);
  assert.equal(updated.status, "needs-review");
  assert.equal(fs.existsSync(updated.mediaFile), true);
  assert.equal(updated.transcriptFile, "");
  assert.equal(JSON.parse(fs.readFileSync(path.join(archiveRoot, "archive-manifest.json"))).items.length, 0);
  retryQueueItem({ config, dataDir, id: item.id, cloudStorageRoot: root });
  let redownloaded = false;
  await downloadQueueItem({
    config,
    dataDir,
    id: item.id,
    cloudStorageRoot: root,
    refreshIndexes: false,
    execImpl() { redownloaded = true; },
    transcribeFn: async () => ({ file: path.join(archiveRoot, "supabase", "transcripts", "reviewed.md"), readability: { readable: true, words: 30, repeatedShare: 0 } }),
  });
  assert.equal(redownloaded, false);
  updated = JSON.parse(fs.readFileSync(queue.queueFile)).items.find((row) => row.id === item.id);
  assert.equal(updated.status, "complete");
});

test("weekly public consumption attempts one eligible item and honors retry backoff", async () => {
  const { root, dataDir, config } = setup();
  seedQueueCorpus(dataDir);
  const supabaseFile = path.join(dataDir, "corpus", "supabase", "docs", "videos.xml.md");
  fs.appendFileSync(supabaseFile, "# Second public lesson\n\nSource: https://www.youtube.com/watch?v=def456\n");
  const queue = refreshQueue({ config, dataDir, cloudStorageRoot: root, now: new Date("2026-08-03T10:00:00Z") });
  const attempted = [];
  const first = await consumePublicQueue({ config, dataDir, cloudStorageRoot: root, now: new Date("2026-08-03T10:00:00Z"), downloadFn: async ({ id }) => { attempted.push(id); return { id }; } });
  assert.equal(first.attempted, 1);
  assert.equal(attempted.length, 1);
  const afterFirst = JSON.parse(fs.readFileSync(queue.queueFile));
  afterFirst.items.find((row) => row.id === attempted[0]).status = "complete";
  fs.writeFileSync(queue.queueFile, JSON.stringify(afterFirst));

  const other = queue.queue.items.find((row) => row.mode === "public" && row.id !== attempted[0]);
  const failingExec = (command, args, options, callback) => callback(new Error("offline"), "", "temporary network failure");
  await assert.rejects(downloadQueueItem({ config, dataDir, id: other.id, execImpl: failingExec, transcribe: false, cloudStorageRoot: root, now: new Date("2026-08-03T10:00:00Z") }), /yt-dlp failed/);
  let updated = JSON.parse(fs.readFileSync(queue.queueFile)).items.find((row) => row.id === other.id);
  assert.equal(updated.status, "retry-wait");
  assert.equal(updated.nextAttemptAt, "2026-08-03T11:00:00.000Z");
  const tooEarly = await consumePublicQueue({ config, dataDir, cloudStorageRoot: root, now: new Date("2026-08-03T10:30:00Z"), downloadFn: async () => { throw new Error("must not run"); } });
  assert.equal(tooEarly.attempted, 0);
  retryQueueItem({ config, dataDir, id: other.id, cloudStorageRoot: root });
  updated = JSON.parse(fs.readFileSync(queue.queueFile)).items.find((row) => row.id === other.id);
  assert.equal(updated.status, "queued");
  assert.equal(updated.nextAttemptAt, "");
  assert.equal(videoInternal.failurePatch({ attempts: videoInternal.MAX_PUBLIC_ATTEMPTS, message: "still failing", now: new Date("2026-08-03T10:00:00Z") }).status, "needs-review");
});

test("OCR copies the screenshot into Drive, writes readable text and records provenance", async () => {
  const { root, config, archiveRoot } = setup();
  const image = path.join(root, "screenshot.png");
  fs.writeFileSync(image, "fake-png");
  const execImpl = (command, args, options, callback) => callback(null, JSON.stringify({ lines: ["Docs Scout", "Video transcript and OCR pipeline"] }), "");
  const result = await ocrImage({ config, imageFile: image, product: "codex", title: "Pipeline screenshot", sourceUrl: "https://example.com/docs", execImpl, cloudStorageRoot: root, refreshIndexes: false, now: new Date("2026-08-03") });
  assert.equal(fs.existsSync(result.storedImage), true);
  assert.match(fs.readFileSync(result.file, "utf8"), /Video transcript and OCR pipeline/);
  const manifest = JSON.parse(fs.readFileSync(path.join(archiveRoot, "archive-manifest.json")));
  assert.equal(manifest.items[0].type, "ocr");
  assert.equal(manifest.items[0].engine, "macOS Vision");
});

test("text refresh preserves transcript/OCR manifest rows and the TOC renders them separately", () => {
  const { dataDir, archiveRoot } = setup();
  const corpusRoot = path.join(dataDir, "corpus", "claude-code");
  fs.mkdirSync(path.join(corpusRoot, "docs"), { recursive: true });
  fs.writeFileSync(path.join(corpusRoot, "docs", "hooks.md"), "# Hooks\n");
  fs.writeFileSync(path.join(corpusRoot, "manifest.json"), JSON.stringify({ pages: [{ slug: "hooks", file: "docs/hooks.md", kind: "docs", title: "Hooks", url: "https://example.com/hooks", fetchedAt: "2026-08-03" }] }));
  fs.mkdirSync(path.join(archiveRoot, "claude-code", "transcripts"), { recursive: true });
  const transcriptText = "# Existing transcript\n";
  fs.writeFileSync(path.join(archiveRoot, "claude-code", "transcripts", "existing.md"), transcriptText);
  const hash = crypto.createHash("sha256").update(transcriptText).digest("hex");
  fs.writeFileSync(path.join(archiveRoot, "archive-manifest.json"), JSON.stringify({ version: 2, items: [{ product: "claude-code", productLabel: "Claude Code", type: "transcript", title: "Existing", sourceUrl: "https://example.com/video", repoPath: "claude-code/transcripts/existing.md", sha256: hash, bytes: transcriptText.length, capturedAt: "2026-08-03", updatedAt: "2026-08-03", drivePath: "My Drive/Docs Scout/Media/claude-code/existing.md", mediaPath: "My Drive/Docs Scout/Media/claude-code/existing.mp4", engine: "mlx-whisper" }] }));
  const out = exportTextArchive({ dataDir, archiveRoot, corpora: [{ id: "claude-code", label: "Claude Code", url: "https://example.com" }] });
  assert.equal(out.manifest.items.filter((row) => row.type === "transcript").length, 1);
  const toc = renderToc({ manifest: out.manifest, repositoryWeb: "https://github.com/example/private" });
  assert.match(toc, /\*\*Transcript\/OCR items:\*\* 1/);
  assert.match(toc, /My Drive\/Docs Scout\/Media\/claude-code\/existing\.mp4/);
});

test("same-course same-title captures keep distinct transcript files, paths and hashes", async () => {
  const { root, dataDir, config, archiveRoot } = setup();
  seedQueueCorpus(dataDir);
  const queue = refreshQueue({ config, dataDir, cloudStorageRoot: root });
  fs.mkdirSync(queue.manualInbox, { recursive: true });
  const item = queue.queue.items.find((row) => row.product === "claude-code");
  for (const capture of ["Capture one", "Capture two"]) {
    fs.writeFileSync(path.join(queue.manualInbox, `${capture}.mp4`), capture);
    fs.writeFileSync(path.join(queue.manualInbox, `${capture}.md`), `# Repeated lesson title\n\n- **Source:** ${item.sourceUrl}\n- **Language:** English\n- **Transcribed with:** mlx-whisper\n\n**[00:00:00]** ${capture} transcript contains enough distinct words to remain readable, searchable, useful, and safely attributable to this specific captured Academy lesson video.\n`);
  }
  const result = await importWatchFolder({ config, dataDir, cloudStorageRoot: root, refreshIndexes: false });
  assert.equal(result.imported, 2);
  const manifest = JSON.parse(fs.readFileSync(path.join(archiveRoot, "archive-manifest.json")));
  const transcripts = manifest.items.filter((row) => row.type === "transcript" && row.sourceUrl === item.sourceUrl);
  assert.equal(transcripts.length, 2);
  assert.equal(new Set(transcripts.map((row) => row.repoPath)).size, 2);
  assert.equal(new Set(transcripts.map((row) => row.mediaPath)).size, 2);
  assert.equal(new Set(transcripts.map((row) => row.sha256)).size, 2);
  for (const transcript of transcripts) {
    assert.match(transcript.repoPath, /repeated-lesson-title--repeated-lesson-title(?:-2)?--[a-f0-9]{12}\.md$/);
    assert.equal(fs.existsSync(path.join(archiveRoot, transcript.repoPath)), true);
  }
  const firstText = fs.readFileSync(path.join(archiveRoot, transcripts[0].repoPath), "utf8");
  assert.throws(() => upsertArtifact({
    archiveRoot,
    text: "# This must never overwrite another capture\n",
    item: { ...transcripts[1], repoPath: transcripts[0].repoPath },
  }), /refusing to overwrite another artifact/);
  assert.equal(fs.readFileSync(path.join(archiveRoot, transcripts[0].repoPath), "utf8"), firstText);
  const tocFile = path.join(root, "ARCHIVE-TOC.md");
  buildToc({ archiveRoot, outputFile: tocFile, repositoryWeb: config.archive.repositoryWeb });
  const verified = verifyArchive({ archiveRoot, tocFile, repositoryWeb: config.archive.repositoryWeb });
  assert.equal(verified.ok, true, verified.failures.join("\n"));
  assert.equal(verified.checked, 2);
  const updated = JSON.parse(fs.readFileSync(queue.queueFile)).items.find((row) => row.id === item.id);
  assert.equal(updated.captures.length, 2);
  assert.equal(updated.status, "partial");
  assert.match(fs.readFileSync(queue.waitingFile, "utf8"), /Lessons captured: 2/);
});
