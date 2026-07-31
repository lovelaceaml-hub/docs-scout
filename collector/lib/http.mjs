/**
 * The one way this project talks to the network.
 *
 * Three rules here are not preferences — each one exists because a source we
 * actually depend on breaks without it:
 *
 *   1. NEVER TRUST HTTP 200. Several of our sources answer 200 with an HTML
 *      error page where markdown or XML was promised (lmstudio.ai/feed.xml,
 *      docs.claude.com/en/release-notes/claude-code.md, stability.ai's
 *      /news/rss.xml). A 200-plus-wrong-content-type is a FAILURE, loudly, not
 *      a document to parse. Every call must declare what it expects.
 *
 *   2. CONDITIONAL GET. Most of these pages are polled daily and change
 *      monthly. ETag / Last-Modified turn that into a 304 and keep us welcome
 *      on servers we do not own.
 *
 *   3. RETRY WITH BACKOFF. Reddit hands out empty 429s at random even when you
 *      are behaving. One retry loop here means no adapter has to grow its own.
 *
 * Native fetch only — this project has zero npm dependencies on purpose.
 */

export class HttpError extends Error {
  /** @param kind "status" | "format" | "empty" | "network" | "timeout" */
  constructor(message, kind, meta = {}) {
    super(message);
    this.name = "HttpError";
    this.kind = kind;
    Object.assign(this, meta);
  }
}

const DEFAULTS = {
  userAgent: "docs-scout/1.0",
  timeoutMs: 30000,
  retries: 3,
  backoffMs: 1500,
  maxBackoffMs: 30000,
};

/** Content-type families, so adapters say `expect: "xml"` not a MIME list. */
const FAMILIES = {
  xml: ["xml", "rss", "atom"],
  markdown: ["markdown", "text/plain", "text/x-markdown"],
  html: ["text/html", "application/xhtml"],
  json: ["json"],
  text: ["text/", "xml", "json"],
};

function familyMatches(contentType, expect) {
  const ct = (contentType || "").toLowerCase();
  const wanted = Array.isArray(expect) ? expect : [expect];
  for (const w of wanted) {
    const needles = FAMILIES[w] || [String(w).toLowerCase()];
    if (needles.some((n) => ct.includes(n))) return true;
  }
  return false;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Retry-After is either seconds or an HTTP date. Both appear in the wild.
 * Returns milliseconds, or null when the header is absent or nonsense.
 */
function retryAfterMs(header) {
  if (!header) return null;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 120000);
  const when = Date.parse(header);
  if (Number.isFinite(when)) return Math.min(Math.max(when - Date.now(), 0), 120000);
  return null;
}

function shouldRetry(status) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/**
 * Fetch one URL as text.
 *
 * @param {string} url
 * @param {object} opts
 * @param {string|string[]} opts.expect  REQUIRED. "xml" | "markdown" | "html" | "json" | "text"
 *                                        or a raw MIME substring. Asserted against the response.
 * @param {object|null} opts.conditional A mutable `{ etag, lastModified }` bag, normally the
 *                                        source's saved state. Read for request headers and
 *                                        UPDATED IN PLACE on a 200 so the caller just persists it.
 * @param {boolean} opts.allow404        Return `{ missing: true }` instead of throwing on 404.
 * @returns {Promise<{status, notModified, missing, body, contentType, finalUrl, etag, lastModified}>}
 */
export async function fetchText(url, opts = {}) {
  const cfg = { ...DEFAULTS, ...(opts.http || {}) };
  const { expect, conditional = null, allow404 = false, accept, headers: extraHeaders } = opts;

  if (!expect) {
    throw new HttpError(`fetchText(${url}) called without an \`expect\` content type`, "format", { url });
  }

  let attempt = 0;
  let lastError = null;

  while (attempt <= cfg.retries) {
    if (attempt > 0) {
      const wait = Math.min(cfg.backoffMs * 2 ** (attempt - 1), cfg.maxBackoffMs);
      await sleep(lastError?.retryAfterMs ?? wait);
    }
    attempt += 1;

    const headers = {
      "user-agent": cfg.userAgent,
      accept: accept || "*/*",
      "accept-encoding": "gzip, deflate",
      ...(extraHeaders || {}),
    };
    if (conditional?.etag) headers["if-none-match"] = conditional.etag;
    if (conditional?.lastModified) headers["if-modified-since"] = conditional.lastModified;

    let res;
    try {
      res = await fetch(url, {
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      const kind = err?.name === "TimeoutError" || err?.name === "AbortError" ? "timeout" : "network";
      lastError = new HttpError(`${kind} fetching ${url}: ${err?.message || err}`, kind, { url });
      continue;
    }

    if (res.status === 304) {
      return {
        status: 304,
        notModified: true,
        missing: false,
        body: "",
        contentType: res.headers.get("content-type") || "",
        finalUrl: res.url || url,
        etag: conditional?.etag ?? null,
        lastModified: conditional?.lastModified ?? null,
      };
    }

    if (res.status === 404 && allow404) {
      return {
        status: 404,
        notModified: false,
        missing: true,
        body: "",
        contentType: res.headers.get("content-type") || "",
        finalUrl: res.url || url,
        etag: null,
        lastModified: null,
      };
    }

    if (!res.ok) {
      const err = new HttpError(`HTTP ${res.status} from ${url}`, "status", { url, status: res.status });
      if (shouldRetry(res.status)) {
        err.retryAfterMs = retryAfterMs(res.headers.get("retry-after"));
        lastError = err;
        continue;
      }
      throw err;
    }

    const contentType = res.headers.get("content-type") || "";
    const body = await res.text();

    // Rule 1. Assert BEFORE anyone tries to parse this.
    if (!familyMatches(contentType, expect)) {
      throw new HttpError(
        `${url} returned HTTP 200 with content-type "${contentType}" — expected ${JSON.stringify(expect)}. ` +
          `Treating a wrong-type 200 as a failure on purpose; do not parse it.`,
        "format",
        { url, contentType, status: 200, bodyStart: body.slice(0, 200) },
      );
    }

    // An empty 200 is a failure too — Reddit does this under load.
    if (body.trim() === "") {
      const err = new HttpError(`${url} returned an empty body with HTTP 200`, "empty", { url });
      lastError = err;
      continue;
    }

    const etag = res.headers.get("etag");
    const lastModified = res.headers.get("last-modified");
    if (conditional) {
      conditional.etag = etag || null;
      conditional.lastModified = lastModified || null;
    }

    return {
      status: res.status,
      notModified: false,
      missing: false,
      body,
      contentType,
      finalUrl: res.url || url,
      etag: etag || null,
      lastModified: lastModified || null,
    };
  }

  throw lastError || new HttpError(`gave up fetching ${url}`, "network", { url });
}

/** Stable content hash, for pages that offer no ETag. */
export async function contentHash(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const _internal = { familyMatches, retryAfterMs, shouldRetry };
