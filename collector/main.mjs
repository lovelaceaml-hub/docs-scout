#!/usr/bin/env node
/**
 * The collector — the zero-AI half of Docs Scout.
 *
 *   node collector/main.mjs --mode daily
 *   node collector/main.mjs --mode weekly --dry-run
 *   node collector/main.mjs --mode daily --source vercel-changelog --dry-run
 *   node collector/main.mjs --reset vercel-changelog
 *
 * It fetches, it diffs against what has already been reported, and it writes a
 * numbered plain-text fact sheet. It never summarises, never calls a model, and
 * never decides what matters. That is the writer's job, and keeping the two
 * apart is what stops a brief from stating things nobody ever fetched.
 *
 * WHAT --dry-run DOES AND DOES NOT DO
 *   It prints the fact sheet to the screen instead of saving one, and it makes
 *   no notification. It DOES still record what it saw, because the whole point
 *   of a dry run here is to prove the second run reports nothing. Use --reset
 *   <source> to make a source forget and test it again from scratch.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as http from "./lib/http.mjs";
import { stateStore } from "./lib/state.mjs";
import { ledgerStore } from "./lib/ledger.mjs";
import { churnStore } from "./lib/churn.mjs";
import { renderFactSheet, renderFactSheetHtml } from "./lib/factsheet.mjs";
import { saveFactsSidecar } from "./lib/factsArchive.mjs";
import { execFile } from "node:child_process";
import { loadConfig as loadProjectConfig } from "./lib/config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");
const SOURCES_DIR = path.join(ROOT, "collector", "sources");

function parseArgs(argv) {
  const args = { mode: "daily", dryRun: false, only: null, reset: null, quiet: false, html: null, open: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--mode") args.mode = argv[++i];
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--source") args.only = argv[++i];
    else if (a === "--reset") args.reset = argv[++i];
    else if (a === "--quiet") args.quiet = true;
    else if (a === "--html") {
      // `--html` alone means "somewhere sensible"; `--html <path>` names the file.
      const next = argv[i + 1];
      args.html = next && !next.startsWith("--") ? argv[++i] : "auto";
    } else if (a === "--read") {
      args.html = args.html || "auto";
      args.open = true;
    } else if (a === "--help" || a === "-h") args.help = true;
  }
  return args;
}

const HELP = `docs-scout collector

  --mode daily|weekly     which run this is (default: daily)
  --dry-run               print the fact sheet instead of saving it; no notifications
  --source <id>           run one source only
  --reset <id|all>        forget what a source has already reported, then exit
  --quiet                 suppress per-source progress lines
  --html [path]           also write a readable web-page version of the same facts
  --read                  write that page and open it in the browser
`;

function loadConfig() {
  return loadProjectConfig({ root: ROOT });
}

async function loadSourceModule(sourceId) {
  const file = path.join(SOURCES_DIR, `${sourceId}.mjs`);
  if (!fs.existsSync(file)) {
    throw new Error(`config lists "${sourceId}" but ${path.relative(ROOT, file)} does not exist`);
  }
  const mod = await import(pathToFileURL(file).href);
  if (typeof mod.collect !== "function") {
    throw new Error(`${sourceId}.mjs does not export a collect() function — see sources/INTERFACE.md`);
  }
  if (mod.id && mod.id !== sourceId) {
    throw new Error(`${sourceId}.mjs declares id "${mod.id}" — the filename, the config key and the id must match`);
  }
  return mod;
}

/**
 * The fetch-and-diff loop, with no file I/O beyond state/ledger/churn — no fact
 * sheet written, no exit code decided. This is what the CLI below wraps, and
 * it is also what writer/daily.mjs calls directly: the writer needs the same
 * facts the collector would have written, in memory, without shelling out to
 * this file or re-parsing the plain-text sheet back into structured data.
 *
 * @param {object} input
 * @param {object} input.config   the loaded config.json
 * @param {"daily"|"weekly"} input.mode
 * @param {string} [input.only]   run one source only
 * @param {string} [input.now]    ISO instant, fixed for the whole run
 * @param {(msg:string)=>void} [input.say]  progress line, one per source
 * @param {string} [input.dataDir]  defaults to <repo>/data
 * @param {boolean} [input.dryRun]  read state/ledger/churn but never save them, so
 *   today's facts stay "new" for the real run. writer/daily.mjs --dry-run uses
 *   this; this file's own --dry-run deliberately does not (see the header).
 * @param {typeof loadSourceModule} [input.loadSource]  test seam
 * @returns {Promise<{facts:object[], sourceRows:object[], failures:object[], notes:string[], now:string}>}
 */
