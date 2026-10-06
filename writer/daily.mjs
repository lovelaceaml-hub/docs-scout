#!/usr/bin/env node
/**
 * The daily job — the writer half wired onto the collector.
 *
 *   node writer/daily.mjs                 # the real thing: fetch, triage, maybe alert
 *   node writer/daily.mjs --dry-run       # the real fetch, triage and gate, but
 *                                         # nothing is written or sent: it only
 *                                         # prints what it would have done
 *   node writer/daily.mjs --test-alert    # skip the pipeline; fire one real, clearly
 *                                         # labelled test push to prove banner+ntfy work
 *
 * fetch (collectAll, no AI) -> triage (haiku, ->sonnet, ->deterministic) ->
 *   any MAJOR? -> double-gate (sonnet) -> alert prose (sonnet) -> notify
 *   nothing MAJOR, or nothing new at all -> total silence (Watchman doctrine:
 *   silence means healthy — this never sends an "all quiet" ping)
 *
 * Every branch writes exactly one heartbeat, including the crash branch: a
 * bogus model, a dead CLI, or an unexpected exception must all show up to
 * Watchman as ok:false rather than as a stack trace Anthony has to notice
 * himself. Nothing in here re-throws past its own try/catch.
 *
 * --dry-run writes NOTHING: no seen-state (ledger, per-source state, churn),
 * no fact sheet or Sunday sidecar, no guide inbox, no alerts ledger, no
 * notification, no heartbeat. It once marked the day's facts as seen without
 * saving them, which quietly dropped them from that week's Sunday briefs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { collectAll } from "../collector/main.mjs";
import { renderFactSheet } from "../collector/lib/factsheet.mjs";
import { triage } from "./triage.mjs";
import { doubleGate, writeAlertProse, alertKey } from "./alert.mjs";
import { alertsLedger } from "./lib/alertsLedger.mjs";
import { saveFactsSidecar, stemFor } from "../collector/lib/factsArchive.mjs";
import { notify, appendHeartbeat } from "../notify.mjs";
import { queuePracticeItems } from "./guide-update.mjs";
import { loadConfig as loadProjectConfig } from "../collector/lib/config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");
const JOB = "docs-scout-daily";

function writeFactSheetFile({ dataDir, facts, sourceRows, failures, now, config }) {
  const sheet = renderFactSheet({
    facts,
    sources: sourceRows,
    failures,
    mode: "daily",
    generatedAt: now,
    maxBodyChars: config.factsheet?.maxBodyChars ?? 4000,
  });
  const dir = path.join(dataDir, "facts");
  fs.mkdirSync(dir, { recursive: true });
  const stem = stemFor(now, "daily");
  const file = path.join(dir, `${stem}.txt`);
  fs.writeFileSync(file, sheet, "utf8");
  // The structured copy Sunday reads back. The ledger will not hand these facts
  // to the weekly run a second time, so if today's are not saved here they are
  // simply gone by Sunday — see writer/lib/factsArchive.mjs.
  saveFactsSidecar({ dataDir, stem, mode: "daily", now, facts });
  return file;
}

/**
 * The whole daily run, dependency-injected at every AI/IO boundary so tests
 * can exercise every branch (a fabricated MAJOR fact, a rerun that must not
 * duplicate, a quiet day, a totally broken model) without a subprocess or a
 * real notification ever firing.
 *
 * @param {object} input
 * @param {object} input.config
 * @param {string} [input.now]
 * @param {string} [input.dataDir]
 * @param {boolean} [input.dryRun]   real pipeline, but every write and send is skipped and logged instead
 * @param {typeof collectAll} [input.collect]
 * @param {typeof triage} [input.triageFn]
 * @param {typeof doubleGate} [input.gateFn]
 * @param {typeof writeAlertProse} [input.proseFn]
 * @param {typeof notify} [input.notifyFn]
 * @param {typeof appendHeartbeat} [input.heartbeatFn]
 * @param {string} [input.ledgerFile]
 * @param {(msg:string)=>void} [input.log]
 */
