#!/usr/bin/env node
/** Priority media queue, public downloads and manual-assist watch-folder import. */
import { execFile as execFileCb } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertSafeMediaPath, ensureSafeMediaDirectory, refreshArchiveIndexes, slug, validateMediaRoot } from "./media.mjs";
import { assessTranscriptText, registerTranscript, transcriptMetadata, transcribeMedia } from "./transcribe.mjs";
import { loadConfig as loadProjectConfig } from "../collector/lib/config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MEDIA_EXTENSIONS = new Set([".mp4", ".mkv", ".webm", ".mov", ".m4a", ".mp3", ".wav"]);
const DEFAULT_YTDLP = "/Library/Frameworks/Python.framework/Versions/3.13/bin/yt-dlp";
const PUBLIC_RETRY_BACKOFF_MS = [60 * 60 * 1000, 4 * 60 * 60 * 1000, 12 * 60 * 60 * 1000];
const MAX_PUBLIC_ATTEMPTS = PUBLIC_RETRY_BACKOFF_MS.length + 1;

function hashId(value) {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 12);
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, file);
}

export function queuePaths({ config, dataDir = path.join(ROOT, "data"), cloudStorageRoot }) {
  const queueDir = path.join(dataDir, "video-queue");
  const mediaRoot = validateMediaRoot({ driveFolder: config.output.driveFolder, mediaSubfolder: config.archive.media.mediaSubfolder, cloudStorageRoot });
  return {
    queueDir,
    queueFile: path.join(queueDir, "queue.json"),
    waitingFile: path.join(queueDir, "WAITING-ON-ANTHONY.md"),
    mediaRoot,
    manualInbox: path.join(mediaRoot, config.archive.media.manualInbox || "Manual Inbox"),
  };
}

function sourceManifest(dataDir, product) {
  return readJson(path.join(dataDir, "corpus", product, "manifest.json"), { pages: [] });
}

function supabaseVideos(dataDir) {
  const manifest = sourceManifest(dataDir, "supabase");
  const page = manifest.pages.find((row) => row.kind === "academy" && /youtube\.com\/feeds\/videos/.test(row.url || ""));
  if (!page) return [];
  const text = fs.readFileSync(path.join(dataDir, "corpus", "supabase", page.file), "utf8");
  const rows = [];
  const re = /^#\s+(.+)\n\nSource:\s+(https:\/\/www\.youtube\.com\/(?:watch\?v=|shorts\/)[^\s]+)$/gm;
  for (const match of text.matchAll(re)) rows.push({ title: match[1].trim(), sourceUrl: match[2].trim() });
  return rows;
}

function candidate({ product, productLabel, academy, title, sourceUrl, priority, mode, scope }) {
  return {
    id: `${product}-${hashId(sourceUrl)}`,
    product,
    productLabel,
    academy,
    title,
    sourceUrl,
    priority,
    mode,
    scope,
    status: mode === "public" ? "queued" : "waiting-manual",
    addedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    attempts: 0,
    mediaFile: "",
    transcriptFile: "",
    lastError: "",
    nextAttemptAt: "",
  };
}

export function enumerateCandidates({ dataDir = path.join(ROOT, "data") }) {
  const anthropic = sourceManifest(dataDir, "claude-code").pages
    .filter((row) => row.kind === "academy")
    .map((row) => candidate({
      product: "claude-code", productLabel: "Claude Code", academy: "Anthropic Academy",
      title: row.title, sourceUrl: row.url, priority: 1, mode: "manual-assist",
      scope: "Capture the first or most relevant lesson video. Additional lessons can be captured later with the same steps.",
    }));
  const openai = sourceManifest(dataDir, "codex").pages
    .filter((row) => row.kind === "academy" && /\/videos\//.test(row.url || ""))
    .map((row) => candidate({
      product: "codex", productLabel: "Codex", academy: "OpenAI Academy",
      title: row.title, sourceUrl: row.url, priority: 2, mode: "manual-assist",
      scope: "Open the signed-in Academy page and capture the video with Video Transcriber.",
    }));
  const supabase = supabaseVideos(dataDir).map((row) => candidate({
    product: "supabase", productLabel: "Supabase", academy: "Supabase YouTube",
    title: row.title, sourceUrl: row.sourceUrl, priority: 3, mode: "public", scope: "One public YouTube video.",
  }));
  return [...anthropic, ...openai, ...supabase].sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title));
}

