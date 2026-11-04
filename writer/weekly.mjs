#!/usr/bin/env node
/**
 * The Sunday job: three briefs, one ping.
 *
 *   node writer/weekly.mjs                node writer/weekly.mjs --dry-run
 *   node writer/weekly.mjs --no-collect   (write briefs from what the week already saved)
 *
 * collect (weekly, no AI) + the week's saved runs -> ONE combined fact sheet ->
 *   three briefs (sonnet x3, each cited against that sheet) -> digests/ ->
 *   Word copies into Google Drive -> ONE notification -> commit + push
 *
 * WHY THE WEEK'S SAVED RUNS
 * The ledger dedupes across runs, so anything the daily job already found is not
 * returned again on Sunday. Most AI-news facts arrive on a weekday, so a brief
 * built only from Sunday's own fetch would be nearly empty of exactly the news
 * it exists to report. Every run therefore saves its facts, and this reads them
 * all back: see collector/lib/factsArchive.mjs.
 *
 * Like the daily job: exactly one heartbeat on every exit path including the
 * crash path, nothing re-thrown, and process.exitCode rather than process.exit()
 * (a full sheet is ~160KB and process.exit truncates a queued write).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { collectAll } from "../collector/main.mjs";
import { renderFactSheet, renderFactSheetHtml } from "../collector/lib/factsheet.mjs";
import {
  factIdentity,
  mergeRuns,
  pruneOldRuns,
  readCursor,
  readRunsSince,
  saveFactsSidecar,
  stemFor,
  writeCursor,
} from "../collector/lib/factsArchive.mjs";
import { BRIEFS, writeBrief, dayLabel } from "./digest.mjs";
import { alertsLedger } from "./lib/alertsLedger.mjs";
import { copyBriefsToDrive, defaultDriveFolder } from "./lib/driveCopy.mjs";
import { commitAndPush } from "./lib/gitCommit.mjs";
import { notify, appendHeartbeat } from "../notify.mjs";
import { runGuideUpdates } from "./guide-update.mjs";
import { refreshTextArchive } from "../archive/refresh.mjs";
import { loadConfig as loadProjectConfig, shadowMode } from "../collector/lib/config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");
const DIGESTS = path.join(ROOT, "digests");
// Where the cloud parallel run writes its briefs, so they can be compared with
// the Mac's without either overwriting the other.
const SHADOW_DIGESTS_REL = path.join("ci", "digests");
const JOB = "docs-scout-weekly";

function longDate(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return String(iso).slice(0, 10);
  return new Date(t).toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
}

/**
 * Which of this week's facts already buzzed his phone, and on which day.
 * The alerts ledger is keyed exactly as factIdentity keys a fact, so this is a
 * lookup, not a guess: and it is what turns a re-stated item into
 * "(alerted Tue)" instead of news he has already read.
 */
export function alertedDays({ ledgerFile, since }) {
  const sinceMs = Number.isFinite(Date.parse(since)) ? Date.parse(since) : 0;
  const byKey = new Map();
  for (const entry of alertsLedger(ledgerFile).all()) {
    if (!entry?.key) continue;
    if (Date.parse(entry.ts) < sinceMs) continue;
    const day = dayLabel(entry.ts);
    if (day) byKey.set(entry.key, day);
  }
  return byKey;
}

/**
 * The one sheet all three briefs cite. Its [n] numbers are global across the
 * three briefs on purpose: a brief only ever sees its own slice, so the numbers
 * it is allowed to cite are exactly the numbers it was given, and a number
 * belonging to another brief fails the post-check like any invented one.
 */
function saveCombinedSheet({ dataDir, facts, sourceRows, failures, notes, now, config }) {
  const dir = path.join(dataDir, "facts");
  fs.mkdirSync(dir, { recursive: true });
  const name = `week-${now.slice(0, 10)}-combined`;
  const opts = {
    facts,
    sources: sourceRows,
    failures,
    mode: "weekly (the whole week, merged)",
    generatedAt: now,
    maxBodyChars: config.factsheet?.maxBodyChars ?? 4000,
  };
  fs.writeFileSync(path.join(dir, `${name}.txt`), renderFactSheet({ ...opts, notes }), "utf8");
  fs.writeFileSync(path.join(dir, `${name}.html`), renderFactSheetHtml(opts), "utf8");
  return { name: `${name}.txt`, file: path.join(dir, `${name}.txt`) };
}

