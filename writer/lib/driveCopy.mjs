/**
 * The copy Anthony actually reads on his phone.
 *
 * Markdown in `digests/` is the committed source of truth. This writes a second,
 * generated copy of each brief into his Google Drive folder as a Word document,
 * because that is what the Drive app on a phone will open and render — a .md
 * file there is a wall of hashes and asterisks.
 *
 * The Drive folder is the local mount, so "syncing" is just writing a file and
 * letting Google's client do its job. Never `git init` in there (the plan says
 * so, and git plus a syncing folder is a fight nobody wins).
 *
 * Every function here is best effort and returns rather than throws: a Drive
 * folder that has not mounted yet, or a python that has moved, must degrade to
 * "the markdown still shipped" and never take the Sunday run down.
 */
import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CONVERTER = path.join(ROOT, "scripts", "md-to-docx.py");

/** python-docx 1.2.0 lives in the python.org 3.13 framework build, not in /usr/bin/python3. */
const PYTHON_CANDIDATES = [
  "/Library/Frameworks/Python.framework/Versions/3.13/bin/python3",
  "/opt/homebrew/bin/python3",
  "/usr/local/bin/python3",
];

export function findPython(candidates = PYTHON_CANDIDATES) {
  for (const bin of candidates) {
    try {
      if (fs.statSync(bin).isFile()) return bin;
    } catch {
      /* next */
    }
  }
  return null;
}

/**
 * Fallback when config.output.driveFolder is not set: the Docs Scout folder on
 * the one Google Drive mount under ~/Library/CloudStorage. Returns null when
 * there is no mount or more than one, because guessing between accounts could
 * write the briefs into the wrong Drive.
 */
export function defaultDriveFolder() {
  const cloud = path.join(os.homedir(), "Library", "CloudStorage");
  let mounts;
  try {
    mounts = fs.readdirSync(cloud).filter((name) => name.startsWith("GoogleDrive-"));
  } catch {
    return null;
  }
  if (mounts.length !== 1) return null;
  return path.join(cloud, mounts[0], "My Drive", "Automation", "Docs Scout");
}

/**
 * Is the Drive mount actually there? An unmounted CloudStorage path looks like
 * an ordinary missing directory, and creating it would write into a normal
 * folder on the internal disk that Anthony would never find — so the PARENT
 * ("My Drive") must already exist before anything is created inside it.
 */
export function driveAvailable(folder = defaultDriveFolder()) {
  if (!folder) return false;
  try {
    return fs.statSync(path.dirname(folder)).isDirectory();
  } catch {
    return false;
  }
}

function execFileP(execImpl, cmd, args) {
  return new Promise((resolve) => {
    try {
      execImpl(cmd, args, { timeout: 120000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
        resolve({ error, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      });
    } catch (error) {
      resolve({ error, stdout: "", stderr: String(error?.message || error) });
    }
  });
}

/**
 * One markdown file to one Word file.
 *
 * @returns {Promise<{ok:boolean, file:string|null, error:string|null}>}
 */
export async function markdownToDocx({
  markdownFile,
  docxFile,
  title = "Docs Scout",
  pythonBin = null,
  converter = CONVERTER,
  execImpl = execFileCb,
}) {
  const python = pythonBin || findPython();
  if (!python) return { ok: false, file: null, error: "no python3 with python-docx was found on this Mac" };
  try {
    fs.mkdirSync(path.dirname(docxFile), { recursive: true });
  } catch (err) {
    return { ok: false, file: null, error: `could not create ${path.dirname(docxFile)}: ${err.message}` };
  }
  const { error, stderr } = await execFileP(execImpl, python, [converter, markdownFile, docxFile, title]);
  if (error) {
    const detail = String(stderr || error.message || error).trim().split("\n").slice(-3).join(" ");
    return { ok: false, file: null, error: detail.slice(0, 400) };
  }
  return { ok: true, file: docxFile, error: null };
}

/**
 * Every brief, as Word, into Drive. Returns one row per brief so the caller can
 * report exactly which copies made it — a partial success is reported as a
 * partial success, never rounded up.
 *
 * @param {object} input
 * @param {{id:string, title:string, markdownFile:string}[]} input.briefs
 * @param {string} [input.folder]
 * @param {string} [input.datePrefix]  YYYY-MM-DD, so a folder listing sorts by week
 */
export async function copyBriefsToDrive({
  briefs,
  folder = defaultDriveFolder(),
  datePrefix,
  pythonBin = null,
  execImpl = execFileCb,
  log = () => {},
}) {
  if (!driveAvailable(folder)) {
    const where = folder ? `${path.dirname(folder)} is not mounted` : "no Google Drive folder is configured or mounted";
    log(`drive: ${where}, skipping the Word copies; the markdown still shipped`);
    return { available: false, results: [] };
  }
  const results = [];
  for (const brief of briefs) {
    const name = `${datePrefix} ${brief.title}.docx`;
    const out = path.join(folder, name);
    const res = await markdownToDocx({
      markdownFile: brief.markdownFile,
      docxFile: out,
      title: `${brief.title} — ${datePrefix}`,
      pythonBin,
      execImpl,
    });
    if (res.ok) log(`drive: wrote ${name}`);
    else log(`drive: FAILED to write ${name} — ${res.error}`);
    results.push({ id: brief.id, ...res });
  }
  return { available: true, results };
}

export const _internal = { CONVERTER, PYTHON_CANDIDATES, execFileP };