export function waitingMarkdown({ items, manualInbox }) {
  const waiting = items.filter((item) => item.mode === "manual-assist");
  const lines = [
    "# Docs Scout: waiting on Anthony",
    "",
    "These course videos require Anthony's own signed-in browser. Docs Scout will not bypass or automate a login.",
    "",
    "**One-time extension update:** type `chrome://extensions` into Chrome, find Video Transcriber, and click its circular Reload button once so version 1.7 can run on the two Academy domains.",
    "",
    `**Save folder:** \`${manualInbox}\``,
    "",
  ];
  if (waiting.length === 0) lines.push("Nothing is waiting.", "");
  for (const item of waiting) {
    const captures = item.captures?.length || 0;
    lines.push(`## ${item.title}`, "", `- Course: ${item.sourceUrl}`, `- Academy: ${item.academy}`, `- Status: ${item.status}`, `- Lessons captured: ${captures}`, `- Scope: ${item.scope}`, "- Anthony's actions:", "  1. Open the course link above in the Chrome profile where you are already signed in.", "  2. Open one lesson that has not been captured, start its video, then click the Video Transcriber extension.", `  3. Set “Saving into” to \`${manualInbox}\`.`, "  4. Select the lesson video and click the extension's download/transcribe button.", "", "Docs Scout imports the finished video + matching Markdown transcript on its next video import run. The course stays partial and actionable so another lesson from the same course URL can be added later.", "");
  }
  return lines.join("\n");
}

export function isTerminalStatus(row) {
  const status = typeof row === "string" ? row : row?.status;
  return status === "needs-review" || status === "needs-manual";
}

export function requeueJsRuntimeFailures(queueFile) {
  const queue = readJson(queueFile, null);
  if (!queue || !Array.isArray(queue.items)) return { requeued: 0 };
  let requeued = 0;
  const isJsOr403 = /(?:403|javascript[- ]runtime|js-runtimes|deno)/i;
  const nowIso = new Date().toISOString();
  for (const item of queue.items) {
    if (
      !item.jsRuntimeRequeuedAt &&
      item.mode === "public" &&
      isTerminalStatus(item) &&
      isJsOr403.test(item.lastError || "")
    ) {
      item.status = "queued";
      item.attempts = 0;
      item.nextAttemptAt = "";
      item.lastError = "";
      item.jsRuntimeRequeuedAt = nowIso;
      item.updatedAt = nowIso;
      requeued += 1;
    }
  }
  if (requeued > 0) {
    writeJsonAtomic(queueFile, queue);
  }
  return { requeued, queue };
}

export function refreshQueue({ config, dataDir = path.join(ROOT, "data"), now = new Date(), cloudStorageRoot }) {
  const paths = queuePaths({ config, dataDir, cloudStorageRoot });
  requeueJsRuntimeFailures(paths.queueFile);
  const prior = readJson(paths.queueFile, { version: 1, items: [] });
  const byId = new Map((prior.items || []).map((item) => [item.id, item]));
  const nowIso = new Date(now).toISOString();
  const candidates = enumerateCandidates({ dataDir }).map((next) => {
    const old = byId.get(next.id);
    const merged = old ? { ...next, ...old, title: next.title, sourceUrl: next.sourceUrl, scope: next.scope, priority: next.priority, mode: next.mode, academy: next.academy, updatedAt: nowIso } : { ...next, addedAt: nowIso, updatedAt: nowIso };
    // Section 10 originally treated one lesson as the whole course. Migrate
    // those rows so further lessons on the same URL remain visible.
    if (merged.mode === "manual-assist" && merged.status === "complete") merged.status = "partial";
    return merged;
  });
  // Retain completed/processing records even if a catalogue temporarily drops
  // a page. Unfinished stale records remain visible rather than disappearing.
  for (const old of prior.items || []) if (!candidates.some((item) => item.id === old.id)) candidates.push({ ...old, sourceMissing: true, updatedAt: nowIso });
  candidates.sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title));
  const queue = { version: 1, refreshedAt: nowIso, items: candidates };
  writeJsonAtomic(paths.queueFile, queue);
  fs.writeFileSync(paths.waitingFile, waitingMarkdown({ items: candidates, manualInbox: paths.manualInbox }), "utf8");
  return { ...paths, queue, counts: { total: candidates.length, manual: candidates.filter((x) => x.mode === "manual-assist").length, public: candidates.filter((x) => x.mode === "public").length } };
}

