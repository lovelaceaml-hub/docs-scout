/**
 * The AI layer — drives Anthony's already-logged-in CLIs, headless.
 *
 * No API keys: every call shells out to a CLI installed on this Mac, so all of
 * it runs on subscriptions he already pays for (church-announcements/summary.js
 * and personal-plaud/app/ai.py do the same thing in their own languages — this
 * is the docs-scout copy of that pattern, kept in this one file per the plan).
 *
 * Every child is spawned with buildChildEnv(): an EMPTY environment plus an
 * explicit allowlist. This process may itself be running inside a Claude/Codex
 * session carrying ANTHROPIC_API_KEY / OPENAI_API_KEY / CLAUDE_* — if any of
 * that leaked into a spawned `claude`/`codex`/`agy`, the CLI would try to
 * authenticate the wrong way and fail (the-room hit this for real; see
 * orchestrator/lib/child.js). Starting empty and copying in only
 * HOME/USER/LOGNAME/TMPDIR is the fix, not a preference.
 *
 * Claude is run with the isolation flags personal-plaud's ai.py had to add
 * after a global CLAUDE.md + skill answered a task as Anthony's assistant
 * instead of doing the work: `--setting-sources ""` (no CLAUDE.md, no skills),
 * `--strict-mcp-config` (no connectors), a tool denylist as defence in depth,
 * `--no-session-persistence` (this text never becomes a saved session).
 *
 * Codex is `--ephemeral --ignore-user-config --ignore-rules`, reads its real
 * answer from `--output-last-message` (its stdout is a banner + echoed prompt
 * + a token count, not the answer). Subscription is exhausted until 4 Aug
 * 2026 — every caller in this project must tolerate codex failing forever;
 * nothing in the daily/weekly critical path depends on it (see Model-per-stage
 * in the plan: triage and alerts are both Claude).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { binDirs, findCli } from "./lib/cliPaths.mjs";

export class AiError extends Error {
  /** @param {string} provider @param {string} message */
  constructor(provider, message) {
    super(message);
    this.name = "AiError";
    this.provider = provider;
  }
}

function requireCli(name) {
  const bin = findCli(name);
  if (!bin) {
    throw new AiError(name, `${name} CLI not found in any of: ${binDirs().join(", ")}`);
  }
  return bin;
}

function buildChildEnv(extra = {}) {
  const env = {};
  for (const key of ["HOME", "USER", "LOGNAME", "TMPDIR"]) {
    const v = process.env[key];
    if (v != null && v !== "") env[key] = v;
  }
  env.HOME = env.HOME || os.homedir();
  env.LANG = process.env.LANG || "en_US.UTF-8";
  env.TERM = "dumb";
  env.SHELL = "/bin/zsh";
  env.PATH = binDirs().join(":");
  for (const [k, v] of Object.entries(extra)) {
    if (v != null) env[k] = String(v);
  }
  return env;
}

/**
 * Spawn one CLI as a detached child in its own process group (so a timeout can
 * signal the whole tree), write stdin, collect stdout/stderr, and resolve —
 * never reject on a non-zero exit, so callers can read stderr for a real error
 * message instead of catching a generic "process exited" throw.
 */
function runChild({ bin, args = [], stdinText = "", timeoutMs = 120000 }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, args, { env: buildChildEnv(), detached: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (err) {
      reject(err);
      return;
    }

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let killTimer = null;

    const kill = () => {
      const pid = child.pid;
      try {
        if (pid) process.kill(-pid, "SIGTERM");
      } catch {
        try {
          child.kill("SIGTERM");
        } catch {
          /* already gone */
        }
      }
      if (killTimer) return;
      killTimer = setTimeout(() => {
        try {
          if (pid) process.kill(-pid, "SIGKILL");
        } catch {
          try {
            child.kill("SIGKILL");
          } catch {
            /* already gone */
          }
        }
      }, 2000);
      if (typeof killTimer.unref === "function") killTimer.unref();
    };

    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    if (typeof timer.unref === "function") timer.unref();

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (d) => {
      stdout += d;
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (d) => {
      stderr += d;
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      reject(new AiError(path.basename(bin), `failed to start: ${err.message}`));
    });

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve({ code, signal, timedOut, stdout, stderr });
    });

    try {
      if (stdinText != null) child.stdin.write(stdinText);
      child.stdin.end();
    } catch {
      // stdin may already be closed if the child exited immediately
    }
  });
}