export async function collectAll({
  config,
  mode,
  only = null,
  now = new Date().toISOString(),
  say = () => {},
  dataDir = DATA,
  dryRun = false,
  loadSource = loadSourceModule,
} = {}) {
  const state = stateStore(path.join(dataDir, "state"));
  const ledger = ledgerStore(path.join(dataDir, "ledger"), config.ledger || {});
  const churn = churnStore(path.join(dataDir, "state", "churn.json"), config.churn || {});

  const entries = Object.entries(config.sources || {}).filter(([sid, cfg]) => {
    if (only && sid !== only) return false;
    if (cfg.enabled === false) return false;
    return (cfg.modes || ["daily", "weekly"]).includes(mode);
  });

  const facts = [];
  const sourceRows = [];
  const failures = [];
  const notes = [];

  for (const [sid, cfg] of entries) {
    const started = Date.now();
    let mod;
    try {
      mod = await loadSource(sid);
    } catch (err) {
      say(`  ${sid}: FAILED to load — ${err.message}`);
      failures.push({ id: sid, kind: "load", message: err.message });
      continue;
    }

    const sourceState = state.read(sid);
    const ctx = {
      cfg,
      config,
      http,
      state: sourceState,
      mode,
      now,
      log: (msg) => say(`  ${sid}: ${msg}`),
      fetchText: (url, opts = {}) => http.fetchText(url, { ...opts, http: config.http }),
      // Advisory only. An adapter may use this to avoid spending a follow-up
      // fetch on an item that is about to be discarded anyway. It must NOT be
      // used to filter the returned list — dedupe stays here, so that resetting
      // a source and re-running always reproduces the same output.
      isNew: (key) => ledger.isNew(sid, key),
      // Shared, namespaced to this source. A page that changes on every single
      // poll is noise, and this is how it goes quiet — see lib/churn.mjs.
      churn: {
        observe: (key, changed) => churn.observe(sid, key, changed, now),
        mutedKeys: () => churn.mutedKeys(sid, now),
      },
    };

    try {
      const result = await mod.collect(ctx);
      const items = Array.isArray(result?.items) ? result.items : [];
      const seenCount = Number.isFinite(result?.seenCount) ? result.seenCount : items.length;

      // The runner owns dedupe, never the adapter — see sources/INTERFACE.md rule 3.
      // Checked and recorded one item at a time, so a key repeated inside this
      // one run is kept once (first one wins) rather than becoming two facts.
      const fresh = [];
      for (const item of items) {
        if (!ledger.isNew(sid, item.key)) continue;
        ledger.record(sid, item.key, now);
        fresh.push(item);
        facts.push({
          source: sid,
          brief: item.brief || mod.brief,
          area: item.area || mod.area,
          tier: item.tier || mod.tier || "official",
          title: item.title,
          url: item.url,
          published: item.published,
          version: item.version,
          text: item.text || "",
          // Carried for the writer half only (alert dedup keys) — never rendered
          // onto the fact sheet, so this changes nothing about Sections 1–2.
          key: item.key || null,
        });
      }

      // Recording a fact as seen is only safe once it has been saved somewhere
      // Sunday can read it back. A dry run saves nothing, so it records nothing.
      if (!dryRun) {
        state.write(sid, sourceState);
        ledger.save(sid, now);
      }

      const status = fresh.length > 0 ? "ok" : "unchanged";
      const note = (result?.notes || []).join("; ") || null;
      sourceRows.push({ id: sid, status, newCount: fresh.length, seenCount, note });
      for (const n of result?.notes || []) notes.push(`${sid}: ${n}`);
      say(`  ${sid}: ${fresh.length} new / ${seenCount} seen  (${Date.now() - started}ms)`);
    } catch (err) {
      const kind = err?.kind || "error";
      say(`  ${sid}: FAILED (${kind}) — ${err?.message || err}`);
      failures.push({ id: sid, kind, message: String(err?.message || err) });
      sourceRows.push({ id: sid, status: "failed", newCount: 0, seenCount: 0, note: kind });
      // The source's state is deliberately NOT written on failure: a half-updated
      // ETag would make the next run think it had already seen what it never got.
    }
  }

  if (!dryRun) churn.save(now);

  return { facts, sourceRows, failures, notes, now };
}