export function updateQueueItem(queueFile, id, patch) {
  const queue = readJson(queueFile, null);
  if (!queue) throw new Error(`queue not found: ${queueFile}`);
  const index = queue.items.findIndex((item) => item.id === id);
  if (index < 0) throw new Error(`queue item not found: ${id}`);
  queue.items[index] = { ...queue.items[index], ...patch, updatedAt: new Date().toISOString() };
  writeJsonAtomic(queueFile, queue);
  return queue.items[index];
}

function execFileP(execImpl, command, args, options) {
  return new Promise((resolve) => execImpl(command, args, options, (error, stdout, stderr) => resolve({ error, stdout: String(stdout || ""), stderr: String(stderr || "") })));
}

function failurePatch({ attempts, message, now, needsReview = false, readability = null }) {
  if (needsReview || attempts >= MAX_PUBLIC_ATTEMPTS) {
    return { status: "needs-review", lastError: message, nextAttemptAt: "", readability };
  }
  const delay = PUBLIC_RETRY_BACKOFF_MS[Math.max(0, attempts - 1)];
  return {
    status: "retry-wait",
    lastError: message,
    nextAttemptAt: new Date(new Date(now).getTime() + delay).toISOString(),
  };
}

export function resolveDenoRuntime({ env = process.env, fallbackPath = "/opt/homebrew/bin/deno" } = {}) {
  const pathDirs = (env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, "deno");
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return "deno";
      }
    } catch {}
  }
  return fallbackPath ? `deno:${fallbackPath}` : "deno";
}