/**
 * @param {object} input
 * @param {object} input.config
 * @param {string} [input.now]
 * @param {string} [input.dataDir]
 * @param {string} [input.digestsDir]
 * @param {boolean} [input.dryRun]     everything except notify, Drive, commit and the week marker
 * @param {boolean} [input.collectFirst]
 * @param {object[]} [input.guideUpdates]  Section 8 passes the week's guide edits; the heading drops when empty
 * @param {boolean} [input.shadow]     the cloud parallel run: briefs go to ci/digests, guides and the
 *                                     archive are left alone, and only ci/ is committed
 */
export async function runWeekly({
  config,
  now = new Date().toISOString(),
  dataDir = DATA,
  digestsDir = null,
  dryRun = false,
  shadow = shadowMode(),
  collectFirst = true,
  guideUpdates = null,
  driveFolder = null,
  repoRoot = ROOT,
  collect = collectAll,
  briefFn = writeBrief,
  notifyFn = notify,
  heartbeatFn = appendHeartbeat,
  driveFn = copyBriefsToDrive,
  commitFn = commitAndPush,
  guideUpdateFn = runGuideUpdates,
  archiveFn = refreshTextArchive,
  log = () => {},
} = {}) {
  const summary = {
    weekFrom: null,
    factCount: 0,
    briefs: [],
    notified: null,
    drive: null,
    archive: null,
    commit: null,
    failures: 0,
    error: null,
  };
  digestsDir = digestsDir || (shadow ? path.join(repoRoot, SHADOW_DIGESTS_REL) : DIGESTS);
  const heartbeat = (ok, detail) => {
    if (dryRun) return;
    heartbeatFn({ job: JOB, ok, detail, now: new Date() });
  };

  try {
    const cursorFile = path.join(dataDir, "state", "weekly-run.json");
    const { since, fromMarker } = readCursor(cursorFile, { now });
    summary.weekFrom = since;
    log(`weekly: the week runs from ${since}${fromMarker ? "" : " (no marker yet: using the last 8 days)"}`);

    // 1. Sunday's own collection.
    let sourceRows = [];
    let failures = [];
    let notes = [];
    if (collectFirst) {
      const collected = await collect({ config, mode: "weekly", now, say: log, dataDir });
      sourceRows = collected.sourceRows;
      failures = collected.failures;
      notes = collected.notes;
      const stem = stemFor(now, "weekly");
      fs.mkdirSync(path.join(dataDir, "facts"), { recursive: true });
      fs.writeFileSync(
        path.join(dataDir, "facts", `${stem}.txt`),
        renderFactSheet({
          facts: collected.facts,
          sources: sourceRows,
          failures,
          notes,
          mode: "weekly",
          generatedAt: now,
          maxBodyChars: config.factsheet?.maxBodyChars ?? 4000,
        }),
        "utf8",
      );
      saveFactsSidecar({ dataDir, stem, mode: "weekly", now, facts: collected.facts });
    }
    summary.failures = failures.length;

    // 2. Everything saved since the last Sunday, this run included.
    const runs = readRunsSince({ dataDir, since, log });
    const weekFacts = mergeRuns(runs);
    summary.factCount = weekFacts.length;
    log(`weekly: ${runs.length} run(s) since then, ${weekFacts.length} distinct fact(s) after merging`);

    // 3. The one sheet the briefs cite.
    const sheet = saveCombinedSheet({ dataDir, facts: weekFacts, sourceRows, failures, notes, now, config });
    log(`weekly: combined sheet ${sheet.file}`);

    // 4. Number them, and mark what already alerted.
    const alerted = alertedDays({ ledgerFile: path.join(dataDir, "state", "alerts.jsonl"), since });
    const entries = weekFacts.map((fact, i) => ({
      n: i + 1,
      fact,
      alertedOn: alerted.get(factIdentity(fact)) || null,
    }));

    // 5. File this week's guide practices before writing the briefs, so their
    // summary appears in the same Sunday delivery. A guide failure is isolated:
    // no guide or inbox row changes, but briefs can still ship.
    const guideRun = guideUpdates === null
      ? await guideUpdateFn({ config, dataDir, root: repoRoot, now, dryRun: dryRun || shadow, log })
      : { updates: guideUpdates, error: null };
    const appliedGuideUpdates = guideRun.updates || [];
    if (guideRun.error) log(`weekly: guide updates skipped (${guideRun.error})`);

    // 6. Three briefs, one at a time.
    const date = longDate(now);
    const datePrefix = now.slice(0, 10);
    // A dry run must never overwrite a brief that was really delivered. It once
    // did: a --dry-run after the real Sunday run saw an empty week (the marker
    // had already advanced) and replaced three good briefs with "nothing new
    // this week". Previews go somewhere they cannot do that.
    const outDir = dryRun ? path.join(dataDir, "digests-preview") : digestsDir;
    fs.mkdirSync(outDir, { recursive: true });
    const written = [];
    for (const brief of BRIEFS) {
      const mine = entries.filter((e) => (e.fact.brief || "ai-news") === brief.id);
      log(`weekly: writing ${brief.title} from ${mine.length} fact(s)…`);
      const result = await briefFn({
        brief,
        entries: mine,
        failures,
        guideUpdates: appliedGuideUpdates.filter((g) => !g.brief || g.brief === brief.id),
        date,
        sheetName: sheet.name,
        weekFrom: since,
        config,
        log,
      });
      const file = path.join(outDir, `${datePrefix}-${brief.id}.md`);
      fs.writeFileSync(file, result.markdown, "utf8");
      written.push({ ...result, file, markdownFile: file });
      summary.briefs.push({
        id: result.id,
        count: result.count,
        dropped: result.dropped,
        usedFallback: result.usedFallback,
        file,
      });
      log(
        `weekly: ${brief.title} -> ${path.relative(repoRoot, file)}` +
          `${result.usedFallback ? " (offline fallback)" : ""}${result.dropped ? ` (${result.dropped} uncited bullet(s) dropped)` : ""}`,
      );
    }

    if (dryRun) {
      log("weekly: --dry-run: no Word copies, no notification, no commit, the week marker is not advanced");
      heartbeat(true, "dry run");
      return summary;
    }

    // 6. The Word copies he reads on his phone.
    // In the cloud there is no Drive mount (config.output.driveCopies is false):
    // the committed Markdown is the copy he reads.
    if (config.output?.driveCopies === false) {
      summary.drive = { available: false, skipped: "driveCopies is off", results: [] };
      log("weekly: Word copies to Drive are off in this profile");
    } else {
      summary.drive = await driveFn({
        briefs: written,
        folder: driveFolder || config.output?.driveFolder || defaultDriveFolder(),
        datePrefix,
        log,
      });
    }

    // 7. ONE ping for all three. Watchman doctrine: a week where genuinely
    //    nothing happened is silence, not an "all quiet" push.
    const counts = written.map((w) => `${w.title.replace(/ Brief$/, "")} ${w.count}`).join(" · ");
    if (summary.factCount > 0) {
      const driveNote = summary.drive?.results?.some((r) => r.ok)
        ? " They are in Google Drive → Docs Scout, ready to read on your phone."
        : "";
      summary.notified = await notifyFn({
        title: "Docs Scout: 3 briefs ready",
        body: `${counts}.${driveNote}`,
        priority: "default",
        tags: "newspaper",
        event: "docs-scout-weekly",
      });
      log(`weekly: notified (banner=${summary.notified.banner} ntfy=${summary.notified.ntfy})`);
    } else {
      log("weekly: nothing changed anywhere this week: no ping (silence means healthy)");
    }

    // 8. Refresh the separate text archive only after the briefs have been
    // delivered. A slow or failed archive must never delay or erase them; it
    // does make the heartbeat unhealthy so Watchman can report the exact leg.
    if (shadow) {
      log("weekly: shadow mode: the text archive refresh is left to the Mac");
    } else if (config.archive?.repository) {
      try {
        summary.archive = await archiveFn({ config, dataDir, projectRoot: repoRoot, log });
        if (!summary.archive?.ok) log(`weekly: archive refresh incomplete (${(summary.archive?.errors || []).join("; ")})`);
      } catch (err) {
        summary.archive = { ok: false, errors: [err.message] };
        log(`weekly: archive refresh failed (${err.message})`);
      }
    }

    // 9. Briefs, guide edits and the TOC are committed deliverables.
    summary.commit = await commitFn({
      cwd: repoRoot,
      paths: shadow ? [path.relative(repoRoot, digestsDir) || "ci"] : ["digests", "guides", "ARCHIVE-TOC.md"],
      message: `Weekly briefs${shadow ? " (cloud shadow)" : ""}: ${datePrefix} (${counts})`,
      log,
    });

    writeCursor(cursorFile, now);
    // Only the current week is ever read back, and this folder is written to
    // every single day. Pruning here, after the marker has advanced, is the one
    // moment nothing can still need an old file.
    pruneOldRuns({ dataDir, now, keepDays: config.factsheet?.keepDays ?? 90, log });

    const fallbacks = written.filter((w) => w.usedFallback).length;
    const archiveError = summary.archive && !summary.archive.ok ? (summary.archive.errors || ["archive refresh failed"]).join("; ") : null;
    const terminalCount = typeof summary.archive?.terminalVideos === "number" ? summary.archive.terminalVideos : 0;
    const terminalNote = terminalCount > 0 ? `; ${terminalCount} video(s) need review` : "";
    const ok = failures.length === 0 && fallbacks === 0 && !summary.commit?.error && !archiveError;
    heartbeat(
      ok,
      `${summary.factCount} fact(s) this week -> ${counts}` +
        `${fallbacks ? `; ${fallbacks} brief(s) fell back to the raw list` : ""}` +
        `${failures.length ? `; ${failures.length} source(s) failed` : ""}` +
        `${summary.commit?.error ? `; ${summary.commit.error}` : ""}` +
        `${archiveError ? `; archive: ${archiveError}` : ""}` +
        `${terminalNote}`,
    );
    return summary;
  } catch (err) {
    const message = String(err?.message || err);
    log(`weekly: FAILED: ${err?.stack || err}`);
    summary.error = message;
    heartbeat(false, `crashed: ${message}`);
    return summary;
  }
}