export async function run(argv = []) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(HELP);
    return 0;
  }

  if (!["daily", "weekly"].includes(args.mode)) {
    process.stderr.write(`unknown --mode "${args.mode}" (expected daily or weekly)\n`);
    return 2;
  }

  const config = loadConfig();

  if (args.reset) {
    const state = stateStore(path.join(DATA, "state"));
    const ledger = ledgerStore(path.join(DATA, "ledger"), config.ledger || {});
    const churn = churnStore(path.join(DATA, "state", "churn.json"), config.churn || {});
    const ids = args.reset === "all" ? Object.keys(config.sources || {}) : [args.reset];
    for (const sid of ids) {
      state.clear(sid);
      ledger.clear(sid);
      churn.clear(sid);
      process.stdout.write(`reset ${sid}\n`);
    }
    churn.save(new Date().toISOString());
    return 0;
  }

  const now = new Date().toISOString();
  const say = (msg) => {
    if (!args.quiet) process.stderr.write(`${msg}\n`);
  };

  const enabledForMode = Object.entries(config.sources || {}).filter(([sid, cfg]) => {
    if (args.only && sid !== args.only) return false;
    if (cfg.enabled === false) return false;
    return (cfg.modes || ["daily", "weekly"]).includes(args.mode);
  });
  if (args.only && enabledForMode.length === 0) {
    process.stderr.write(`no enabled source "${args.only}" for mode ${args.mode}\n`);
    return 2;
  }

  const { facts, sourceRows, failures, notes } = await collectAll({
    config,
    mode: args.mode,
    only: args.only,
    now,
    say,
  });

  const sheet = renderFactSheet({
    facts,
    sources: sourceRows,
    failures,
    notes,
    mode: args.mode,
    generatedAt: now,
    maxBodyChars: config.factsheet?.maxBodyChars ?? 4000,
  });

  // The readable view is a rendering of the SAME in-memory facts, never a re-parse
  // of the text above, so the two cannot drift and disagree.
  if (args.html) {
    const dir = path.join(DATA, "facts");
    fs.mkdirSync(dir, { recursive: true });
    const htmlPath =
      args.html === "auto"
        ? path.join(dir, `${now.slice(0, 19).replace(/[:T]/g, "-")}-${args.mode}.html`)
        : path.resolve(args.html);
    fs.writeFileSync(
      htmlPath,
      renderFactSheetHtml({
        facts,
        sources: sourceRows,
        failures,
        mode: args.mode,
        generatedAt: now,
        maxBodyChars: config.factsheet?.maxBodyChars ?? 4000,
      }),
      "utf8",
    );
    say(`  readable version: ${htmlPath}`);
    if (args.open) execFile("/usr/bin/open", [htmlPath], () => {});
  }

  if (args.dryRun) {
    process.stdout.write(sheet);
  } else {
    const dir = path.join(DATA, "facts");
    fs.mkdirSync(dir, { recursive: true });
    const stem = `${now.slice(0, 19).replace(/[:T]/g, "-")}-${args.mode}`;
    const file = path.join(dir, `${stem}.txt`);
    fs.writeFileSync(file, sheet, "utf8");
    // The structured copy the Sunday brief reads back. A hand-run collection
    // consumes the same ledger the scheduled jobs do, so without this its facts
    // would never reach a brief. See writer/lib/factsArchive.mjs.
    saveFactsSidecar({ dataDir: DATA, stem, mode: args.mode, now, facts });
    process.stdout.write(`${file}\n`);
  }

  // A run where every source died is a failed run, and the exit code must say so
  // — that is what the launchd wrapper and the Watchman read.
  // A source that failed to load is in failures but has no row, so count both.
  const rowIds = new Set(sourceRows.map((r) => r.id));
  const loadFailures = failures.filter((f) => !rowIds.has(f.id)).length;
  if (failures.length > 0 && failures.length === sourceRows.length + loadFailures) return 1;
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  // process.exitCode, never process.exit(). A dry-run fact sheet is comfortably
  // larger than a pipe buffer, and process.exit() kills the process with that
  // write still queued — a full run once produced 65 facts and printed 38.
  // Setting the code and letting Node exit on its own flushes stdout first.
  run(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`docs-scout collector crashed: ${err?.stack || err}\n`);
      process.exitCode = 1;
    });
}
