/**
 * Brief C — the AI-news half. No network, no `gh`, no token.
 *
 * A good number of these tests exist to pin a trap that was verified live on
 * 2026-07-31 and that a later tidy-up would happily reintroduce: the feeds and
 * pages that answer HTTP 200 with the wrong thing, the openai.com article wall,
 * llama.cpp's ten-releases-a-day, and the fact that "July 2026" is a month
 * heading and must never become a release entry.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as datedpage from "../collector/lib/datedpage.mjs";
import * as feedsSrc from "../collector/sources/ai-news-feeds.mjs";
import * as pagesSrc from "../collector/sources/ai-news-pages.mjs";
import * as releaseNotes from "../collector/sources/release-notes.mjs";
import * as xTimeline from "../collector/sources/x-timeline.mjs";
import * as ghReleases from "../collector/sources/github-releases.mjs";
import * as awesome from "../collector/sources/awesome-lists.mjs";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const NOW = "2026-07-31T12:00:00.000Z";

/** A ctx whose fetchText answers from a table and records what it was asked for. */
function ctxFor(cfg, responses, { state = {}, mode = "weekly", isNew = () => true } = {}) {
  const requested = [];
  const logged = [];
  return {
    cfg,
    config: {},
    state,
    mode,
    now: NOW,
    requested,
    logged,
    log: (m) => logged.push(m),
    isNew,
    churn: { observe: () => ({ muted: false, justMuted: false, streak: 0 }), mutedKeys: () => [] },
    async fetchText(url, opts = {}) {
      requested.push(url);
      const hit = responses[url];
      if (!hit) throw Object.assign(new Error(`HTTP 404 from ${url}`), { kind: "status" });
      if (hit.throws) throw Object.assign(new Error(hit.throws), { kind: hit.kind || "status" });
      return {
        status: 200,
        notModified: Boolean(hit.notModified),
        missing: Boolean(hit.missing),
        body: hit.body ?? "",
        contentType: hit.contentType ?? "application/rss+xml",
        finalUrl: hit.finalUrl || url,
      };
    },
  };
}

/* ─────────────────────────── dated pages ─────────────────────────── */

test("a date heading is recognised in the forms these publishers actually use", () => {
  assert.equal(datedpage.parseHeadingDate("July 24, 2026"), "2026-07-24");
  assert.equal(datedpage.parseHeadingDate("Jul 24, 2026"), "2026-07-24");
  assert.equal(datedpage.parseHeadingDate("24 July 2026"), "2026-07-24");
  assert.equal(datedpage.parseHeadingDate("2026-07-24"), "2026-07-24");
  assert.equal(datedpage.parseHeadingDate("July 1st, 2026"), "2026-07-01");
});

test("a MONTH heading is not a date — it would swallow every entry beneath it", () => {
  assert.equal(datedpage.parseHeadingDate("July 2026"), null);
  assert.equal(datedpage.parseHeadingDate("Release notes"), null);
  assert.equal(datedpage.parseHeadingDate("SDK Releases"), null);
  assert.equal(datedpage.parseHeadingDate("July 32, 2026"), null);
});

test("markdown release notes split into dated entries, newest first", () => {
  const entries = datedpage.datedEntries(read("release-notes.md"), "markdown");
  assert.deepEqual(entries.map((e) => e.date), ["2026-07-24", "2026-07-08"]);
  assert.match(entries[0].text, /breaking change/);
  assert.ok(!entries.some((e) => /month heading/.test(e.text)));
});

test("html release notes keep sub-headings inside their dated entry", () => {
  const entries = datedpage.datedEntries(read("release-notes.html"), "html");
  assert.deepEqual(entries.map((e) => e.date), ["2026-07-24", "2026-07-14", "2026-06-30"]);
  // "Admin" is an <h4> under the July 14 <h3> and must not become its own entry.
  assert.match(entries[1].text, /HIPAA/);
  assert.match(entries[1].text, /Admin/);
  // June 12's body is a single character — a table-of-contents link, not an entry.
  assert.ok(!entries.some((e) => e.date === "2026-06-12"));
});