// ------------------------------------------------------------------- the CLI

function parseArgs(argv) {
  const args = { dryRun: false, quiet: false, collectFirst: true, help: false };
  for (const a of argv) {
    if (a === "--dry-run") args.dryRun = true;
    else if (a === "--quiet") args.quiet = true;
    else if (a === "--no-collect") args.collectFirst = false;
    else if (a === "--help" || a === "-h") args.help = true;
  }
  return args;
}

const HELP = `docs-scout weekly writer: three briefs, one ping

  node writer/weekly.mjs               the real Sunday job
  node writer/weekly.mjs --dry-run     write the briefs, but no Word copies, no
                                        notification, no commit, and the week
                                        marker is left where it was
  node writer/weekly.mjs --no-collect  skip today's fetch and write the briefs
                                        from what the week already saved
  node writer/weekly.mjs --quiet       suppress progress lines
`;

/**
 * The one line printed at the end of a run, which launchd appends to
 * weekly.log. The full archive result carries every pulled page, the whole
 * manifest (twice) and the TOC markdown: ~900KB a week, ~10MB of log by late
 * September 2026. Keep only what says how the archive leg went.
 */
function compactSummary(summary) {
  const a = summary.archive;
  if (!a) return summary;
  const archive = {
    ok: a.ok,
    errors: a.errors,
    items: a.exported?.items ?? null,
    tocRows: a.toc?.rows ?? null,
    drive: a.drive ? { target: a.drive.target, entryCount: a.drive.entryCount, replaced: a.drive.replaced } : null,
    commit: a.commit ?? null,
    publicVideo: a.publicVideo ? { id: a.publicVideo.id ?? null, ok: a.publicVideo.ok, error: a.publicVideo.error ?? null } : null,
    terminalVideos: a.terminalVideos ?? null,
  };
  return { ...summary, archive };
}

/**
 * Non-zero when the run crashed, or when the briefs were written but could not
 * be committed or pushed. On the Mac this only changes the exit code (the
 * heartbeat already says ok:false and the briefs stay on disk). In GitHub
 * Actions a non-zero exit skips saving the run state, so the week marker does
 * not move past briefs that were never pushed and the next run rebuilds them.
 */
function exitCodeFor(summary) {
  return summary.error || summary.commit?.error ? 1 : 0;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const config = loadProjectConfig({ root: ROOT });
  const say = (msg) => {
    if (!args.quiet) process.stderr.write(`${msg}\n`);
  };
  const summary = await runWeekly({ config, dryRun: args.dryRun, collectFirst: args.collectFirst, log: say });
  process.stdout.write(`${JSON.stringify(compactSummary(summary))}\n`);
  return exitCodeFor(summary);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`docs-scout weekly writer crashed: ${err?.stack || err}\n`);
      process.exitCode = 1;
    });
}

export const _internal = { longDate, saveCombinedSheet, compactSummary, exitCodeFor };
