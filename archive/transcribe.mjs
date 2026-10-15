#!/usr/bin/env node
/** Local video/audio transcription through the proven Personal Plaud invocation. */
import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertSafeMediaPath, driveRelative, refreshArchiveIndexes, sha256, slug, upsertArtifact, validateMediaRoot } from "./media.mjs";
import { loadConfig as loadProjectConfig } from "../collector/lib/config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_PYTHON = "/Users/anthony/Projects/video-transcriber/.venv/bin/python3";
const DEFAULT_COMPANION = "/Users/anthony/Projects/video-transcriber/companion";
const DEFAULT_MODEL = "mlx-community/whisper-large-v3-mlx";

const PYTHON_HELPER = String.raw`
import sys, json
audio, model, companion = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, companion)
from paths import ensure_ffmpeg_on_path
ensure_ffmpeg_on_path()
import mlx_whisper
r = mlx_whisper.transcribe(audio, path_or_hf_repo=model,
                           condition_on_previous_text=False, verbose=None)
segments = [{"start": s["start"], "end": s["end"], "text": s["text"].strip()}
            for s in r.get("segments", []) if s.get("text", "").strip()]
print("\n__DOCS_SCOUT_JSON__\n" + json.dumps({
    "segments": segments,
    "language": r.get("language") or "en",
    "engine": "mlx-whisper " + model.rsplit("/", 1)[-1],
}))
`;

function execFileP(execImpl, command, args, options) {
  return new Promise((resolve) => {
    try {
      execImpl(command, args, options, (error, stdout, stderr) => resolve({ error, stdout: String(stdout || ""), stderr: String(stderr || "") }));
    } catch (error) {
      resolve({ error, stdout: "", stderr: String(error?.message || error) });
    }
  });
}