test("the same date appearing twice on a page is joined, not reported twice", () => {
  const html = `<h2>July 5, 2026</h2><p>${"a".repeat(60)}</p><h2>July 5, 2026</h2><p>${"b".repeat(60)}</p>`;
  const entries = datedpage.datedEntries(html, "html");
  assert.equal(entries.length, 1);
  assert.match(entries[0].text, /a{60}/);
  assert.match(entries[0].text, /b{60}/);
});

/* ─────────────────────────── release-notes source ─────────────────────────── */

const RN_CFG = {
  windowDays: 45,
  maxPerPage: 6,
  pages: [{ id: "notes", label: "Platform", url: "https://example.test/notes.md", format: "markdown" }],
};

test("a release-notes page's first look is silent, and the next run reports only what is new", async () => {
  const state = {};
  const body = read("release-notes.md");
  const first = ctxFor(RN_CFG, { "https://example.test/notes.md": { body, contentType: "text/markdown" } }, { state });
  const seeded = await releaseNotes.collect(first);
  assert.equal(seeded.items.length, 0);
  assert.match(seeded.notes.join(" "), /first look/);

  const grown = body.replace("### July 24, 2026", "### July 30, 2026\n\n* A brand new entry landed today.\n\n### July 24, 2026");
  const second = ctxFor(RN_CFG, { "https://example.test/notes.md": { body: grown, contentType: "text/markdown" } }, { state });
  const run = await releaseNotes.collect(second);
  assert.equal(run.items.length, 1);
  assert.match(run.items[0].title, /July 30, 2026/);
  assert.equal(run.items[0].key, "release-notes:notes:2026-07-30");
});