export async function downloadQueueItem({ config, dataDir = path.join(ROOT, "data"), id, execImpl = execFileCb, transcribe = true, transcribeFn = transcribeMedia, refreshIndexes = true, cloudStorageRoot, now = new Date(), log = () => {} }) {
  const paths = queuePaths({ config, dataDir, cloudStorageRoot });
  const queue = readJson(paths.queueFile, null) || refreshQueue({ config, dataDir, cloudStorageRoot }).queue;
  const item = queue.items.find((row) => row.id === id);
  if (!item) throw new Error(`queue item not found: ${id}`);
  if (item.mode !== "public") throw new Error("auth-walled items use only the manual-assist watch-folder path");
  ensureSafeMediaDirectory(paths.mediaRoot, paths.mediaRoot);
  const productFolder = ensureSafeMediaDirectory(paths.mediaRoot, path.join(paths.mediaRoot, item.product));
  const outputTemplate = path.join(productFolder, `${slug(item.title)}--${item.id}.%(ext)s`);
  assertSafeMediaPath(paths.mediaRoot, outputTemplate);
  for (const entry of fs.readdirSync(productFolder)) {
    if (entry.startsWith(`${slug(item.title)}--${item.id}.`)) assertSafeMediaPath(paths.mediaRoot, path.join(productFolder, entry));
  }
  const attempts = (item.attempts || 0) + 1;
  let mediaFile = item.mediaFile && fs.existsSync(item.mediaFile) ? item.mediaFile : "";
  if (mediaFile) {
    assertSafeMediaPath(paths.mediaRoot, mediaFile);
    log(`video: reusing saved media for ${item.title}`);
  } else {
    const ytDlp = config.archive.media.ytDlp || DEFAULT_YTDLP;
    if (!fs.existsSync(ytDlp)) throw new Error(`yt-dlp not found: ${ytDlp}`);
    const jsRuntime = config.archive.media.jsRuntimes || resolveDenoRuntime();
    // `best` alone only matches a pre-muxed audio+video file, and YouTube often
    // no longer offers one ("Requested format is not available" for both public
    // Supabase videos, Sept 2026). Best video + best audio merged by the
    // configured ffmpeg, falling back to any single file; the sort caps it at
    // 1080p and prefers mp4/m4a so the Drive copy stays a plain .mp4.
    const args = ["--no-playlist", "--no-overwrites", "--format", "bv*+ba/b", "--format-sort", "res:1080,ext:mp4:m4a", "--merge-output-format", "mp4", "--js-runtimes", jsRuntime, "--output", outputTemplate, "--print", "after_move:filepath"];
    if (config.archive.media.ffmpeg) args.push("--ffmpeg-location", config.archive.media.ffmpeg);
    args.push(item.sourceUrl);
    updateQueueItem(paths.queueFile, id, { status: "downloading", attempts, lastError: "", nextAttemptAt: "" });
    log(`video: downloading ${item.title}`);
    const run = await execFileP(execImpl, ytDlp, args, { timeout: 60 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 });
    if (run.error) {
      const message = (run.stderr || run.error.message).trim().slice(-1500);
      updateQueueItem(paths.queueFile, id, failurePatch({ attempts, message, now }));
      throw new Error(`yt-dlp failed: ${message}`);
    }
    mediaFile = run.stdout.trim().split("\n").filter(Boolean).at(-1);
    if (!mediaFile || !fs.existsSync(mediaFile)) {
      const message = `yt-dlp reported no finished media file: ${run.stdout.slice(-500)}`;
      updateQueueItem(paths.queueFile, id, failurePatch({ attempts, message, now }));
      throw new Error(message);
    }
    assertSafeMediaPath(paths.mediaRoot, mediaFile);
  }
  updateQueueItem(paths.queueFile, id, { status: transcribe ? "transcribing" : "downloaded", attempts, mediaFile, lastError: "", nextAttemptAt: "" });
  if (!transcribe) return { item, mediaFile, transcript: null };
  let transcript;
  try {
    transcript = await transcribeFn({ config, product: item.product, title: item.title, sourceUrl: item.sourceUrl, mediaFile, refreshIndexes, cloudStorageRoot, log });
  } catch (error) {
    updateQueueItem(paths.queueFile, id, {
      mediaFile,
      ...failurePatch({ attempts, message: error.message, now, needsReview: error.code === "UNREADABLE_TRANSCRIPT", readability: error.readability || null }),
    });
    throw error;
  }
  updateQueueItem(paths.queueFile, id, { status: "complete", attempts: 0, mediaFile, transcriptFile: transcript.file, readability: transcript.readability, lastError: "", nextAttemptAt: "" });
  return { item, mediaFile, transcript };
}

export async function consumePublicQueue({ config, dataDir = path.join(ROOT, "data"), cloudStorageRoot, now = new Date(), downloadFn = downloadQueueItem, log = () => {} }) {
  const paths = queuePaths({ config, dataDir, cloudStorageRoot });
  const queue = readJson(paths.queueFile, null) || refreshQueue({ config, dataDir, cloudStorageRoot, now }).queue;
  const at = new Date(now).getTime();
  const eligible = queue.items
    .filter((item) => item.mode === "public" && (
      item.status === "queued" ||
      item.status === "error" ||
      (item.status === "retry-wait" && Date.parse(item.nextAttemptAt || "") <= at)
    ))
    .sort((a, b) => a.priority - b.priority || a.addedAt.localeCompare(b.addedAt) || a.title.localeCompare(b.title));
  const item = eligible[0];
  if (!item) return { attempted: 0, ok: true, reason: "no eligible public video" };
  try {
    const result = await downloadFn({ config, dataDir, id: item.id, cloudStorageRoot, now, refreshIndexes: false, log });
    return { attempted: 1, ok: true, id: item.id, result };
  } catch (error) {
    const updatedQueue = readJson(paths.queueFile, null);
    const updatedItem = updatedQueue?.items?.find((row) => row.id === item.id);
    const terminal = isTerminalStatus(updatedItem);
    return { attempted: 1, ok: false, id: item.id, error: error.message, terminal, item: updatedItem };
  }
}

