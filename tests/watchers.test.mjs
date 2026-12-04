/**
 * The Section 2 adapters — the docs-page watcher and the five academy watchers
 * — driven by fixtures through a fake ctx. No network.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as docsPages from "../collector/sources/docs-pages.mjs";
import * as anthropicAcademy from "../collector/sources/anthropic-academy.mjs";
import * as vercelAcademy from "../collector/sources/vercel-academy.mjs";
import * as nextjsLearn from "../collector/sources/nextjs-learn.mjs";
import * as supabaseYoutube from "../collector/sources/supabase-youtube.mjs";
import * as openaiAcademy from "../collector/sources/openai-academy.mjs";
import { contentHash } from "../collector/lib/http.mjs";
import { nullChurn } from "../collector/lib/churn.mjs";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");

function fakeCtx(cfg, responses, { state = {}, mode = "daily", churn = nullChurn() } = {}) {
  const requested = [];
  return {
    cfg,
    config: {},
    state,
    mode,
    now: "2026-07-31T00:00:00.000Z",
    requested,
    log: () => {},
    isNew: () => true,
    http: { contentHash },
    churn: {
      observe: (key, changed) => churn.observe("test", key, changed, "2026-07-31T00:00:00.000Z"),
      mutedKeys: () => churn.mutedKeys("test", "2026-07-31T00:00:00.000Z"),
    },
    async fetchText(url, opts = {}) {
      requested.push(url);
      const hit = responses[url];
      if (!hit) {
        if (opts.allow404) return { missing: true, body: "", status: 404, finalUrl: url };
        throw Object.assign(new Error(`HTTP 404 from ${url}`), { kind: "status" });
      }
      if (hit.throws) throw Object.assign(new Error(hit.throws), { kind: hit.kind || "format" });
      return {
        status: 200,
        notModified: Boolean(hit.notModified),
        missing: false,
        body: hit.body ?? "",
        contentType: hit.contentType ?? "text/plain",
        finalUrl: url,
      };
    },
  };
}

// ----------------------------------------------------------------- docs-pages

const INDEX = [
  "# Tool Docs",
  "",
  "## Docs",
  "- [Hooks reference](https://tool.example/docs/hooks.md): Everything about hooks.",
  "- [Skills](https://tool.example/docs/skills.md): Package repeatable procedures.",
].join("\n");

const HOOKS_V1 = "# Hooks reference\n\n## PreToolUse\nRuns before a tool.\n\n## SessionStart\nRuns at the start.";
const SKILLS_V1 = "# Skills\n\n## Writing a skill\nPut it in a folder.";

const DOCS_CFG = {
  indexes: [
    {
      id: "tool",
      label: "Tool",
      url: "https://tool.example/llms.txt",
      area: "claude-code",
      brief: "ai-tools",
      maxPagesPerRun: 10,
    },
  ],
};

const docsResponses = (hooks = HOOKS_V1, skills = SKILLS_V1, index = INDEX) => ({
  "https://tool.example/llms.txt": { body: index, contentType: "text/plain" },
  "https://tool.example/docs/hooks.md": { body: hooks, contentType: "text/markdown" },
  "https://tool.example/docs/skills.md": { body: skills, contentType: "text/markdown" },
});

test("the first look at a docs index reports nothing and says so", async () => {
  const state = {};
  const result = await docsPages.collect(fakeCtx(DOCS_CFG, docsResponses(), { state }));

  assert.deepEqual(result.items, [], "seeding 3,000 pages must never mean 3,000 facts on day one");
  assert.equal(result.seenCount, 2);
  assert.ok(result.notes.some((n) => /first look/.test(n)));
  assert.equal(state.indexes.tool.seeded, true);
  assert.equal(Object.keys(state.indexes.tool.pages).length, 2);
});

test("changing one page reports exactly that page, and names the sections", async () => {
  const state = {};
  await docsPages.collect(fakeCtx(DOCS_CFG, docsResponses(), { state }));

  const edited = "# Hooks reference\n\n## PreToolUse\nRuns before a tool, and can now block it.\n\n## PostToolUse\nRuns after.";
  const result = await docsPages.collect(fakeCtx(DOCS_CFG, docsResponses(edited), { state }));

  assert.equal(result.items.length, 1, "the untouched page must stay silent");
  const [fact] = result.items;
  assert.match(fact.title, /Tool docs updated — Hooks reference/);
  assert.equal(fact.url, "https://tool.example/docs/hooks.md");
  assert.match(fact.text, /New sections: PostToolUse/);
  assert.match(fact.text, /Changed sections: PreToolUse/);
  assert.match(fact.text, /Removed sections: SessionStart/);
  assert.match(fact.text, /can now block it/, "the new prose is attached, not just the heading");
  assert.doesNotMatch(fact.text, /Put it in a folder/, "the other page's text must not leak in");

  const again = await docsPages.collect(fakeCtx(DOCS_CFG, docsResponses(edited), { state }));
  assert.deepEqual(again.items, [], "the same change is not news twice");
});

test("a page appearing in the index is reported, with its text", async () => {
  const state = {};
  await docsPages.collect(fakeCtx(DOCS_CFG, docsResponses(), { state }));

  const grown = `${INDEX}\n- [Sandboxing](https://tool.example/docs/sandbox.md): Keep the agent boxed in.`;
  const responses = docsResponses(HOOKS_V1, SKILLS_V1, grown);
  responses["https://tool.example/docs/sandbox.md"] = {
    body: "# Sandboxing\n\n## Why\nKeep the agent boxed in.",
    contentType: "text/markdown",
  };

  const result = await docsPages.collect(fakeCtx(DOCS_CFG, responses, { state }));
  const fresh = result.items.filter((i) => /New Tool docs page/.test(i.title));
  assert.equal(fresh.length, 1);
  assert.match(fresh[0].title, /Sandboxing/);
  assert.match(fresh[0].text, /Keep the agent boxed in/);
  assert.equal(fresh[0].area, "claude-code", "the per-index area override is applied");
});

test("a page leaving the index is reported once", async () => {
  const state = {};
  await docsPages.collect(fakeCtx(DOCS_CFG, docsResponses(), { state }));

  const shrunk = INDEX.split("\n").filter((l) => !l.includes("skills.md")).join("\n");
  const result = await docsPages.collect(
    fakeCtx(DOCS_CFG, docsResponses(HOOKS_V1, SKILLS_V1, shrunk), { state }),
  );
  const gone = result.items.filter((i) => /removed/.test(i.title));
  assert.equal(gone.length, 1);
  assert.match(gone[0].url, /skills\.md/);
});

test("a 200-shaped Page Not Found is dropped, not reported as a change", async () => {
  const state = {};
  await docsPages.collect(fakeCtx(DOCS_CFG, docsResponses(), { state }));

  const result = await docsPages.collect(
    fakeCtx(DOCS_CFG, docsResponses(read("page-not-found.md")), { state }),
  );
  assert.deepEqual(result.items, [], "a soft-404 is a missing page, never a rewritten one");
  assert.ok(result.notes.some((n) => /1 gone/.test(n)));
  assert.ok(!("https://tool.example/docs/hooks.md" in state.indexes.tool.pages));
});

test("one page served as HTML fails alone and the rest of the index continues", async () => {
  const state = {};
  await docsPages.collect(fakeCtx(DOCS_CFG, docsResponses(), { state }));

  const responses = docsResponses();
  // Exactly what developers.openai.com/codex/community/codex-for-oss.md does live.
  responses["https://tool.example/docs/hooks.md"] = {
    throws: 'returned HTTP 200 with content-type "text/html" — expected "markdown"',
  };
  responses["https://tool.example/docs/skills.md"] = {
    body: "# Skills\n\n## Writing a skill\nPut it in a folder, and give it a description.",
    contentType: "text/markdown",
  };

  const result = await docsPages.collect(fakeCtx(DOCS_CFG, responses, { state }));
  assert.equal(result.items.length, 1, "the healthy page still reports");
  assert.match(result.items[0].title, /Skills/);
  assert.ok(result.notes.some((n) => /1 unreadable/.test(n)));
});

test("configured non-markdown pages are excluded and exact octet-stream Markdown stays readable", async () => {
  const index = `${INDEX}\n- [Codex OSS community](https://tool.example/community/codex-for-oss): Community page.`;
  const cfg = {
    indexes: [{
      ...DOCS_CFG.indexes[0],
      excludeUrlPatterns: ["community/codex-for-oss(?:$|[?#])"],
      octetStreamMarkdownUrls: ["https://tool.example/docs/skills.md"],
    }],
  };
  const responses = docsResponses(HOOKS_V1, SKILLS_V1, index);
  responses["https://tool.example/docs/skills.md"].contentType = "application/octet-stream";
  const ctx = fakeCtx(cfg, responses);

  const result = await docsPages.collect(ctx);
  assert.equal(result.seenCount, 2);
  assert.ok(!ctx.requested.includes("https://tool.example/community/codex-for-oss"));
  assert.ok(!result.notes.some((note) => /unreadable/.test(note)));
});

test("one dead index costs only that product; all of them dead is a dead source", async () => {
  const cfg = {
    indexes: [
      { ...DOCS_CFG.indexes[0] },
      { id: "dead", label: "Dead", url: "https://dead.example/llms.txt", area: "vercel", brief: "web-stack" },
    ],
  };
  const state = {};
  const ok = await docsPages.collect(fakeCtx(cfg, docsResponses(), { state }));
  assert.ok(ok.notes.some((n) => n.startsWith("FAILED dead")));
  assert.equal(state.indexes.tool.seeded, true, "the healthy index still seeded");

  await assert.rejects(
    () => docsPages.collect(fakeCtx({ indexes: [cfg.indexes[1]] }, {}, { state: {} })),
    /every docs index failed/,
  );
});

test("an index that parses to nothing fails loudly rather than reporting an empty world", async () => {
  const responses = {
    "https://tool.example/llms.txt": { body: "# Tool Docs\n\nWe moved everything.", contentType: "text/plain" },
  };
  await assert.rejects(
    () => docsPages.collect(fakeCtx(DOCS_CFG, responses, { state: {} })),
    /every docs index failed/,
  );
});

test("a page that changes on every poll eventually goes quiet", async () => {
  const { churnStore } = await import("../collector/lib/churn.mjs");
  const os = await import("node:os");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "watch-")), "churn.json");
  const churn = churnStore(file, { muteAfter: 2, muteDays: 30 });

  const state = {};
  await docsPages.collect(fakeCtx(DOCS_CFG, docsResponses(), { state, churn }));

  const reported = [];
  for (let i = 1; i <= 5; i += 1) {
    const body = `# Hooks reference\n\n## PreToolUse\nBuild id ${i}.`;
    const result = await docsPages.collect(fakeCtx(DOCS_CFG, docsResponses(body), { state, churn }));
    reported.push(result.items.length);
  }

  assert.deepEqual(reported.slice(0, 2), [1, 1], "it speaks until the pattern is clear");
  assert.deepEqual(reported.slice(2), [0, 0, 0], "then it stops filling the brief");
  assert.deepEqual(
    churn.mutedKeys("test", "2026-07-31T00:00:00.000Z"),
    ["https://tool.example/docs/hooks.md"],
    "and the mute is recorded against that one page, not the whole source",
  );
});

test("the page cursor rotates so a big corpus comes round", async () => {
  const cfg = { indexes: [{ ...DOCS_CFG.indexes[0], maxPagesPerRun: 1 }] };
  const state = {};
  const ctx1 = fakeCtx(cfg, docsResponses(), { state });
  await docsPages.collect(ctx1);
  const ctx2 = fakeCtx(cfg, docsResponses(), { state });
  await docsPages.collect(ctx2);

  const pagesIn = (ctx) => ctx.requested.filter((u) => u.endsWith(".md"));
  assert.deepEqual(pagesIn(ctx1), ["https://tool.example/docs/hooks.md"]);
  assert.deepEqual(pagesIn(ctx2), ["https://tool.example/docs/skills.md"], "the second run picks up where the first stopped");
});

// ---------------------------------------------------------- anthropic-academy

const SKILLJAR_CFG = { url: "https://anthropic.skilljar.com/", newCourseLimit: 6, recheckPerRun: 0 };

test("a Skilljar soft-404 is never reported as a new course", async () => {
  const state = { seeded: true, courses: {} };
  const responses = {
    "https://anthropic.skilljar.com/": { body: read("skilljar-catalog.html"), contentType: "text/html" },
    "https://anthropic.skilljar.com/claude-code-in-action": {
      body: read("skilljar-course.html"),
      contentType: "text/html",
    },
    // The trap: HTTP 200, the catalogue shell, and <title>Anthropic</title>.
    "https://anthropic.skilljar.com/claude-code-101": {
      body: read("skilljar-soft404.html"),
      contentType: "text/html",
    },
    "https://anthropic.skilljar.com/introduction-to-agent-skills": {
      body: read("skilljar-course.html"),
      contentType: "text/html",
    },
  };

  const { items, notes, seenCount } = await anthropicAcademy.collect(fakeCtx(SKILLJAR_CFG, responses, { state }));

  assert.equal(seenCount, 3);
  assert.ok(!items.some((i) => i.url.endsWith("claude-code-101")), "the soft-404 must not become a course");
  assert.ok(notes.some((n) => /claude-code-101.*does not resolve/.test(n)));
  assert.equal(items.length, 2);
  assert.match(items[0].title, /New Anthropic Academy course — Claude Code in Action/);
  assert.match(items[0].text, /Run long, hands-off/, "the blurb comes from og:description");
});

test("judgeCoursePage catches the shell by title and by og:title", () => {
  const shell = { shellTitle: "Anthropic", shellOgTitle: "Anthropic Courses" };
  assert.equal(anthropicAcademy.judgeCoursePage(read("skilljar-soft404.html"), shell).missing, true);
  assert.equal(anthropicAcademy.judgeCoursePage(read("skilljar-course.html"), shell).missing, false);
  assert.equal(anthropicAcademy.judgeCoursePage("<html><head></head><body>x</body></html>", shell).missing, true);
});

test("a catalogue that lists no courses fails loudly", async () => {
  const responses = {
    "https://anthropic.skilljar.com/": { body: "<html><head><title>Anthropic Courses</title></head><body></body></html>", contentType: "text/html" },
  };
  await assert.rejects(
    () => anthropicAcademy.collect(fakeCtx(SKILLJAR_CFG, responses, { state: {} })),
    /listed no courses/,
  );
});

// -------------------------------------------------------------- vercel-academy

const VERCEL_LISTING = `<!doctype html><html><head><title>Vercel Academy</title></head><body>
  <svg><title>Vercel Logo</title></svg>
  <a href="/academy/nextjs-foundations">Next.js Foundations Learn the framework.</a>
  <a href="/academy/ai-sdk">Builders Guide to the AI SDK</a>
  <a href="/academy">All courses</a>
  <a href="/docs">Docs</a>
</body></html>`;

test("vercel academy reports a course that was not there before", async () => {
  const cfg = { url: "https://vercel.com/academy", newCourseLimit: 2 };
  const state = {};
  const first = { "https://vercel.com/academy": { body: VERCEL_LISTING, contentType: "text/html" } };
  await vercelAcademy.collect(fakeCtx(cfg, first, { state, mode: "weekly" }));

  const grown = VERCEL_LISTING.replace(
    '<a href="/docs">',
    '<a href="/academy/vercel-sandbox">Vercel Sandbox Run untrusted code.</a><a href="/docs">',
  );
  const responses = {
    "https://vercel.com/academy": { body: grown, contentType: "text/html" },
    "https://vercel.com/academy/vercel-sandbox": {
      body: '<html><head><title>Vercel Sandbox</title><meta property="og:description" content="Run untrusted code in an isolated sandbox."></head><body></body></html>',
      contentType: "text/html",
    },
  };

  const { items } = await vercelAcademy.collect(fakeCtx(cfg, responses, { state, mode: "weekly" }));
  assert.equal(items.length, 1);
  assert.match(items[0].title, /New Vercel Academy course — Vercel Sandbox/);
  assert.match(items[0].text, /isolated sandbox/);
});

test("the academy listing is never parsed as markdown", async () => {
  // vercel.com/academy.md answers 200 with 480KB of HTML. The adapter must ask
  // for the page, expecting html, and nothing else.
  const cfg = { url: "https://vercel.com/academy" };
  const ctx = fakeCtx(cfg, { "https://vercel.com/academy": { body: VERCEL_LISTING, contentType: "text/html" } }, {
    state: {},
    mode: "weekly",
  });
  await vercelAcademy.collect(ctx);
  assert.ok(!ctx.requested.some((u) => u.endsWith(".md")), "no .md twin may ever be requested here");
});

// ---------------------------------------------------------------- nextjs-learn

test("next.js learn tells a new chapter from a new course, and names its course", async () => {
  const listing = `<!doctype html><html><head><title>Learn Next.js</title></head><body>
    <a href="/learn/dashboard-app">Introduction Learn how to build a full-stack app</a>
    <a href="/learn/dashboard-app/getting-started">1 Getting Started Create a new Next.js application</a>
    <a href="/learn/react-foundations">Start</a>
  </body></html>`;
  const cfg = { url: "https://nextjs.org/learn" };
  const state = {};
  await nextjsLearn.collect(fakeCtx(cfg, { [cfg.url]: { body: listing, contentType: "text/html" } }, { state, mode: "weekly" }));

  const grown = listing.replace(
    "</body>",
    '<a href="/learn/dashboard-app/caching">12 Caching Cache data across requests</a><a href="/learn/app-router-deep-dive">Start</a></body>',
  );
  const { items } = await nextjsLearn.collect(
    fakeCtx(cfg, { [cfg.url]: { body: grown, contentType: "text/html" } }, { state, mode: "weekly" }),
  );

  const titles = items.map((i) => i.title).sort();
  assert.equal(titles.length, 2);
  assert.match(titles[0], /New Next\.js Learn chapter in "Dashboard app" — 12 Caching/);
  assert.match(titles[1], /New Next\.js Learn course — App router deep dive/, "a 'Start' anchor must not become the course name");
});

test("partsOf splits a learn URL into course and chapter", () => {
  assert.deepEqual(nextjsLearn.partsOf("https://nextjs.org/learn/dashboard-app"), {
    course: "dashboard-app",
    chapter: null,
  });
  assert.deepEqual(nextjsLearn.partsOf("https://nextjs.org/learn/dashboard-app/streaming"), {
    course: "dashboard-app",
    chapter: "streaming",
  });
});

// ------------------------------------------------------------ supabase-youtube

const YT_FEED = `<?xml version="1.0"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <title>Supabase</title>
 <entry>
  <id>yt:video:baEgPmoiiMM</id>
  <yt:videoId>baEgPmoiiMM</yt:videoId>
  <title>Stop wasting tokens - Rules, Skills and MCP</title>
  <link rel="alternate" href="https://www.youtube.com/watch?v=baEgPmoiiMM"/>
  <published>2026-07-30T14:00:15+00:00</published>
  <media:group>
   <media:title>Stop wasting tokens - Rules, Skills and MCP</media:title>
   <media:description>Why your CLAUDE.md should start empty, and how skills beat rules for task-specific instructions.</media:description>
  </media:group>
 </entry>
 <entry>
  <id>yt:video:broken</id>
  <title>No video id here</title>
 </entry>
</feed>`;

test("the supabase channel feed carries the full description, not just a title", async () => {
  const cfg = { url: "https://www.youtube.com/feeds/videos.xml?channel_id=X", maxItems: 15 };
  const { items, seenCount, notes } = await supabaseYoutube.collect(
    fakeCtx(cfg, { [cfg.url]: { body: YT_FEED, contentType: "text/xml" } }, { state: {}, mode: "weekly" }),
  );

  assert.equal(seenCount, 2);
  assert.equal(items.length, 1, "an entry with no video id is skipped, never fatal");
  assert.ok(notes.some((n) => /1 entr/.test(n)));
  assert.equal(items[0].key, "yt:baEgPmoiiMM");
  assert.equal(items[0].url, "https://www.youtube.com/watch?v=baEgPmoiiMM");
  assert.match(items[0].text, /skills beat rules/);
  assert.equal(items[0].published.slice(0, 10), "2026-07-30");
});

test("an empty channel feed fails loudly instead of reporting nothing", async () => {
  const cfg = { url: "https://www.youtube.com/feeds/videos.xml?channel_id=X" };
  await assert.rejects(
    () =>
      supabaseYoutube.collect(
        fakeCtx(cfg, { [cfg.url]: { body: "<feed><title>Supabase</title></feed>", contentType: "text/xml" } }, {
          state: {},
          mode: "weekly",
        }),
      ),
    /no entries/,
  );
});

test("supabase youtube falls back to yt-dlp when the channel feed answers 404", async () => {
  const cfg = { url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCabc", maxItems: 15 };
  const calls = [];
  const ctx = fakeCtx(cfg, {}, { state: {}, mode: "weekly" });
  ctx.isNew = (key) => key === "yt:new1";
  ctx.ytDlp = async (args) => {
    calls.push(args);
    if (args.includes("--flat-playlist")) {
      assert.ok(args.includes("https://www.youtube.com/channel/UCabc/videos"));
      return JSON.stringify({ entries: [{ id: "new1", title: "Fresh video" }, { id: "old1", title: "Seen video" }, { id: null }] });
    }
    assert.ok(args.includes("https://www.youtube.com/watch?v=new1"), "details are fetched only for new videos");
    return JSON.stringify({ description: "What's new: things.", timestamp: 1791916706 });
  };
  const { items, seenCount, notes } = await supabaseYoutube.collect(ctx);
  assert.equal(seenCount, 2);
  assert.equal(calls.length, 2);
  assert.deepEqual(items.map((i) => i.key), ["yt:new1", "yt:old1"], "same keys as the feed, nothing filtered");
  assert.equal(items[0].url, "https://www.youtube.com/watch?v=new1");
  assert.equal(items[0].title, "Supabase video — Fresh video");
  assert.equal(items[0].text, "What's new: things.");
  assert.equal(items[0].published, new Date(1791916706 * 1000).toISOString());
  assert.equal(items[1].text, "");
  assert.ok(notes.some((n) => /yt-dlp instead/.test(n)));
});

test("supabase youtube keeps a wrong-type feed answer a loud failure, with no fallback", async () => {
  const cfg = { url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCabc" };
  const ctx = fakeCtx(cfg, {}, { state: {}, mode: "weekly" });
  ctx.fetchText = async () => {
    throw Object.assign(new Error("returned HTTP 200 with content-type text/html"), { kind: "format" });
  };
  ctx.ytDlp = async () => assert.fail("must not fall back on a format error");
  await assert.rejects(() => supabaseYoutube.collect(ctx), /text\/html/);
});

test("supabase youtube reports both failures when the fallback lists nothing", async () => {
  const cfg = { url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCabc" };
  const ctx = fakeCtx(cfg, {}, { state: {}, mode: "weekly" });
  ctx.ytDlp = async () => JSON.stringify({ entries: [] });
  await assert.rejects(() => supabaseYoutube.collect(ctx), /HTTP 404.*listed no videos/);
});

// -------------------------------------------------------------- openai-academy

test("openai academy accepts current direct and club-nested public URLs", async () => {
  const state = {};
  const listing = `
    <a href="/public/videos/codex-for-beginners-2026-04-22">Video</a>
    <a href="/public/clubs/builders-etkn1/resources/codex-bootcamp-2026-07-18">Resource</a>
  `;
  const ctx = fakeCtx(
    { listings: ["https://academy.openai.com/public/content"] },
    { "https://academy.openai.com/public/content": { body: listing, contentType: "text/html" } },
    { state, mode: "weekly" },
  );
  const seeded = await openaiAcademy.collect(ctx);
  assert.equal(seeded.seenCount, 2);
  assert.equal(seeded.items.length, 0);
});

test("openai academy merges its listings and reads the real title from og:title", async () => {
  const url = "https://academy.openai.com/en/public/clubs/builders-etkn1/events/codex-bootcamp-201-team-workflows-a3krsush07";
  const listingA = `<html><head><title>Events</title></head><body><a href="${url}"><style>.css-x{gap:1px}</style>Livestream · Builders</a></body></html>`;
  const listingB = `<html><head><title>Content</title></head><body><a href="${url}?autoRsvp=true">Livestream</a></body></html>`;
  const cfg = { listings: ["https://academy.openai.com/a", "https://academy.openai.com/b"], newItemLimit: 5 };

  const responses = {
    "https://academy.openai.com/a": { body: listingA, contentType: "text/html" },
    "https://academy.openai.com/b": { body: listingB, contentType: "text/html" },
    [url]: {
      body: '<html><head><meta property="og:title" content="Codex bootcamp 201: Team workflows - Event | OpenAI Academy"><meta property="og:description" content="Configure Codex for repeatable team workflows."></head><body></body></html>',
      contentType: "text/html",
    },
  };

  const state = {};
  const seed = await openaiAcademy.collect(fakeCtx(cfg, responses, { state, mode: "weekly" }));
  assert.equal(seed.seenCount, 1, "the same event on two listings is one item");
  assert.deepEqual(seed.items, []);

  // Forget it, so the "new item" path runs against the same fixtures.
  delete state.entries[url];
  const { items } = await openaiAcademy.collect(fakeCtx(cfg, responses, { state, mode: "weekly" }));
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "New OpenAI Academy session — Codex bootcamp 201: Team workflows");
  assert.match(items[0].text, /repeatable team workflows/);
  assert.doesNotMatch(items[0].text, /css-x/, "inline style blocks must never reach the fact sheet");
});

test("readableSlug drops the random id and leaves something a person can read", () => {
  assert.equal(openaiAcademy.readableSlug("https://x/codex-bootcamp-201-team-workflows-a3krsush07"), "Codex bootcamp 201 team workflows");
  assert.equal(openaiAcademy.readableSlug("https://x/legal-prompt-pack"), "Legal prompt pack");
});

test("one dead listing does not take the OpenAI academy down", async () => {
  const url = "https://academy.openai.com/en/public/clubs/c/resources/legal-prompt-pack";
  const cfg = { listings: ["https://academy.openai.com/a", "https://academy.openai.com/dead"] };
  const responses = {
    "https://academy.openai.com/a": {
      body: `<html><head><title>Events</title></head><body><a href="${url}">Resource</a></body></html>`,
      contentType: "text/html",
    },
  };
  const result = await openaiAcademy.collect(fakeCtx(cfg, responses, { state: {}, mode: "weekly" }));
  assert.equal(result.seenCount, 1);
  assert.ok(result.notes.some((n) => /dead.*failed/.test(n)));

  await assert.rejects(
    () => openaiAcademy.collect(fakeCtx(cfg, {}, { state: {}, mode: "weekly" })),
    /every OpenAI Academy listing page failed/,
  );
});

test("yt-dlp and deno: the Mac path wins when it exists, otherwise PATH is searched", () => {
  const { resolveTool } = supabaseYoutube._internal;
  const has = (...paths) => (p) => paths.includes(p);
  const env = { PATH: ["/usr/local/bin", "/usr/bin"].join(path.delimiter) };
  assert.equal(resolveTool("/mac/yt-dlp", "yt-dlp", env, has("/mac/yt-dlp", "/usr/bin/yt-dlp")), "/mac/yt-dlp");
  assert.equal(resolveTool("/mac/yt-dlp", "yt-dlp", env, has("/usr/bin/yt-dlp")), path.join("/usr/bin", "yt-dlp"));
  assert.equal(resolveTool("/mac/yt-dlp", "yt-dlp", env, has()), null);
  assert.equal(resolveTool("/mac/yt-dlp", "yt-dlp", {}, has()), null);
});