/** The bit of a CLI's stderr that is actually the error, not its whole transcript. */
function explainFailure(stderr) {
  const lines = String(stderr || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const picked = [];
  const seen = new Set();
  for (const line of lines) {
    const low = line.toLowerCase();
    if (low.startsWith("error") || low.startsWith("fatal") || low.slice(0, 40).includes("error:")) {
      if (!seen.has(line)) {
        seen.add(line);
        picked.push(line);
      }
    }
  }
  return (picked.length ? picked.join(" ") : String(stderr || "")).slice(0, 600);
}

// --- model catalogue -------------------------------------------------------

// Hardcoded because neither CLI can enumerate its own models. Antigravity's
// list is discovered at run time elsewhere in Anthony's projects (`agy
// models`) — nothing in this section calls antigravity, so that discovery is
// deliberately not duplicated here; a future section adds it when it is
// actually needed.
export const CLAUDE_MODELS = ["opus", "fable", "sonnet", "haiku"];
export const CODEX_MODELS = ["gpt-5.6-sol", "gpt-5.6-luna", "gpt-5.6-terra"];

/**
 * Deliberately NOT forgiving: a typo'd model must fail loudly, not silently
 * run as something else. This is also what makes the "bogus model" failure
 * mode testable — it throws before a process is ever spawned.
 */
export function validateModel(provider, model) {
  if (provider === "claude" && !CLAUDE_MODELS.includes(model)) {
    throw new AiError("claude", `unknown claude model "${model}"; choose one of ${CLAUDE_MODELS.join(", ")}`);
  }
  if (provider === "codex" && !CODEX_MODELS.includes(model)) {
    throw new AiError("codex", `unknown codex model "${model}"; choose one of ${CODEX_MODELS.join(", ")}`);
  }
}

// --- per-provider adapters ---------------------------------------------

const CLAUDE_ISOLATION = [
  "--setting-sources",
  "",
  "--strict-mcp-config",
  "--no-session-persistence",
  "--no-chrome",
  "--disallowed-tools",
  "Bash Read Write Edit Glob Grep WebFetch WebSearch Task NotebookEdit",
];

/** Headless Claude. `claude -p` reads the prompt from stdin in print mode. */
export async function runClaude(prompt, { model = "sonnet", timeoutMs = 120000 } = {}) {
  validateModel("claude", model);
  const bin = requireCli("claude");
  const args = ["-p", "--model", model, ...CLAUDE_ISOLATION];
  const { code, stdout, stderr, timedOut } = await runChild({ bin, args, stdinText: prompt, timeoutMs });
  if (timedOut) throw new AiError("claude", `timed out after ${timeoutMs}ms`);
  if (code !== 0) throw new AiError("claude", `exit ${code}: ${explainFailure(stderr)}`);
  const out = stdout.trim();
  if (!out) throw new AiError("claude", "returned an empty response");
  return out;
}

/**
 * Headless Codex, sandboxed read-only. Pass `outputSchemaFile` to enforce a
 * JSON Schema on the reply via `--output-schema` (real, CLI-side validation —
 * the strongest of the three providers' structured-output support). No
 * caller in this section uses that yet; it exists here for the guide/course
 * work in later sections, and the flag ordering matches the plan exactly.
 */
export async function runCodex(prompt, { model = "gpt-5.6-sol", timeoutMs = 120000, outputSchemaFile = null } = {}) {
  validateModel("codex", model);
  const bin = requireCli("codex");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-codex-"));
  try {
    const last = path.join(dir, "last.txt");
    const args = [
      "exec",
      "-m",
      model,
      "--sandbox",
      "read-only",
      "--ephemeral",
      "--ignore-user-config",
      "--ignore-rules",
      "-c",
      'model_reasoning_effort="low"',
    ];
    if (outputSchemaFile) args.push("--output-schema", outputSchemaFile);
    args.push("--output-last-message", last, "-");
    const { code, stdout, stderr, timedOut } = await runChild({ bin, args, stdinText: prompt, timeoutMs });
    if (timedOut) throw new AiError("codex", `timed out after ${timeoutMs}ms`);
    if (code !== 0) throw new AiError("codex", `exit ${code}: ${explainFailure(stderr)}`);
    // The file is the reliable channel; stdout (banner + echoed prompt) is only the fallback.
    if (fs.existsSync(last)) {
      const text = fs.readFileSync(last, "utf8").trim();
      if (text) return text;
    }
    const out = stdout.trim();
    if (!out) throw new AiError("codex", "returned an empty response");
    return out;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// macOS ARG_MAX is 1 MiB and agy takes its prompt on argv — headroom, not a
// limit expected to be hit, but E2BIG would otherwise surface as an opaque
// OSError.
const AGY_ARGV_LIMIT = 700_000;

/** Headless Antigravity (`agy -p`). --sandbox is deliberate: agy is agentic and can reach for tools. */
export async function runAntigravity(prompt, { model = null, timeoutMs = 120000 } = {}) {
  const bin = requireCli("agy");
  if (prompt.length > AGY_ARGV_LIMIT) {
    throw new AiError(
      "antigravity",
      `too long for the Antigravity CLI (${prompt.length.toLocaleString()} characters; the limit is ${AGY_ARGV_LIMIT.toLocaleString()})`,
    );
  }
  const args = ["-p", prompt, "--sandbox"];
  if (model) args.push("--model", model);
  // agy's own wait cap must not outlive ours, or it wins and we hang.
  args.push("--print-timeout", `${Math.max(Math.floor(timeoutMs / 1000) - 5, 30)}s`);
  const { code, stdout, stderr, timedOut } = await runChild({ bin, args, stdinText: "", timeoutMs });
  if (timedOut) throw new AiError("antigravity", `timed out after ${timeoutMs}ms`);
  if (code !== 0) throw new AiError("antigravity", `exit ${code}: ${explainFailure(stderr)}`);
  const out = stdout.trim();
  if (!out) throw new AiError("antigravity", "returned an empty response");
  return out;
}

/** Dispatch by provider name. */
export function run(provider, prompt, opts = {}) {
  if (provider === "claude") return runClaude(prompt, opts);
  if (provider === "codex") return runCodex(prompt, opts);
  if (provider === "antigravity") return runAntigravity(prompt, opts);
  throw new AiError(provider, `unknown AI provider "${provider}"`);
}

// --- structured output ------------------------------------------------------

function stripFence(text) {
  return String(text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

function extractJson(text) {
  const stripped = stripFence(text);
  try {
    return JSON.parse(stripped);
  } catch {
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(stripped.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * A shallow, hand-rolled shape check — not a full JSON Schema engine (zero
 * dependencies, and one is not needed for the flat shapes this project asks
 * for). `schema` is still a real JSON Schema object so it can be handed
 * verbatim to codex's `--output-schema` for actual enforcement there.
 */
export function validateShape(value, schema) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, errors: ["response is not a JSON object"] };
  }
  const errors = [];
  for (const key of schema?.required || []) {
    if (!(key in value)) errors.push(`missing required field "${key}"`);
  }
  for (const [key, spec] of Object.entries(schema?.properties || {})) {
    if (!(key in value)) continue;
    const actual = Array.isArray(value[key]) ? "array" : typeof value[key];
    if (spec?.type && actual !== spec.type) errors.push(`field "${key}" should be ${spec.type}, got ${actual}`);
  }
  return { ok: errors.length === 0, errors };
}

function jsonInstructions(schema) {
  return `\n\nRespond with ONLY a single JSON object — no markdown fence, no commentary before or after — matching this JSON Schema:\n${JSON.stringify(schema)}`;
}

/**
 * JSON-with-validate-retry-fallback, provider-agnostic. `run` is the actual
 * model call, already bound to a provider/model by the caller — for codex,
 * pass a `run` built from `runCodex(prompt, { outputSchemaFile })`, which
 * enforces the shape at the CLI level; for claude/agy there is no such flag,
 * so this prompts for JSON and validates the reply itself.
 *
 * Two JSON attempts, then `pipeFallback(run)` if it was given one — the
 * pipe-delimited line protocol nested outputs fall back to when even a
 * corrected retry could not produce valid JSON. Never throws; a total
 * failure with no fallback resolves `{ ok: false, value: null }` so a caller
 * always has something to check rather than a try/catch to write.
 *
 * @param {object} input
 * @param {(prompt:string)=>Promise<string>} input.run
 * @param {string} input.prompt        the task, without JSON-formatting instructions
 * @param {object} input.schema        JSON Schema — required[] + properties{type}
 * @param {(run:(p:string)=>Promise<string>)=>Promise<any>} [input.pipeFallback]
 * @param {(msg:string)=>void} [input.log]
 */
export async function runStructured({ run: callModel, prompt, schema, pipeFallback = null, log = () => {} }) {
  const jsonPrompt = `${prompt}${jsonInstructions(schema)}`;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const askPrompt =
      attempt === 1
        ? jsonPrompt
        : `${jsonPrompt}\n\nYour previous reply was not valid JSON matching that shape. Reply again with ONLY the JSON object.`;
    let raw;
    try {
      raw = await callModel(askPrompt);
    } catch (err) {
      log(`structured attempt ${attempt} failed to run: ${err.message}`);
      continue;
    }
    const parsed = extractJson(raw);
    if (!parsed) {
      log(`structured attempt ${attempt}: response was not valid JSON`);
      continue;
    }
    const { ok, errors } = validateShape(parsed, schema);
    if (ok) return { ok: true, value: parsed, attempt, usedFallback: false };
    log(`structured attempt ${attempt}: JSON parsed but failed schema — ${errors.join("; ")}`);
  }

  if (!pipeFallback) return { ok: false, value: null, usedFallback: false };

  log("structured: both JSON attempts failed — falling back to the pipe-delimited protocol");
  try {
    const value = await pipeFallback(callModel);
    return { ok: value != null, value, usedFallback: true };
  } catch (err) {
    log(`structured: pipe fallback failed too — ${err.message}`);
    return { ok: false, value: null, usedFallback: true };
  }
}

export const _internal = { extractJson, explainFailure, buildChildEnv, runChild };