export function retryQueueItem({ config, dataDir = path.join(ROOT, "data"), id, cloudStorageRoot }) {
  const paths = queuePaths({ config, dataDir, cloudStorageRoot });
  const queue = readJson(paths.queueFile, null);
  const item = queue?.items?.find((row) => row.id === id);
  if (!item) throw new Error(`queue item not found: ${id}`);
  if (item.mode !== "public") throw new Error("manual Academy courses remain partial; capture another lesson through Video Transcriber");
  return updateQueueItem(paths.queueFile, id, { status: "queued", attempts: 0, nextAttemptAt: "", lastError: "" });
}

function uniqueTarget(folder, stem, ext) {
  let target = path.join(folder, `${stem}${ext}`);
  let n = 2;
  while (fs.existsSync(target)) target = path.join(folder, `${stem} (${n++})${ext}`);
  return target;
}

function normalizedSourceUrl(value) {
  try {
    const url = new URL(value);
    url.hash = "";
    url.search = "";
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url;
  } catch {
    return null;
  }
}

function manualQueueItem(items, sourceUrl) {
  const captured = normalizedSourceUrl(sourceUrl);
  if (!captured) return null;
  const exact = items.filter((item) => normalizedSourceUrl(item.sourceUrl)?.href === captured.href);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1 || captured.hostname !== "anthropic.skilljar.com") return null;

  const courseMatches = items.filter((item) => {
    if (item.mode !== "manual-assist") return false;
    const course = normalizedSourceUrl(item.sourceUrl);
    if (!course || course.origin !== captured.origin || course.pathname === "/") return false;
    const lessonSuffix = captured.pathname.slice(course.pathname.length);
    return captured.pathname.startsWith(`${course.pathname}/`) && /^\/\d+$/.test(lessonSuffix);
  });
  return courseMatches.length === 1 ? courseMatches[0] : null;
}

