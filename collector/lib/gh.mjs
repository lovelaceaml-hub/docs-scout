/**
 * Talking to GitHub through the `gh` CLI instead of raw HTTPS.
 *
 * Why the CLI and not fetch: `gh` already holds Anthony's token in the macOS
 * keyring, which means this repo never stores, reads or logs a credential —
 * and an authenticated caller gets 5,000 requests an hour instead of 60. The
 * unauthenticated limit would be exhausted by a single weekly run.
 *
 * Everything here returns parsed JSON or throws. `gh`'s own stderr is carried
 * into the error message because that is where "rate limit exceeded" and "not
 * found" actually say so — but the argv is NOT echoed on failure, since a
 * future caller could put something sensitive in a query string.
 *
 * launchd starts the jobs with a near-empty PATH, so `gh` is resolved by
 * probing the same directories writer/lib/cliPaths.mjs probes. That list is
 * duplicated rather than imported on purpose: sources/INTERFACE.md forbids the
 * collector reaching into writer/, and this is the one place the rule costs
 * anything.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";

const HOME = os.homedir();
const SEARCH_DIRS = [path.join(HOME, ".local", "bin"), "/usr/local/bin", "/opt/homebrew/bin", "/usr/bin"];

export class GhError extends Error {
  constructor(message, kind, meta = {}) {
    super(message);
    this.name = "GhError";
    this.kind = kind; // "missing" | "exec" | "format" | "timeout"
    Object.assign(this, meta);
  }
}

let cachedPath;

/** Absolute path to `gh`, or null when it is not installed. */
export function findGh() {
  if (cachedPath !== undefined) return cachedPath;
  cachedPath = null;
  for (const dir of SEARCH_DIRS) {
    const cand = path.join(dir, "gh");
    try {
      fs.accessSync(cand, fs.constants.X_OK);
      cachedPath = cand;
      break;
    } catch {
      /* keep looking */
    }
  }
  return cachedPath;
}

/** Test seam — lets the suite run without gh installed, and without a network. */
export function _setGhPath(p) {
  cachedPath = p;
}

function runGh(args, { timeoutMs = 60000, exec = execFile } = {}) {
  const bin = findGh();
  if (!bin) {
    return Promise.reject(
      new GhError("the `gh` CLI is not installed — GitHub community sources cannot run without it", "missing"),
    );
  }
  return new Promise((resolve, reject) => {
    exec(
      bin,
      args,
      { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GH_PAGER: "cat", CLICOLOR: "0" } },
      (err, stdout, stderr) => {
        if (err) {
          const kind = err.killed || err.signal ? "timeout" : "exec";
          const detail = String(stderr || err.message || "").trim().split("\n").slice(0, 3).join(" ");
          reject(new GhError(`gh failed (${kind}): ${detail || "no output"}`, kind));
          return;
        }
        resolve(String(stdout || ""));
      },
    );
  });
}

function parse(out, what) {
  const text = out.trim();
  if (!text) throw new GhError(`gh returned nothing for ${what}`, "format");
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new GhError(`gh returned unparseable JSON for ${what}: ${err.message}`, "format", {
      bodyStart: text.slice(0, 200),
    });
  }
}

/**
 * `gh api <endpoint>` with query parameters.
 *
 * @param {string} endpoint  e.g. "search/issues" or "repos/openai/codex/contents/docs"
 * @param {object} opts
 * @param {Record<string,string>} [opts.params]  passed as -f name=value (GET query string)
 * @param {number} [opts.timeoutMs]
 * @returns {Promise<any>}
 */
export async function ghApi(endpoint, { params = {}, timeoutMs, exec } = {}) {
  const args = ["api", "-X", "GET", endpoint, "-H", "Accept: application/vnd.github+json"];
  for (const [k, v] of Object.entries(params)) args.push("-f", `${k}=${v}`);
  return parse(await runGh(args, { timeoutMs, exec }), endpoint);
}

/**
 * `gh api graphql -f query=…`, returning the `data` object.
 *
 * GraphQL answers HTTP 200 with an `errors` array when the query is wrong, so
 * a successful exit code proves nothing — that case is turned into a throw
 * here rather than handed to an adapter as an empty result.
 */
export async function ghGraphQL(query, { timeoutMs, exec } = {}) {
  const body = parse(await runGh(["api", "graphql", "-f", `query=${query}`], { timeoutMs, exec }), "graphql");
  if (Array.isArray(body.errors) && body.errors.length > 0) {
    throw new GhError(`graphql error: ${body.errors.map((e) => e.message).join("; ")}`, "exec");
  }
  if (!body.data) throw new GhError("graphql response carried no data", "format");
  return body.data;
}

/** Escape a string for embedding in a GraphQL string literal. */
export function gqlString(value) {
  return JSON.stringify(String(value ?? ""));
}