test("an entry edited after we reported it comes back marked (revised), with a new key", async () => {
  const state = {};
  const body = read("release-notes.md");
  const url = "https://example.test/notes.md";
  await releaseNotes.collect(ctxFor(RN_CFG, { [url]: { body, contentType: "text/markdown" } }, { state }));

  const edited = body.replace("a breaking change.", "a breaking change. CORRECTION: it also affects effort max.");
  const run = await releaseNotes.collect(ctxFor(RN_CFG, { [url]: { body: edited, contentType: "text/markdown" } }, { state }));
  assert.equal(run.items.length, 1);
  assert.match(run.items[0].title, /\(revised\)/);
  assert.match(run.items[0].key, /^release-notes:notes:2026-07-24#/);
  assert.match(run.items[0].text, /already reported/);
});

test("a release-notes page with no dated headings is a failure, never a quiet week", async () => {
  const cfg = { ...RN_CFG, pages: [{ ...RN_CFG.pages[0], format: "html", url: "https://example.test/p" }] };
  const ctx = ctxFor(cfg, { "https://example.test/p": { body: "<h1>Release notes</h1><p>We redesigned this page.</p>", contentType: "text/html" } });
  await assert.rejects(() => releaseNotes.collect(ctx), /no dated headings/);
});

test("release-notes reports a page that has moved to a new address", async () => {
  const ctx = ctxFor(RN_CFG, {
    "https://example.test/notes.md": {
      body: read("release-notes.md"),
      contentType: "text/markdown",
      finalUrl: "https://elsewhere.test/overview.md",
    },
  });
  const run = await releaseNotes.collect(ctx);
  assert.match(run.notes.join(" "), /now served from https:\/\/elsewhere\.test\/overview\.md/);
});

/* ─────────────────────────── ai-news-feeds ─────────────────────────── */

test("a feed only runs in the modes it is configured for", async () => {
  const cfg = {
    feeds: [
      { id: "daily-one", url: "https://a.test/f", modes: ["daily", "weekly"] },
      { id: "weekly-only", url: "https://b.test/f", modes: ["weekly"] },
    ],
  };
  const responses = { "https://a.test/f": { body: read("ai-news-feed.xml") }, "https://b.test/f": { body: read("ai-news-feed.xml") } };
  const daily = ctxFor(cfg, responses, { mode: "daily" });
  await feedsSrc.collect(daily);
  assert.deepEqual(daily.requested, ["https://a.test/f"]);
});

test("the keyword filter keeps the AI posts and drops the iPhone cases", async () => {
  const cfg = {
    feeds: [{ id: "mac", url: "https://a.test/f", keywords: ["AI", "Apple Intelligence", "ChatGPT"], maxItems: 10 }],
  };
  const ctx = ctxFor(cfg, { "https://a.test/f": { body: read("ai-news-feed.xml") } });
  const run = await feedsSrc.collect(ctx);
  assert.deepEqual(run.items.map((i) => i.title), ["Apple Intelligence gets a new trick"]);
  assert.equal(run.seenCount, 3);
});

test('"AI" matches as a word, not inside "said" or "available"', () => {
  const re = feedsSrc.keywordFilter(["AI"]);
  assert.ok(feedsSrc.matchesKeywords({ title: "Apple's AI strategy" }, re));
  assert.ok(!feedsSrc.matchesKeywords({ title: "Everything he said is available now" }, re));
});

test("a thin item is followed for its full text; a fat one is not", async () => {
  const cfg = {
    feeds: [{ id: "blog", url: "https://a.test/f", follow: true, maxItems: 5 }],
    minBodyChars: 400,
  };
  const ctx = ctxFor(cfg, {
    "https://a.test/f": { body: read("ai-news-feed.xml") },
    "https://example.test/blog/apple-intelligence": { body: read("news-article.html"), contentType: "text/html" },
    "https://example.test/blog/cases": { body: read("news-article.html"), contentType: "text/html" },
  });
  const run = await feedsSrc.collect(ctx);
  // The version-9 item carried a real content:encoded body, so it was left alone.
  assert.ok(!ctx.requested.includes("https://example.test/blog/version-9"));
  assert.ok(ctx.requested.includes("https://example.test/blog/apple-intelligence"));
  assert.match(run.items.find((i) => /Apple Intelligence/.test(i.title)).text, /thoughtful and proactive/);
});

test("a follow-up that is blocked leaves the headline standing and says so", async () => {
  const cfg = { feeds: [{ id: "blog", url: "https://a.test/f", follow: true, maxItems: 5 }], minBodyChars: 400 };
  const ctx = ctxFor(cfg, {
    "https://a.test/f": { body: read("ai-news-feed.xml") },
    "https://example.test/blog/apple-intelligence": { throws: "HTTP 403", kind: "status" },
    "https://example.test/blog/cases": { throws: "HTTP 403", kind: "status" },
  });
  const run = await feedsSrc.collect(ctx);
  assert.equal(run.items.length, 3);
  assert.match(run.notes.join(" "), /could not be read/);
});

test("feeds sharing a dedupeGroup key on the article url, so a cross-posted story is told once", () => {
  const a = { id: "gemini-blog", dedupeGroup: "blog.google" };
  const b = { id: "google-ai-blog", dedupeGroup: "blog.google" };
  const item = { key: "guid-a", url: "https://blog.google/x/y/?utm=rss" };
  const same = { key: "guid-b", url: "https://blog.google/x/y" };
  assert.equal(feedsSrc.itemKey(a, item), feedsSrc.itemKey(b, same));
  assert.notEqual(feedsSrc.itemKey({ id: "one" }, item), feedsSrc.itemKey({ id: "two" }, item));
});

test("one dead feed is a note; every feed dead is a failed source", async () => {
  const cfg = { feeds: [{ id: "ok", url: "https://a.test/f" }, { id: "dead", url: "https://b.test/f" }] };
  const ok = ctxFor(cfg, { "https://a.test/f": { body: read("ai-news-feed.xml") } });
  const run = await feedsSrc.collect(ok);
  assert.ok(run.items.length > 0);
  assert.match(run.notes.join(" "), /FAILED dead/);

  const allDead = ctxFor(cfg, {});
  await assert.rejects(() => feedsSrc.collect(allDead), /every AI-news feed failed/);
});

test("a feed that parses to zero items is reported, not recorded as a quiet week", async () => {
  const cfg = { feeds: [{ id: "shape-changed", url: "https://a.test/f" }] };
  const ctx = ctxFor(cfg, { "https://a.test/f": { body: "<html><body>we moved</body></html>" } });
  await assert.rejects(() => feedsSrc.collect(ctx), /parsed 0 items/);
});

/* ─────────────────────────── ai-news-pages ─────────────────────────── */

const PAGES_CFG = {
  sites: [
    {
      id: "news",
      label: "Example",
      url: "https://example.test/news",
      include: "^https://example\\.test/news/[a-z0-9-]+$",
      categories: ["Product", "Announcements"],
      maxPerRun: 4,
    },
  ],
};

test("a news listing seeds silently, then reports and reads the post that appears", async () => {
  const state = {};
  const listing = read("news-listing.html");
  const responses = {
    "https://example.test/news": { body: listing, contentType: "text/html" },
    "https://example.test/news/model-5": { body: read("news-article.html"), contentType: "text/html" },
    "https://example.test/news/open-weights": { body: read("news-article.html"), contentType: "text/html" },
    "https://example.test/news/whats-next": { body: read("news-article.html"), contentType: "text/html" },
  };
  const first = await pagesSrc.collect(ctxFor(PAGES_CFG, responses, { state }));
  assert.equal(first.items.length, 0);
  assert.match(first.notes.join(" "), /first look — 2 posts/);

  const grown = listing.replace(
    "<a href=\"/careers\">",
    "<a href=\"/news/whats-next\"><div>Jul 31, 2026</div><div>Product</div><div>What comes next</div></a><a href=\"/careers\">",
  );
  const run = await pagesSrc.collect(
    ctxFor(PAGES_CFG, { ...responses, "https://example.test/news": { body: grown, contentType: "text/html" } }, { state }),
  );
  assert.equal(run.items.length, 1);
  assert.equal(run.items[0].url, "https://example.test/news/whats-next");
  assert.match(run.items[0].text, /thoughtful and proactive/);
});

test("the date and the category chip come off the card's run-together label", () => {
  assert.equal(pagesSrc.dateFromLabel("Jul 24, 2026Product Introducing Model 5"), "2026-07-24");
  assert.equal(pagesSrc.dateFromLabel("AnnouncementsJul 9, 2026 Inviting hard questions"), "2026-07-09");
  assert.equal(pagesSrc.dateFromLabel("no date here"), null);
  assert.equal(pagesSrc.cleanLabel("Jul 24, 2026Product Introducing Model 5", ["Product"]), "Introducing Model 5");
});

test("a listing whose markup stops yielding links is a failure, not an empty week", async () => {
  const ctx = ctxFor(PAGES_CFG, { "https://example.test/news": { body: "<html><body><p>hi</p></body></html>", contentType: "text/html" } });
  await assert.rejects(() => pagesSrc.collect(ctx), /no post links/);
});

/* ─────────────────────────── x-timeline ─────────────────────────── */

const X_CFG = {
  mirrors: ["https://mirror-one.test", "https://mirror-two.test"],
  windowDays: 8,
  maxPerHandle: 3,
  thresholds: { minScore: 500, minComments: 200 },
  handles: [{ handle: "tester", label: "Tester", area: "codex", brief: "ai-tools" }],
};

test("counts are read the way Nitter writes them", () => {
  assert.equal(xTimeline.parseCount("1,688"), 1688);
  assert.equal(xTimeline.parseCount("21,217"), 21217);
  assert.equal(xTimeline.parseCount("1.6K"), 1600);
  assert.equal(xTimeline.parseCount(""), null);
});

test("pinned posts and retweets are skipped; real posts keep their numbers", () => {
  const posts = xTimeline.parseTimeline(read("nitter-timeline.html"), { handle: "tester", mirror: "https://m.test" });
  assert.deepEqual(posts.map((p) => p.id), ["1002", "1003"]);
  assert.equal(posts[0].metrics.score, 21217);
  assert.equal(posts[0].metrics.comments, 3362);
  assert.equal(posts[0].published, "2026-07-30T04:53:00.000Z");
  assert.match(posts[0].text, /Usage limits have been reset/);
});

test("the threshold keeps the post everyone read and drops the quiet aside", async () => {
  const ctx = ctxFor(X_CFG, { "https://mirror-one.test/tester": { body: read("nitter-timeline.html"), contentType: "text/html" } });
  const run = await xTimeline.collect(ctx);
  assert.equal(run.items.length, 1);
  assert.equal(run.items[0].key, "x:1002");
  assert.match(run.items[0].text, /21217 points/);
  // The x.com link is what a person wants; the mirror is offered as the way in.
  assert.equal(run.items[0].url, "https://x.com/tester/status/1002");
  assert.match(run.items[0].text, /mirror-one\.test/);
});

test("a dead mirror falls through to the next one and says which was used", async () => {
  const ctx = ctxFor(X_CFG, {
    "https://mirror-one.test/tester": { throws: "HTTP 429", kind: "status" },
    "https://mirror-two.test/tester": { body: read("nitter-timeline.html"), contentType: "text/html" },
  });
  const run = await xTimeline.collect(ctx);
  assert.equal(run.items.length, 1);
  assert.match(run.notes.join(" "), /fallback mirror https:\/\/mirror-two\.test/);
});

test("a mirror that answers with no readable posts is a failure, not a quiet week", async () => {
  const ctx = ctxFor(X_CFG, {
    "https://mirror-one.test/tester": { body: "<html><body>Instance has been rate limited.</body></html>", contentType: "text/html" },
    "https://mirror-two.test/tester": { body: "<html><body>Instance has been rate limited.</body></html>", contentType: "text/html" },
  });
  await assert.rejects(() => xTimeline.collect(ctx), /no readable posts/);
});

/* ─────────────────────── caps on the AI-news repos and lists ─────────────────────── */

test("llama.cpp is weekly and capped at one — ten builds a day cannot reach the brief", async () => {
  const atom = read("github-releases.atom");
  const cfg = {
    repos: [
      { repo: "ggml-org/llama.cpp", area: "local-ai", brief: "ai-news", modes: ["weekly"], maxItems: 1 },
    ],
  };
  const url = "https://github.com/ggml-org/llama.cpp/releases.atom";

  const daily = ctxFor(cfg, { [url]: { body: atom } }, { mode: "daily" });
  const skipped = await ghReleases.collect(daily);
  assert.equal(skipped.items.length, 0);
  assert.deepEqual(daily.requested, []);

  const weekly = ctxFor(cfg, { [url]: { body: atom } }, { mode: "weekly" });
  const run = await ghReleases.collect(weekly);
  assert.equal(run.items.length, 1);
  assert.match(run.notes.join(" "), /more in the feed/);
});

test("a monthly list is not re-checked the following week", async () => {
  const cfg = { lists: [{ repo: "jaywcjlove/awesome-mac", minDaysBetween: 28 }] };
  const state = { lists: { "jaywcjlove/awesome-mac": { lastChecked: "2026-07-25T00:00:00.000Z", seeded: true, sha: "x" } } };
  const calls = [];
  const ctx = {
    ...ctxFor(cfg, {}, { state }),
    gh: { ghApi: async (e) => { calls.push(e); return { sha: "x" }; } },
  };
  const run = await awesome.collect(ctx);
  assert.deepEqual(calls, []);
  assert.match(run.notes.join(" "), /next check after 28/);
});

/* ─────────────────────── the dead URLs stay dead ─────────────────────── */

/** Every string the config would actually FETCH — notes and comments excluded. */
function configuredUrls(node, key = "") {
  if (typeof node === "string") return /^_/.test(key) ? [] : [node];
  if (Array.isArray(node)) return node.flatMap((v) => configuredUrls(v, key));
  if (node && typeof node === "object") {
    return Object.entries(node).flatMap(([k, v]) => (/^_/.test(k) ? [] : configuredUrls(v, k)));
  }
  return [];
}

test("no source is configured against a URL that was verified as a 200-but-wrong trap", () => {
  const config = JSON.parse(read("../../config/config.json"));
  // Only real values — the `_note` fields deliberately NAME these traps so the
  // next person does not rediscover them, and matching those would be a false
  // alarm that trains everyone to ignore this test.
  const json = configuredUrls(config.sources).join("\n");
  // Each of these answers HTTP 200 with HTML where a feed or markdown was
  // promised (verified 2026-07-31). The content-type assert would reject them at
  // runtime; this test stops one being pasted back in as "the obvious URL".
  //
  // developers.openai.com/codex/llms.txt was on this list and came OFF it on
  // 2026-08-05: OpenAI restructured its root index that week, the old
  // "Codex — " headings disappeared, and the codex source parsed to zero pages
  // for days. Re-verified that day — it now answers 308 -> learn.chatgpt.com/
  // docs/llms.txt, content-type text/plain, a markdown body with no HTML tag,
  // and 137 Codex-only entries. Only remove an entry from this list with that
  // same evidence recorded; a bare 200 is exactly what made these traps.
  for (const trap of [
    "lmstudio.ai/feed.xml",
    "stability.ai/news/rss.xml",
    "release-notes/claude-apps.md",
    "release-notes/claude-code.md",
    "supabase.com/docs/llms.txt",
    "huggingface.co/blog/feed.xml",
  ]) {
    assert.ok(!json.includes(trap), `config still points at the dead URL ${trap}`);
  }
});

test("every configured AI-news source has an adapter file, and vice versa", () => {
  const config = JSON.parse(read("../../config/config.json"));
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "collector", "sources");
  const files = new Set(fs.readdirSync(dir).filter((f) => f.endsWith(".mjs")).map((f) => f.replace(/\.mjs$/, "")));
  for (const id of Object.keys(config.sources)) {
    assert.ok(files.has(id), `config lists "${id}" but there is no ${id}.mjs`);
  }
  for (const f of files) {
    assert.ok(f in config.sources, `${f}.mjs exists but no config entry runs it`);
  }
});