function hms(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${String(Math.floor(value / 3600)).padStart(2, "0")}:${String(Math.floor((value % 3600) / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}

export function assessReadability(segments) {
  const words = segments.flatMap((segment) => String(segment.text || "").match(/[\p{L}\p{N}'’-]+/gu) || []);
  const normalized = segments.map((segment) => String(segment.text || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()).filter(Boolean);
  const counts = new Map();
  for (const line of normalized) counts.set(line, (counts.get(line) || 0) + 1);
  // A short transcript may legitimately fit in one to three timestamped
  // paragraphs. Repetition is meaningful only once there are enough blocks
  // to compare; word count still protects empty/tiny output.
  const repeated = normalized.length === 0 ? 1 : normalized.length < 4 ? 0 : Math.max(0, ...counts.values()) / normalized.length;
  const readable = words.length >= 20 && repeated < 0.5;
  return { readable, words: words.length, repeatedShare: Number(repeated.toFixed(3)) };
}

export function assessTranscriptText(text) {
  const segments = [...String(text || "").matchAll(/^\*\*\[\d{2}:\d{2}:\d{2}\]\*\*\s+(.+)$/gm)]
    .map((match) => ({ text: match[1] }));
  return assessReadability(segments);
}

export class TranscriptReviewRequiredError extends Error {
  constructor(readability) {
    super(`Transcript needs review/retry: ${readability.words} readable words, repetition share ${readability.repeatedShare}.`);
    this.name = "TranscriptReviewRequiredError";
    this.code = "UNREADABLE_TRANSCRIPT";
    this.readability = readability;
  }
}

function requireReadable(readability) {
  if (!readability?.readable) throw new TranscriptReviewRequiredError(readability || { readable: false, words: 0, repeatedShare: 1 });
  return readability;
}

export function renderTranscript({ title, sourceUrl, language, engine, segments, capturedAt = new Date() }) {
  const lines = [
    `# ${title}`,
    "",
    `- **Source:** ${sourceUrl || "local media"}`,
    `- **Date saved:** ${new Date(capturedAt).toISOString().slice(0, 10)}`,
    `- **Language:** ${language || "unknown"}`,
    `- **Transcribed with:** ${engine}`,
    "",
    "---",
    "",
  ];
  let paragraph = [];
  let stamp = "00:00:00";
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (paragraph.length === 0) stamp = hms(segment.start);
    paragraph.push(String(segment.text || "").trim());
    if (paragraph.length === 6 || i === segments.length - 1) {
      lines.push(`**[${stamp}]** ${paragraph.join(" ")}`.trim(), "");
      paragraph = [];
    }
  }
  return `${lines.join("\n").trim()}\n`;
}

function productLabel(product) {
  return ({ "claude-code": "Claude Code", codex: "Codex", supabase: "Supabase", vercel: "Vercel" })[product] || product;
}

export async function registerTranscript({
  config,
  projectRoot = ROOT,
  product,
  title,
  sourceUrl,
  mediaFile,
  transcriptText,
  readability = null,
  language = "unknown",
  engine = "existing transcript",
  now = new Date(),
  refreshIndexes = true,
  cloudStorageRoot,
  log = () => {},
}) {
  const mediaRoot = validateMediaRoot({ driveFolder: config.output.driveFolder, mediaSubfolder: config.archive.media.mediaSubfolder, cloudStorageRoot });
  assertSafeMediaPath(mediaRoot, mediaFile);
  const checkedReadability = requireReadable(readability || assessTranscriptText(transcriptText));
  const mediaStem = path.basename(mediaFile, path.extname(mediaFile));
  const driveTextFile = path.join(path.dirname(mediaFile), `${mediaStem}.md`);
  assertSafeMediaPath(mediaRoot, driveTextFile);
  if (path.resolve(driveTextFile) !== path.resolve(mediaFile)) fs.writeFileSync(driveTextFile, transcriptText, "utf8");
  const mediaPath = driveRelative(config, mediaFile);
  // The final Drive media path is the artifact identity. Include its readable
  // filename and a path hash so two captures with the same course URL and title
  // can never resolve to the same private-archive transcript.
  const id = `${slug(title, 80)}--${slug(mediaStem, 60)}--${sha256(mediaPath).slice(0, 12)}`;
  const repoPath = `${product}/transcripts/${id}.md`;
  const artifact = upsertArtifact({
    archiveRoot: config.archive.repository,
    text: transcriptText,
    now,
    item: {
      product,
      productLabel: productLabel(product),
      type: "transcript",
      title,
      sourceUrl,
      repoPath,
      drivePath: driveRelative(config, driveTextFile),
      mediaPath,
      engine,
      language,
    },
  });
  const indexes = refreshIndexes ? await refreshArchiveIndexes({ config, projectRoot, log }) : null;
  return { ...artifact, driveTextFile, indexes, readability: checkedReadability };
}

export async function transcribeMedia({
  config,
  projectRoot = ROOT,
  product,
  title,
  sourceUrl,
  mediaFile,
  python = config.archive.media.python || DEFAULT_PYTHON,
  companion = config.archive.media.companion || DEFAULT_COMPANION,
  model = config.archive.media.whisperModel || DEFAULT_MODEL,
  execImpl = execFileCb,
  now = new Date(),
  refreshIndexes = true,
  cloudStorageRoot,
  log = () => {},
}) {
  const mediaRoot = validateMediaRoot({ driveFolder: config.output.driveFolder, mediaSubfolder: config.archive.media.mediaSubfolder, cloudStorageRoot });
  assertSafeMediaPath(mediaRoot, mediaFile);
  if (!fs.existsSync(mediaFile)) throw new Error(`media file not found: ${mediaFile}`);
  if (!fs.existsSync(python)) throw new Error(`video-transcriber Python is missing: ${python}`);
  if (!fs.existsSync(companion)) throw new Error(`video-transcriber companion is missing: ${companion}`);
  log(`transcribe: ${title} with ${model}`);
  const run = await execFileP(execImpl, python, ["-c", PYTHON_HELPER, mediaFile, model, companion], {
    timeout: 6 * 60 * 60 * 1000,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PYTHONUNBUFFERED: "1" },
  });
  if (run.error) throw new Error(`mlx-whisper failed: ${(run.stderr || run.error.message).trim().slice(-2000)}`);
  const marker = "__DOCS_SCOUT_JSON__";
  if (!run.stdout.includes(marker)) throw new Error(`mlx-whisper returned no transcript JSON: ${run.stdout.slice(-500)}`);
  const result = JSON.parse(run.stdout.split(marker).at(-1).trim());
  if (!Array.isArray(result.segments) || result.segments.length === 0) throw new Error("mlx-whisper found no speech");
  const readability = requireReadable(assessReadability(result.segments));
  const transcriptText = renderTranscript({ title, sourceUrl, language: result.language, engine: result.engine, segments: result.segments, capturedAt: now });
  const registered = await registerTranscript({
    config, projectRoot, product, title, sourceUrl, mediaFile, transcriptText,
    readability, language: result.language, engine: result.engine, now, refreshIndexes, cloudStorageRoot, log,
  });
  return { ...registered, segments: result.segments.length, readability, engine: result.engine, language: result.language };
}

export function transcriptMetadata(text) {
  const title = String(text).match(/^#\s+(.+)$/m)?.[1]?.trim() || "Untitled video";
  const sourceUrl = String(text).match(/^- \*\*Source:\*\*\s+(https?:\/\/\S+)/m)?.[1] || "";
  const language = String(text).match(/^- \*\*Language:\*\*\s+(.+)$/m)?.[1]?.trim() || "unknown";
  const engine = String(text).match(/^- \*\*Transcribed with:\*\*\s+(.+)$/m)?.[1]?.trim() || "video-transcriber";
  return { title, sourceUrl, language, engine };
}

export function markQueueComplete({ dataDir = path.join(ROOT, "data"), sourceUrl, mediaFile, transcriptFile, readability }) {
  const queueFile = path.join(dataDir, "video-queue", "queue.json");
  if (!fs.existsSync(queueFile) || !sourceUrl) return false;
  const queue = JSON.parse(fs.readFileSync(queueFile, "utf8"));
  const item = queue.items?.find((row) => row.sourceUrl === sourceUrl);
  if (!item) return false;
  const captures = item.mode === "manual-assist"
    ? [...(item.captures || []).filter((capture) => capture.mediaFile !== mediaFile), { mediaFile, transcriptFile }]
    : item.captures;
  Object.assign(item, {
    status: item.mode === "manual-assist" ? "partial" : "complete",
    mediaFile,
    transcriptFile,
    readability,
    captures,
    lastError: "",
    updatedAt: new Date().toISOString(),
  });
  const temporary = `${queueFile}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(queue, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, queueFile);
  return true;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (["--media", "--product", "--title", "--source-url"].includes(key)) args[key.slice(2).replaceAll("-", "_")] = argv[++i];
    else if (key === "--help" || key === "-h") args.help = true;
    else throw new Error(`unknown argument: ${key}`);
  }
  return args;
}

const HELP = `Docs Scout transcription\n\n  node archive/transcribe.mjs --media /absolute/Drive/path.mp4 --product supabase --title "Video title" --source-url https://...\n`;

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) { process.stdout.write(HELP); return 0; }
  if (!args.media || !args.product || !args.title) throw new Error("--media, --product and --title are required");
  const config = loadProjectConfig({ root: ROOT });
  const result = await transcribeMedia({ config, product: args.product, title: args.title, sourceUrl: args.source_url || "", mediaFile: path.resolve(args.media), log: (m) => process.stderr.write(`${m}\n`) });
  markQueueComplete({ sourceUrl: args.source_url || "", mediaFile: path.resolve(args.media), transcriptFile: result.file, readability: result.readability });
  process.stdout.write(`${JSON.stringify({ file: result.file, drive: result.driveTextFile, segments: result.segments, readability: result.readability })}\n`);
  return result.readability.readable ? 0 : 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1; });
}

export const _internal = { PYTHON_HELPER, execFileP, hms, requireReadable };
