/**
 * Shared scaffolding for the scheduled writers (daily and weekly).
 *
 * Only the parts that were byte-for-byte the same in both jobs live here:
 *   - runCli: the "run this file as a program" entry block;
 *   - persistRunFacts: the fact-sheet and structured-sidecar save for one run.
 * Heartbeats and crash handling stay in each job, because their summaries,
 * dry-run behaviour and log wording differ.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { renderFactSheet } from "../../collector/lib/factsheet.mjs";
import { saveFactsSidecar } from "../../collector/lib/factsArchive.mjs";

/**
 * Run `main` when the calling module is the entry point.
 *
 * Sets process.exitCode from main's return value. On a throw it writes
 * "<crashLabel> crashed: <stack>" to stderr and sets exitCode to 1. It never
 * calls process.exit, because a queued write (a full fact sheet is ~160KB)
 * would be truncated.
 *
 * @param {string} importMetaUrl   the caller's import.meta.url
 * @param {(argv:string[]) => Promise<number>} main
 * @param {string} crashLabel      e.g. "docs-scout daily writer"
 * @param {{proc?: object}} [opts] proc stands in for the process object in tests
 * @returns {Promise<number>|null} the main() promise when this is the entry point, else null
 */
export function runCli(importMetaUrl, main, crashLabel, { proc = process } = {}) {
  if (importMetaUrl !== pathToFileURL(proc.argv[1] || "").href) return null;
  return main(proc.argv.slice(2))
    .then((code) => {
      proc.exitCode = code;
    })
    .catch((err) => {
      proc.stderr.write(`${crashLabel} crashed: ${err?.stack || err}\n`);
      proc.exitCode = 1;
    });
}

/**
 * Save one run's facts: the plain-text sheet Anthony reads, then the .json
 * sidecar the weekly job reads back. Writes the same files, with the same
 * names and contents, as the two inline versions this replaces.
 *
 * @returns {string} the path of the .txt sheet
 */
export function persistRunFacts({ dataDir, stem, mode, now, facts, sourceRows, failures, notes, config }) {
  const sheet = renderFactSheet({
    facts,
    sources: sourceRows,
    failures,
    notes,
    mode,
    generatedAt: now,
    maxBodyChars: config.factsheet?.maxBodyChars ?? 4000,
  });
  const dir = path.join(dataDir, "facts");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${stem}.txt`);
  fs.writeFileSync(file, sheet, "utf8");
  saveFactsSidecar({ dataDir, stem, mode, now, facts });
  return file;
}
