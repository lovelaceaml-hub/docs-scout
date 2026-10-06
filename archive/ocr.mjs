#!/usr/bin/env node
/** Local image OCR using Apple's macOS Vision framework. */
import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertSafeMediaPath, driveRelative, ensureSafeMediaDirectory, refreshArchiveIndexes, slug, upsertArtifact, validateMediaRoot } from "./media.mjs";
import { loadConfig as loadProjectConfig } from "../collector/lib/config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SWIFT = "/usr/bin/swift";
const HELPER = path.join(ROOT, "archive", "vision-ocr.swift");

function execFileP(execImpl, command, args, options) {
  return new Promise((resolve) => execImpl(command, args, options, (error, stdout, stderr) => resolve({ error, stdout: String(stdout || ""), stderr: String(stderr || "") })));
}

function productLabel(product) {
  return ({ "claude-code": "Claude Code", codex: "Codex", supabase: "Supabase", vercel: "Vercel" })[product] || product;
}

export function renderOcr({ title, sourceUrl, imagePath, lines, capturedAt = new Date() }) {
  return [
    `# ${title}`,
    "",
    `- **Source:** ${sourceUrl || "local image"}`,
    `- **Image:** ${imagePath}`,
    `- **Date saved:** ${new Date(capturedAt).toISOString().slice(0, 10)}`,
    "- **OCR engine:** macOS Vision (accurate, en-US)",
    "",
    "## Recognized text",
    "",
    ...lines,
    "",
  ].join("\n");
}

function isInside(root, file) {
  const rel = path.relative(path.resolve(root), path.resolve(file));
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export async function ocrImage({
  config,
  projectRoot = ROOT,
  imageFile,
  product,
  title,
  sourceUrl = "",
  swift = SWIFT,
  helper = HELPER,
  execImpl = execFileCb,
  now = new Date(),
  refreshIndexes = true,
  cloudStorageRoot,
  log = () => {},
}) {
  if (!fs.existsSync(imageFile)) throw new Error(`image not found: ${imageFile}`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(product)) throw new Error(`unsafe archive product: ${product}`);
  const mediaRoot = validateMediaRoot({ driveFolder: config.output.driveFolder, mediaSubfolder: config.archive.media.mediaSubfolder, cloudStorageRoot });
  let storedImage = path.resolve(imageFile);
  if (!isInside(mediaRoot, storedImage)) {
    const folder = path.join(mediaRoot, product, "images");
    ensureSafeMediaDirectory(mediaRoot, folder);
    const ext = path.extname(storedImage).toLowerCase() || ".png";
    storedImage = path.join(folder, `${slug(title)}${ext}`);
    assertSafeMediaPath(mediaRoot, storedImage);
    if (!fs.existsSync(storedImage) || !fs.readFileSync(storedImage).equals(fs.readFileSync(imageFile))) fs.copyFileSync(imageFile, storedImage);
  } else {
    assertSafeMediaPath(mediaRoot, storedImage);
  }
  log(`ocr: reading ${storedImage}`);
  const run = await execFileP(execImpl, swift, [helper, storedImage], { timeout: 5 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 });
  if (run.error) throw new Error(`Vision OCR failed: ${(run.stderr || run.error.message).trim().slice(-1200)}`);
  const parsed = JSON.parse(run.stdout.trim());
  if (!Array.isArray(parsed.lines) || parsed.lines.length === 0) throw new Error("Vision OCR found no readable text");
  const imageStem = path.basename(storedImage, path.extname(storedImage));
  const driveTextFile = path.join(path.dirname(storedImage), `${imageStem}.ocr.md`);
  assertSafeMediaPath(mediaRoot, driveTextFile);
  const text = renderOcr({ title, sourceUrl, imagePath: driveRelative(config, storedImage), lines: parsed.lines, capturedAt: now });
  fs.writeFileSync(driveTextFile, text, "utf8");
  const repoPath = `${product}/ocr/${slug(title)}--${imageStem.slice(-16)}.md`;
  const artifact = upsertArtifact({
    archiveRoot: config.archive.repository,
    text,
    now,
    item: {
      product,
      productLabel: productLabel(product),
      type: "ocr",
      title,
      sourceUrl,
      repoPath,
      drivePath: driveRelative(config, driveTextFile),
      mediaPath: driveRelative(config, storedImage),
      engine: "macOS Vision",
      language: "en-US",
    },
  });
  const indexes = refreshIndexes ? await refreshArchiveIndexes({ config, projectRoot, log }) : null;
  return { ...artifact, storedImage, driveTextFile, lines: parsed.lines, indexes };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (["--image", "--product", "--title", "--source-url"].includes(argv[i])) args[argv[i].slice(2).replaceAll("-", "_")] = argv[++i];
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return args;
}

const HELP = `Docs Scout OCR\n\n  node archive/ocr.mjs --image /absolute/screenshot.png --product codex --title "Screenshot title" [--source-url https://...]\n`;

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) { process.stdout.write(HELP); return 0; }
  if (!args.image || !args.product || !args.title) throw new Error("--image, --product and --title are required");
  const config = loadProjectConfig({ root: ROOT });
  const result = await ocrImage({ config, imageFile: path.resolve(args.image), product: args.product, title: args.title, sourceUrl: args.source_url || "", log: (m) => process.stderr.write(`${m}\n`) });
  process.stdout.write(`${JSON.stringify({ file: result.file, drive: result.driveTextFile, lines: result.lines.length })}\n`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1; });
}

export const _internal = { execFileP, isInside };