test("a news listing past the per-run cap leaves the overflow unseen, so the next run reports it", async () => {
  const cfg = { sites: [{ ...PAGES_CFG.sites[0], maxPerRun: 2 }] };
  const listingWith = (slugs) =>
    `<html><head><title>News</title></head><body>${slugs.map((s) => `<a href="/news/${s}">Post ${s}</a>`).join("")}</body></html>`;
  const article = { body: read("news-article.html"), contentType: "text/html" };
  const responses = (slugs) => ({
    "https://example.test/news": { body: listingWith(slugs), contentType: "text/html" },
    ...Object.fromEntries(slugs.map((s) => [`https://example.test/news/${s}`, article])),
  });
  const grown = ["base-post", "post-a", "post-b", "post-c", "post-d"];
  const state = {};

  const seeded = await pagesSrc.collect(ctxFor(cfg, responses(["base-post"]), { state }));
  assert.equal(seeded.items.length, 0);

  const first = await pagesSrc.collect(ctxFor(cfg, responses(grown), { state }));
  assert.deepEqual(first.items.map((i) => i.url), ["https://example.test/news/post-a", "https://example.test/news/post-b"]);
  assert.ok(first.notes.some((n) => /4 new posts, reading the first 2/.test(n)));

  const second = await pagesSrc.collect(ctxFor(cfg, responses(grown), { state }));
  assert.deepEqual(second.items.map((i) => i.url), ["https://example.test/news/post-c", "https://example.test/news/post-d"]);

  const third = await pagesSrc.collect(ctxFor(cfg, responses(grown), { state }));
  assert.equal(third.items.length, 0);
});