export async function runDaily({
  config,
  now = new Date().toISOString(),
  dataDir = DATA,
  dryRun = false,
  collect = collectAll,
  triageFn = triage,
  gateFn = doubleGate,
  proseFn = writeAlertProse,
  notifyFn = notify,
  heartbeatFn = appendHeartbeat,
  inboxFn = queuePracticeItems,
  ledgerFile,
  log = () => {},
} = {}) {
  const ledgerPath = ledgerFile || path.join(dataDir, "state", "alerts.jsonl");
  const summary = { factCount: 0, majorCount: 0, alerted: 0, downgraded: 0, triageOk: true, usedModel: null, error: null };
  const heartbeat = (ok, detail) => {
    if (dryRun) {
      log(`[DRY-RUN] would write heartbeat: ok=${ok} — ${detail}`);
      return;
    }
    heartbeatFn({ job: JOB, ok, detail, now: new Date() });
  };

  try {
    const { facts, sourceRows, failures } = await collect({ config, mode: "daily", now, say: log, dataDir, dryRun });
    summary.factCount = facts.length;
    if (dryRun) {
      const sheet = path.join(dataDir, "facts", `${stemFor(now, "daily")}.txt`);
      log(`[DRY-RUN] would mark ${facts.length} fact(s) as seen and save them to ${sheet} (+ .json sidecar for Sunday)`);
    } else {
      writeFactSheetFile({ dataDir, facts, sourceRows, failures, now, config });
    }

    if (facts.length === 0) {
      log("daily: 0 new facts — total silence");
      heartbeat(true, "0 new facts");
      return summary;
    }

    const { ok: triageOk, usedModel, results } = await triageFn({ facts, config, log });
    summary.triageOk = triageOk;
    summary.usedModel = usedModel;

    // Daily is where triage already runs and where most useful facts arrive.
    // The fact's own stable key makes this append idempotent.
    if (dryRun) {
      const practice = results.filter((r) => r.practice).length;
      log(`[DRY-RUN] would offer ${practice} PRACTICE fact(s) to the guide inbox`);
    } else {
      inboxFn({ facts, results, now, dataDir, log });
    }

    const majors = results.filter((r) => r.tier === "MAJOR").map((r) => ({ ...r, fact: facts[r.lineNo - 1] }));
    summary.majorCount = majors.length;

    if (majors.length === 0) {
      log(`daily: ${facts.length} new fact(s), 0 MAJOR — total silence`);
      heartbeat(triageOk, `${facts.length} new fact(s), 0 MAJOR (triage via ${usedModel || "fallback"})`);
      return summary;
    }

    const ledger = alertsLedger(ledgerPath);
    for (const candidate of majors) {
      const key = alertKey(candidate.fact);
      if (ledger.has(key)) {
        log(`daily: fact [${candidate.lineNo}] already alerted previously — skipping, no duplicate`);
        continue;
      }

      const gate = await gateFn({ fact: candidate.fact, lineNo: candidate.lineNo, config, log });
      if (!gate.major) {
        summary.downgraded += 1;
        continue;
      }

      const prose = await proseFn({
        fact: candidate.fact,
        lineNo: candidate.lineNo,
        criterion: gate.criterion,
        config,
        log,
      });
      const title = `Docs Scout — ${candidate.fact.area || "AI tools"} — major update`;

      if (dryRun) {
        log(`[DRY-RUN] would alert:\n  ${title}\n  ${prose}`);
        summary.alerted += 1;
        continue;
      }

      const sent = await notifyFn({ title, body: prose, priority: "high", tags: "rotating_light", event: "docs-scout-alert" });
      ledger.append({
        key,
        ts: now,
        title: candidate.fact.title,
        area: candidate.fact.area,
        source: candidate.fact.source,
        url: candidate.fact.url,
        criterion: gate.criterion,
        factLine: candidate.lineNo,
        banner: sent.banner,
        ntfy: sent.ntfy,
      });
      summary.alerted += 1;
      log(`daily: alerted fact [${candidate.lineNo}] (banner=${sent.banner} ntfy=${sent.ntfy})`);
    }

    heartbeat(
      triageOk,
      `${facts.length} new fact(s), ${majors.length} MAJOR candidate(s), ${summary.alerted} alerted, ` +
        `${summary.downgraded} downgraded at the gate (triage via ${usedModel || "fallback"})`,
    );
    return summary;
  } catch (err) {
    const message = String(err?.message || err);
    log(`daily: FAILED — ${err?.stack || err}`);
    summary.error = message;
    heartbeat(false, `crashed: ${message}`);
    return summary;
  }
}

/** `--test-alert`: prove the notify wiring itself works, with no dependency on the pipeline above. */
async function testAlert() {
  const title = "[TEST] Docs Scout alert pipeline check";
  const body =
    "This is a manual test of the Docs Scout notify pipeline (Mac banner + phone push). " +
    "No real fact was flagged, and nothing was written to the alerts ledger.";
  const result = await notify({ title, body, priority: "default", tags: "test_tube" });
  process.stdout.write(`banner: ${result.banner ? "sent" : "FAILED"}\n`);
  process.stdout.write(
    `ntfy:   ${result.ntfy ? "sent" : "FAILED (see any \"phone push skipped\" line above, and check config/notify.json)"}\n`,
  );
  return result.banner || result.ntfy ? 0 : 1;
}

function parseArgs(argv) {
  const args = { dryRun: false, quiet: false, testAlert: false, help: false };
  for (const a of argv) {
    if (a === "--dry-run") args.dryRun = true;
    else if (a === "--quiet") args.quiet = true;
    else if (a === "--test-alert") args.testAlert = true;
    else if (a === "--help" || a === "-h") args.help = true;
  }
  return args;
}

const HELP = `docs-scout daily writer

  node writer/daily.mjs                 fetch, triage, maybe alert (the real job)
  node writer/daily.mjs --dry-run       same fetch/triage/gate, but writes and sends
                                         nothing (no seen-state, fact sheet, inbox,
                                         alerts ledger, notification or heartbeat) —
                                         prints what would happen
  node writer/daily.mjs --test-alert    skip the pipeline; fire one real, clearly
                                         labelled test push (banner + ntfy) to prove
                                         the notify wiring works
  node writer/daily.mjs --quiet         suppress progress lines
`;

function loadConfig() {
  return loadProjectConfig({ root: ROOT });
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (args.testAlert) return testAlert();

  const config = loadConfig();
  const say = (msg) => {
    if (!args.quiet) process.stderr.write(`${msg}\n`);
  };
  const summary = await runDaily({ config, dryRun: args.dryRun, log: say });
  process.stdout.write(`${JSON.stringify(summary)}\n`);
  return summary.error ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`docs-scout daily writer crashed: ${err?.stack || err}\n`);
      process.exitCode = 1;
    });
}