export async function importWatchFolder({ config, dataDir = path.join(ROOT, "data"), refreshIndexes = true, cloudStorageRoot, log = () => {} }) {
  const paths = queuePaths({ config, dataDir, cloudStorageRoot });
  const queue = readJson(paths.queueFile, null) || refreshQueue({ config, dataDir, cloudStorageRoot }).queue;
  ensureSafeMediaDirectory(paths.mediaRoot, paths.manualInbox);
  const results = [];
  for (const entry of fs.readdirSync(paths.manualInbox, { withFileTypes: true })) {
    if (!entry.isFile() || !MEDIA_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
    const mediaSource = path.join(paths.manualInbox, entry.name);
    const stem = path.basename(entry.name, path.extname(entry.name));
    const transcriptSource = path.join(paths.manualInbox, `${stem}.md`);
    if (!fs.existsSync(transcriptSource)) continue;
    assertSafeMediaPath(paths.mediaRoot, mediaSource);
    assertSafeMediaPath(paths.mediaRoot, transcriptSource);
    const text = fs.readFileSync(transcriptSource, "utf8");
    const meta = transcriptMetadata(text);
    const item = manualQueueItem(queue.items, meta.sourceUrl);
    if (!item) { results.push({ ok: false, mediaFile: mediaSource, error: `no queued course matches transcript Source: ${meta.sourceUrl || "missing"}` }); continue; }
    const readability = assessTranscriptText(text);
    if (!readability.readable) {
      const error = `Transcript needs review/retry: ${readability.words} readable words, repetition share ${readability.repeatedShare}.`;
      updateQueueItem(paths.queueFile, item.id, { status: "needs-review", lastError: error, readability });
      results.push({ ok: false, id: item.id, mediaFile: mediaSource, error });
      continue;
    }
    const folder = ensureSafeMediaDirectory(paths.mediaRoot, path.join(paths.mediaRoot, item.product));
    const mediaTarget = uniqueTarget(folder, slug(meta.title || item.title), path.extname(mediaSource));
    const transcriptTarget = path.join(folder, `${path.basename(mediaTarget, path.extname(mediaTarget))}.md`);
    assertSafeMediaPath(paths.mediaRoot, mediaTarget);
    assertSafeMediaPath(paths.mediaRoot, transcriptTarget);
    fs.renameSync(mediaSource, mediaTarget);
    try {
      fs.renameSync(transcriptSource, transcriptTarget);
      const registered = await registerTranscript({ config, product: item.product, title: meta.title || item.title, sourceUrl: meta.sourceUrl, mediaFile: mediaTarget, transcriptText: text, readability, language: meta.language, engine: meta.engine, refreshIndexes: false, cloudStorageRoot, log });
      item.captures = [...(item.captures || []), { sourceUrl: meta.sourceUrl, mediaFile: mediaTarget, transcriptFile: registered.file }];
      updateQueueItem(paths.queueFile, item.id, { status: "partial", mediaFile: mediaTarget, transcriptFile: registered.file, captures: item.captures, readability, lastError: "" });
      results.push({ ok: true, id: item.id, mediaFile: mediaTarget, transcriptFile: registered.file });
    } catch (error) {
      // Keep both files together in their durable Drive destination. The queue
      // remains actionable and a retry can register the same bytes safely.
      if (fs.existsSync(transcriptSource) && !fs.existsSync(transcriptTarget)) fs.renameSync(transcriptSource, transcriptTarget);
      updateQueueItem(paths.queueFile, item.id, { status: "error", mediaFile: mediaTarget, lastError: error.message });
      results.push({ ok: false, id: item.id, mediaFile: mediaTarget, error: error.message });
    }
  }
  if (refreshIndexes && results.some((row) => row.ok)) await refreshArchiveIndexes({ config, projectRoot: ROOT, log });
  const latest = readJson(paths.queueFile, queue);
  fs.writeFileSync(paths.waitingFile, waitingMarkdown({ items: latest.items, manualInbox: paths.manualInbox }), "utf8");
  return { ...paths, results, imported: results.filter((row) => row.ok).length };
}

function parseArgs(argv) {
  const args = { refresh: false, list: false, import: false, noTranscribe: false, download: null, retry: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--refresh-queue") args.refresh = true;
    else if (argv[i] === "--list") args.list = true;
    else if (argv[i] === "--import-watch") args.import = true;
    else if (argv[i] === "--no-transcribe") args.noTranscribe = true;
    else if (argv[i] === "--download") args.download = argv[++i];
    else if (argv[i] === "--retry") args.retry = argv[++i];
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return args;
}

const HELP = `Docs Scout video queue\n\n  node archive/videos.mjs --refresh-queue\n  node archive/videos.mjs --list\n  node archive/videos.mjs --download PUBLIC_ITEM_ID [--no-transcribe]\n  node archive/videos.mjs --retry PUBLIC_ITEM_ID\n  node archive/videos.mjs --import-watch\n\nAuth-walled courses use only the manual-assist watch folder. Docs Scout has no cookie-file or browser-cookie path.\n`;

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) { process.stdout.write(HELP); return 0; }
  const config = loadProjectConfig({ root: ROOT });
  const refreshed = refreshQueue({ config });
  if (args.retry) {
    const item = retryQueueItem({ config, id: args.retry });
    process.stdout.write(`${JSON.stringify({ id: item.id, status: item.status })}\n`);
  } else if (args.download) {
    const result = await downloadQueueItem({ config, id: args.download, transcribe: !args.noTranscribe, log: (m) => process.stderr.write(`${m}\n`) });
    process.stdout.write(`${JSON.stringify({ id: result.item.id, media: result.mediaFile, transcript: result.transcript?.file || null })}\n`);
  } else if (args.import) {
    const result = await importWatchFolder({ config, log: (m) => process.stderr.write(`${m}\n`) });
    process.stdout.write(`${JSON.stringify({ imported: result.imported, results: result.results })}\n`);
  } else if (args.list) {
    for (const item of refreshed.queue.items) process.stdout.write(`${item.id}\tP${item.priority}\t${item.status}\t${item.title}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(refreshed.counts)}\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1; });
}

export const _internal = { MAX_PUBLIC_ATTEMPTS, MEDIA_EXTENSIONS, PUBLIC_RETRY_BACKOFF_MS, execFileP, failurePatch, hashId, manualQueueItem, readJson, requeueJsRuntimeFailures, resolveDenoRuntime, supabaseVideos, writeJsonAtomic };