test("a release-notes page past the per-run cap reports the overflow on the next run", async () => {
  const cfg = { ...RN_CFG, maxPerPage: 2 };
  const url = RN_CFG.pages[0].url;
  const intro = "# Release notes\n\nEvery change we ship is written down here, newest first.\n\n";
  const entry = (day) => `### July ${day}, 2026\n\nWe shipped a change on July ${day}, 2026.\n`;
  const seedBody = intro + entry(1);
  const grownBody = intro + [25, 20, 15, 10, 1].map(entry).join("\n");
  const state = {};

  const seeded = await releaseNotes.collect(
    ctxFor(cfg, { [url]: { body: seedBody, contentType: "text/markdown" } }, { state }),
  );
  assert.equal(seeded.items.length, 0);

  const page = { [url]: { body: grownBody, contentType: "text/markdown" } };
  const first = await releaseNotes.collect(ctxFor(cfg, page, { state }));
  assert.deepEqual(first.items.map((i) => i.key), ["release-notes:notes:2026-07-25", "release-notes:notes:2026-07-20"]);

  const second = await releaseNotes.collect(ctxFor(cfg, page, { state }));
  assert.deepEqual(second.items.map((i) => i.key), ["release-notes:notes:2026-07-15", "release-notes:notes:2026-07-10"]);

  const third = await releaseNotes.collect(ctxFor(cfg, page, { state }));
  assert.equal(third.items.length, 0);
});
