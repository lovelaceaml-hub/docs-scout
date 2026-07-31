/**
 * These run against a throwaway local server rather than mocks, because the
 * behaviour under test IS the HTTP behaviour: what a 200 with the wrong
 * content-type does, what a 304 does, what a 429 does.
 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { fetchText, HttpError, contentHash, _internal } from "../collector/lib/http.mjs";

const FAST = { retries: 2, backoffMs: 5, maxBackoffMs: 20, timeoutMs: 3000 };

function serve(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test("a 200 with the wrong content-type is a failure, not a document", async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<!DOCTYPE html><html><body>Not found</body></html>");
  });
  try {
    await assert.rejects(
      () => fetchText(`${s.base}/feed.xml`, { expect: "xml", http: FAST }),
      (err) => {
        assert.ok(err instanceof HttpError);
        assert.equal(err.kind, "format");
        assert.match(err.message, /content-type "text\/html/);
        return true;
      },
    );
  } finally {
    await s.close();
  }
});

test("markdown promised, markdown delivered", async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { "content-type": "text/markdown; charset=utf-8" });
    res.end("# Real markdown\n");
  });
  try {
    const r = await fetchText(`${s.base}/page.md`, { expect: "markdown", http: FAST });
    assert.equal(r.status, 200);
    assert.match(r.body, /# Real markdown/);
  } finally {
    await s.close();
  }
});

test("fetchText refuses to run without an expect", async () => {
  await assert.rejects(() => fetchText("http://127.0.0.1:1/x", { http: FAST }), /without an `expect`/);
});

test("conditional GET: the etag is stored, sent back, and 304 short-circuits", async () => {
  let sawIfNoneMatch = null;
  const s = await serve((req, res) => {
    sawIfNoneMatch = req.headers["if-none-match"] ?? null;
    if (sawIfNoneMatch === '"v1"') {
      res.writeHead(304);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "application/xml", etag: '"v1"' });
    res.end("<feed/>");
  });
  try {
    const state = {};
    const first = await fetchText(`${s.base}/f.xml`, { expect: "xml", conditional: state, http: FAST });
    assert.equal(first.notModified, false);
    assert.equal(state.etag, '"v1"');

    const second = await fetchText(`${s.base}/f.xml`, { expect: "xml", conditional: state, http: FAST });
    assert.equal(second.notModified, true);
    assert.equal(second.body, "");
    assert.equal(sawIfNoneMatch, '"v1"');
  } finally {
    await s.close();
  }
});

test("404 throws by default and reports missing when allowed", async () => {
  const s = await serve((req, res) => {
    res.writeHead(404, { "content-type": "text/html" });
    res.end("nope");
  });
  try {
    await assert.rejects(() => fetchText(`${s.base}/x.md`, { expect: "markdown", http: FAST }), /HTTP 404/);
    const r = await fetchText(`${s.base}/x.md`, { expect: "markdown", allow404: true, http: FAST });
    assert.equal(r.missing, true);
    assert.equal(r.body, "");
  } finally {
    await s.close();
  }
});

test("an empty 200 is retried, and the retry's real body is used", async () => {
  let hits = 0;
  const s = await serve((req, res) => {
    hits += 1;
    res.writeHead(200, { "content-type": "application/xml" });
    res.end(hits === 1 ? "" : "<feed>real</feed>");
  });
  try {
    const r = await fetchText(`${s.base}/f.xml`, { expect: "xml", http: FAST });
    assert.equal(hits, 2);
    assert.match(r.body, /real/);
  } finally {
    await s.close();
  }
});

test("429 backs off and then succeeds", async () => {
  let hits = 0;
  const s = await serve((req, res) => {
    hits += 1;
    if (hits < 3) {
      res.writeHead(429, { "content-type": "text/plain", "retry-after": "0" });
      res.end("slow down");
      return;
    }
    res.writeHead(200, { "content-type": "application/xml" });
    res.end("<feed/>");
  });
  try {
    const r = await fetchText(`${s.base}/f.xml`, { expect: "xml", http: FAST });
    assert.equal(hits, 3);
    assert.equal(r.status, 200);
  } finally {
    await s.close();
  }
});

test("a 404 is never retried — it is not a flake", async () => {
  let hits = 0;
  const s = await serve((req, res) => {
    hits += 1;
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("gone");
  });
  try {
    await assert.rejects(() => fetchText(`${s.base}/x`, { expect: "text", http: FAST }));
    assert.equal(hits, 1);
  } finally {
    await s.close();
  }
});

test("retries are finite — a permanently broken source gives up loudly", async () => {
  let hits = 0;
  const s = await serve((req, res) => {
    hits += 1;
    res.writeHead(500, { "content-type": "text/plain" });
    res.end("boom");
  });
  try {
    await assert.rejects(() => fetchText(`${s.base}/x`, { expect: "text", http: FAST }), /HTTP 500/);
    assert.equal(hits, FAST.retries + 1);
  } finally {
    await s.close();
  }
});

test("content-type families", () => {
  const { familyMatches } = _internal;
  assert.ok(familyMatches("application/atom+xml; charset=utf-8", "xml"));
  assert.ok(familyMatches("application/rss+xml", "xml"));
  assert.ok(familyMatches("text/markdown; charset=utf-8", "markdown"));
  assert.ok(familyMatches("text/plain", "markdown"));
  assert.ok(!familyMatches("text/html; charset=utf-8", "markdown"));
  assert.ok(!familyMatches("text/html", "xml"));
  assert.ok(familyMatches("text/html; charset=utf-8", "html"));
});

test("retry-after accepts seconds and http dates", () => {
  const { retryAfterMs } = _internal;
  assert.equal(retryAfterMs("2"), 2000);
  assert.equal(retryAfterMs(null), null);
  assert.equal(retryAfterMs("garbage"), null);
  assert.ok(retryAfterMs(new Date(Date.now() + 5000).toUTCString()) > 0);
});

test("contentHash is stable and change-sensitive", async () => {
  const a = await contentHash("hello");
  assert.equal(a, await contentHash("hello"));
  assert.notEqual(a, await contentHash("hello "));
  assert.equal(a.length, 64);
});
