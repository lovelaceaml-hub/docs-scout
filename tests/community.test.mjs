/**
 * The community half: traction filtering, the caps, and the five adapters that
 * read what other people are saying. No network, no `gh`, no token — every
 * GitHub adapter takes a fake through `ctx.gh` and every HTTP adapter takes one
 * through `ctx.fetchText`.
 *
 * Several of these tests exist to pin a trap that was verified live on
 * 2026-07-31 and would otherwise be re-introduced by anyone tidying the code:
 * the `%3E` encoding, the Mozilla user-agent, and the fact that Reddit
 * publishes no score at all.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { passesTraction, capPerGroup, describeTraction, sinceUnix, sinceDate } from "../collector/lib/traction.mjs";
import { gqlString } from "../collector/lib/gh.mjs";
import * as reddit from "../collector/sources/reddit.mjs";
import * as hn from "../collector/sources/hn-algolia.mjs";
import * as issues from "../collector/sources/github-issues.mjs";
import * as discussions from "../collector/sources/github-discussions.mjs";
import * as awesome from "../collector/sources/awesome-lists.mjs";
import * as codexDocs from "../collector/sources/codex-docs-dir.mjs";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const NOW = "2026-07-31T12:00:00.000Z";

/** A ctx whose fetchText answers from a table, and which records what it asked for. */
function httpCtx(cfg, responses, { state = {} } = {}) {
  const requested = [];
  return {
    cfg,
    config: {},
    state,
    mode: "weekly",
    now: NOW,
    requested,
    notes: [],
    log: () => {},
    isNew: () => true,
    async fetchText(url, opts = {}) {
      requested.push({ url, opts });
      const hit = responses[url];
      if (!hit) {
        const err = new Error(`no fixture for ${url}`);
        err.kind = "status";
        throw err;
      }
      if (hit.throws) throw Object.assign(new Error(hit.throws), { kind: hit.kind || "status" });
      return {
        status: 200,
        notModified: Boolean(hit.notModified),
        missing: false,
        body: hit.body ?? "",
        contentType: hit.contentType ?? "application/atom+xml",
        finalUrl: url,
      };
    },
  };
}

/** A ctx whose GitHub calls are answered by a function instead of the gh CLI. */
function ghCtx(cfg, { api = async () => ({}), graphql = async () => ({}), state = {} } = {}) {
  const calls = [];
  return {
    cfg,
    config: {},
    state,
    mode: "weekly",
    now: NOW,
    calls,
    log: () => {},
    isNew: () => true,
    gh: {
      ghApi: async (endpoint, opts) => {
        calls.push({ endpoint, opts });
        return api(endpoint, opts);
      },
      ghGraphQL: async (query, opts) => {
        calls.push({ query, opts });
        return graphql(query, opts);
      },
    },
  };
}

// ------------------------------------------------------------------ traction

test("traction thresholds are any-of, never all-of", () => {
  const t = { minScore: 30, minComments: 20 };
  assert.equal(passesTraction({ score: 400, comments: 3 }, t), true, "huge score, no discussion");
  assert.equal(passesTraction({ score: 8, comments: 60 }, t), true, "small score, big argument");
  assert.equal(passesTraction({ score: 29, comments: 19 }, t), false, "just under both");
  assert.equal(passesTraction({ score: 30, comments: 0 }, t), true, "exactly at the threshold passes");
});

test("a source that publishes no numbers is not silently discarded", () => {
  // Reddit's Atom feed carries neither score nor comment count. If the filter
  // treated "missing" as "zero", every Reddit item would vanish and the weekly
  // brief would quietly lose an entire source.
  assert.equal(passesTraction({}, { minScore: 30 }), false, "asked for a score and got none");
  assert.equal(passesTraction({}, {}), true, "nothing asked, nothing rejected");
});

test("caps are per group and preserve the order given", () => {
  const items = [
    { g: "a", n: 1 },
    { g: "a", n: 2 },
    { g: "b", n: 3 },
    { g: "a", n: 4 },
    { g: "b", n: 5 },
  ];
  const { kept, dropped } = capPerGroup(items, (i) => i.g, 2);
  assert.deepEqual(
    kept.map((i) => i.n),
    [1, 2, 3, 5],
  );
  assert.equal(dropped, 1);
});

test("traction is described from what was fetched, never invented", () => {
  assert.equal(describeTraction({ score: 96, comments: 76 }), "96 points · 76 comments");
  assert.equal(describeTraction({ upvotes: 188, comments: 42 }), "188 upvotes · 42 comments");
  assert.equal(describeTraction({}), "");
});

test("the time window is computed from the run's own instant", () => {
  assert.equal(sinceDate(NOW, 8), "2026-07-23");
  assert.equal(sinceUnix(NOW, 0), Math.floor(Date.parse(NOW) / 1000));
});

// -------------------------------------------------------------------- reddit

test("reddit asks for the week's TOP posts, because there is no score to filter on", () => {
  const url = reddit.feedUrl("ClaudeCode", { window: "week", limit: 25 });
  assert.match(url, /\/r\/ClaudeCode\/top\/\.rss\?t=week&limit=25$/);
});

test("reddit keeps the ranked order and stops at the cap", async () => {
  const cfg = {
    spacingMs: 0,
    maxPerSub: 2,
    subs: [{ name: "ClaudeCode", area: "claude-code", brief: "ai-tools" }],
  };
  const ctx = httpCtx(cfg, { [reddit.feedUrl("ClaudeCode")]: { body: read("reddit-top.atom") } });
  const { items, seenCount, notes } = await reddit.collect(ctx);

  assert.equal(seenCount, 3);
  assert.equal(items.length, 2, "the cap is the filter here");
  assert.deepEqual(
    items.map((i) => i.key),
    ["t3_aaaaaa", "t3_bbbbbb"],
    "Reddit's own ranking is preserved, and t3_ ids are the dedup keys",
  );
  assert.match(items[0].title, /^r\/ClaudeCode: Hooks finally work$/);
  assert.match(items[0].text, /Hooks finally do what the docs say/, "the post body is carried, not just the title");
  assert.ok(
    notes.some((n) => /kept the top 2 of 3/.test(n)),
    "dropping items is always said out loud",
  );
});

test("a subreddit that 403s a Mozilla user agent fails alone — the run carries on", async () => {
  // Reddit serves docs-scout/1.0 and 403s a browser-shaped UA. This is the
  // plan's named check: one bad sub must never cost the others.
  const cfg = {
    spacingMs: 0,
    maxPerSub: 5,
    subs: [
      { name: "Blocked" },
      { name: "ClaudeCode" },
    ],
  };
  const ctx = httpCtx(cfg, {
    [reddit.feedUrl("Blocked")]: { throws: "HTTP 403 from reddit (Mozilla UA)", kind: "status" },
    [reddit.feedUrl("ClaudeCode")]: { body: read("reddit-top.atom") },
  });

  const { items, notes } = await reddit.collect(ctx);
  assert.equal(items.length, 3, "the healthy sub delivered everything it had");
  assert.ok(notes.some((n) => /FAILED r\/Blocked/.test(n)), "the failure is reported, not swallowed");
  assert.equal(ctx.state.subs.Blocked.fails, 1);
  assert.equal(ctx.state.subs.ClaudeCode.fails, 0);
});

test("a subreddit failing repeatedly names the config key to switch off", async () => {
  const cfg = { spacingMs: 0, warnAfterFailures: 3, subs: [{ name: "Blocked" }, { name: "ClaudeCode" }] };
  const state = { subs: { Blocked: { fails: 2 } } };
  const ctx = httpCtx(cfg, {
    [reddit.feedUrl("Blocked")]: { throws: "HTTP 429", kind: "status" },
    [reddit.feedUrl("ClaudeCode")]: { body: read("reddit-top.atom") },
  }, { state });

  const { notes } = await reddit.collect(ctx);
  assert.ok(
    notes.some((n) => /sources\.reddit\.subs\[name="Blocked"\]\.enabled/.test(n)),
    "the note tells you exactly what to edit — it does not disable itself",
  );
});

test("every subreddit failing is a source failure", async () => {
  const cfg = { spacingMs: 0, subs: [{ name: "A" }, { name: "B" }] };
  const ctx = httpCtx(cfg, {
    [reddit.feedUrl("A")]: { throws: "HTTP 429", kind: "status" },
    [reddit.feedUrl("B")]: { throws: "HTTP 429", kind: "status" },
  });
  await assert.rejects(() => reddit.collect(ctx), /every subreddit failed/);
});

// ---------------------------------------------------------------- hn-algolia

test("the HN query encodes `>` as %3E — a raw one is HTTP 400", () => {
  const url = hn.buildUrl("claude code", 1753900000);
  assert.ok(url.includes("created_at_i%3E1753900000"), `expected %3E encoding, got ${url}`);
  assert.ok(!/created_at_i>/.test(url), "a literal > is answered with HTTP 400 by Algolia");
});

test("the HN query searches titles only and by date, not by relevance", () => {
  const url = hn.buildUrl("vercel", 1);
  assert.ok(url.startsWith("https://hn.algolia.com/api/v1/search_by_date?"), "search_by_date, not search");
  assert.ok(url.includes("restrictSearchableAttributes=title"));
  assert.ok(url.includes(`query=${encodeURIComponent('"vercel"')}`), "the phrase is quoted");
});

test("HN thresholds are applied here, not in the query", async () => {
  const cfg = {
    maxPerQuery: 5,
    thresholds: { minScore: 30, minComments: 20 },
    queries: [{ phrase: "claude code", area: "claude-code", brief: "ai-tools" }],
  };
  const url = hn.buildUrl("claude code", sinceUnix(NOW, 8), { hitsPerPage: 100 });
  const body = JSON.stringify({
    hits: [
      { objectID: "1", title: "Big score", points: 96, num_comments: 2, url: "https://example.com/a", created_at: NOW },
      { objectID: "2", title: "Big thread", points: 4, num_comments: 41, created_at: NOW },
      { objectID: "3", title: "Nobody cared", points: 2, num_comments: 1, created_at: NOW },
    ],
  });
  const ctx = httpCtx(cfg, { [url]: { body, contentType: "application/json" } });

  const { items, seenCount } = await hn.collect(ctx);
  assert.equal(seenCount, 3);
  assert.deepEqual(items.map((i) => i.key), ["hn:1", "hn:2"], "sorted by score, the dud dropped");
  assert.match(items[0].text, /96 points · 2 comments/);
  assert.match(items[1].url, /news\.ycombinator\.com\/item\?id=2$/, "a text post links to its own thread");
});

test("HN story bodies are turned into readable text", async () => {
  const cfg = { thresholds: {}, queries: [{ phrase: "x" }] };
  const url = hn.buildUrl("x", sinceUnix(NOW, 8), { hitsPerPage: 100 });
  const body = JSON.stringify({
    hits: [
      {
        objectID: "9",
        title: "Show HN: thing",
        points: 50,
        num_comments: 5,
        created_at: NOW,
        story_text: "First line.<p>Second line with &quot;quotes&quot; and <a href=\"https://x.test\">a link</a>.",
      },
    ],
  });
  const ctx = httpCtx(cfg, { [url]: { body, contentType: "application/json" } });
  const { items } = await hn.collect(ctx);

  assert.ok(!/<[a-z]/i.test(items[0].text), "no HTML tags survive");
  assert.match(items[0].text, /"quotes"/, "entities are decoded");
  assert.match(items[0].text, /First line\.\n+Second line/, "HN's unclosed <p> still breaks the paragraph");
});

// ------------------------------------------------------------- github-issues

test("issue thresholds go in the query, one search per qualifier", async () => {
  const cfg = {
    windowDays: 8,
    thresholds: { minReactions: 20, minComments: 15 },
    repos: [{ repo: "anthropics/claude-code", area: "claude-code", brief: "ai-tools" }],
  };
  const ctx = ghCtx(cfg, { api: async () => ({ items: [] }) });
  await issues.collect(ctx);

  const qs = ctx.calls.map((c) => c.opts.params.q);
  assert.equal(qs.length, 2, "no OR between GitHub qualifiers, so two searches");
  assert.ok(qs.some((q) => q.includes("reactions:>=20")));
  assert.ok(qs.some((q) => q.includes("comments:>=15")));
  assert.ok(qs.every((q) => q.includes("created:>=2026-07-23")), "the window is a date, not a timestamp");
  assert.ok(qs.every((q) => q.includes("is:issue")));
});

test("issues from both searches are merged once, and pull requests are dropped", async () => {
  const cfg = {
    thresholds: { minReactions: 20, minComments: 15 },
    maxPerRepo: 5,
    repos: [{ repo: "r/x" }],
  };
  const hot = {
    number: 1,
    title: "Hot",
    html_url: "https://github.com/r/x/issues/1",
    state: "open",
    created_at: NOW,
    comments: 40,
    reactions: { total_count: 60 },
    body: "body",
  };
  const pr = { number: 2, title: "A PR", pull_request: {}, reactions: { total_count: 99 }, comments: 0 };
  const ctx = ghCtx(cfg, { api: async () => ({ items: [hot, pr] }) });

  const { items } = await issues.collect(ctx);
  assert.equal(items.length, 1, "the same issue found twice is one fact; the PR is not an issue");
  assert.equal(items[0].key, "gh-issue:r/x#1", "a stable key, so the alerts ledger can dedup on it");
  assert.match(items[0].text, /60 reactions · 40 comments/);
});

test("gh being broken for every repo fails the source rather than reporting a quiet week", async () => {
  const cfg = { thresholds: { minReactions: 20 }, repos: [{ repo: "a/b" }, { repo: "c/d" }] };
  const ctx = ghCtx(cfg, {
    api: async () => {
      throw Object.assign(new Error("rate limit exceeded"), { kind: "exec" });
    },
  });
  await assert.rejects(() => issues.collect(ctx), /every issue search failed/);
});

// -------------------------------------------------------- github-discussions

test("discussions are LISTED, never searched", async () => {
  // search(type: DISCUSSION) returns discussionCount 0 when given created:/comments:
  // qualifiers instead of erroring. Anything that looks like a search here is a bug.
  const ctx = ghCtx(
    { repos: [{ repo: "openai/codex" }] },
    { graphql: async () => ({ repository: { hasDiscussionsEnabled: true, discussions: { nodes: [] } } }) },
  );
  await discussions.collect(ctx);
  const q = ctx.calls[0].query;
  assert.ok(!/\bsearch\s*\(/.test(q), "no search() — it silently returns zero with qualifiers");
  assert.ok(/repository\(/.test(q) && /discussions\(/.test(q));
  assert.ok(/bodyText/.test(q), "the full post comes back in the same call, so no follow-up fetch");
});

test("a repo with Discussions switched off is quiet, not failed", async () => {
  const ctx = ghCtx(
    { repos: [{ repo: "anthropics/claude-code" }, { repo: "openai/codex" }] },
    {
      graphql: async (q) =>
        /claude-code/.test(q)
          ? { repository: { hasDiscussionsEnabled: false, discussions: { nodes: [] } } }
          : { repository: { hasDiscussionsEnabled: true, discussions: { nodes: [] } } },
    },
  );
  const { items, notes } = await discussions.collect(ctx);
  assert.equal(items.length, 0);
  assert.ok(notes.some((n) => /Discussions are switched off/.test(n)));
  assert.ok(!notes.some((n) => /FAILED/.test(n)));
});

test("the discussion window is on last activity, and old threads say so", async () => {
  const node = (n, updatedAt, upvotes) => ({
    number: n,
    title: `d${n}`,
    url: `https://github.com/o/r/discussions/${n}`,
    bodyText: "text",
    createdAt: "2025-09-01T00:00:00Z",
    updatedAt,
    upvoteCount: upvotes,
    comments: { totalCount: 0 },
    category: { name: "Ideas" },
  });
  const ctx = ghCtx(
    { windowDays: 8, thresholds: { minUpvotes: 10 }, repos: [{ repo: "o/r" }] },
    {
      graphql: async () => ({
        repository: {
          hasDiscussionsEnabled: true,
          discussions: {
            nodes: [
              node(1, "2026-07-30T00:00:00Z", 50), // active this week, popular
              node(2, "2026-07-30T00:00:00Z", 2), // active this week, ignored
              node(3, "2025-10-01T00:00:00Z", 900), // popular but long dead
            ],
          },
        },
      }),
    },
  );

  const { items } = await discussions.collect(ctx);
  assert.deepEqual(items.map((i) => i.key), ["gh-discussion:o/r#1"]);
  assert.match(items[0].text, /Opened 2025-09-01, last active 2026-07-30/);
});

// -------------------------------------------------------------- awesome-lists

test("a README's list entries are found; its table of contents is not", () => {
  const entries = awesome.parseEntries(read("awesome-readme.md"));
  assert.deepEqual(
    entries.map((e) => e.name),
    ["hook-kit", "notify-on-stop", "ctxlint"],
  );
  assert.equal(entries[0].section, "Hooks");
  assert.equal(entries[2].section, "Linting");
  assert.equal(
    entries[0].description,
    "by someone - Hooks that fire when you expect.",
    "attribution is kept, but its markdown link is flattened to the name",
  );
  assert.equal(entries[1].description, "Sends a banner when a run ends.", "an em-dash separator is stripped too");
  assert.ok(
    !entries.some((e) => /inside-a-fence|local\.md/.test(e.url)),
    "code fences and relative links are not entries",
  );
});

test("the first look at a list is silent, and the second reports only additions", async () => {
  const cfg = { maxPerList: 5, lists: [{ repo: "o/list", label: "the list" }] };
  const original = read("awesome-readme.md");
  const grown = `${original}\n- [brand-new](https://github.com/example/brand-new) - Arrived this week.\n`;

  const state = {};
  const seedCtx = ghCtx(cfg, {
    state,
    api: async () => ({ sha: "sha1", encoding: "base64", content: Buffer.from(original).toString("base64") }),
  });
  const seeded = await awesome.collect(seedCtx);
  assert.equal(seeded.items.length, 0, "day one must not announce the whole list");
  assert.ok(seeded.notes.some((n) => /first look — 3 entries recorded silently/.test(n)));

  const growCtx = ghCtx(cfg, {
    state,
    api: async () => ({ sha: "sha2", encoding: "base64", content: Buffer.from(grown).toString("base64") }),
  });
  const grownRun = await awesome.collect(growCtx);
  assert.equal(grownRun.items.length, 1);
  assert.match(grownRun.items[0].title, /the list: brand-new/);
  assert.match(grownRun.items[0].text, /Newly added to o\/list under "Linting"/);
});

test("an unchanged README costs one call and reports nothing", async () => {
  const cfg = { lists: [{ repo: "o/list" }] };
  const state = { lists: { "o/list": { sha: "sha1", seeded: true, entries: ["deadbeef"] } } };
  const ctx = ghCtx(cfg, { state, api: async () => ({ sha: "sha1" }) });
  const { items, notes } = await ctx.gh && (await awesome.collect(ctx));
  assert.equal(items.length, 0);
  assert.ok(notes.some((n) => /unchanged/.test(n)));
  assert.equal(ctx.calls.length, 1, "the sha gate means the 123KB body is never downloaded");
});

test("a README whose format changed is a failure, not an empty list", async () => {
  // Recording zero entries would make every real entry look new next week.
  const cfg = { lists: [{ repo: "o/list" }] };
  const state = { lists: { "o/list": { sha: "old", seeded: true, entries: ["aaaaaaaa"] } } };
  const ctx = ghCtx(cfg, {
    state,
    api: async () => ({ sha: "new", encoding: "base64", content: Buffer.from("no entries here").toString("base64") }),
  });
  await assert.rejects(() => awesome.collect(ctx), /every list failed/);
  assert.deepEqual(state.lists["o/list"].entries, ["aaaaaaaa"], "the known set is left alone");
});

// ------------------------------------------------------------ codex-docs-dir

const docFile = (name, sha) => ({
  type: "file",
  name,
  path: `docs/${name}`,
  sha,
  html_url: `https://github.com/openai/codex/blob/main/docs/${name}`,
});

test("the docs folder seeds silently, then reports only files whose blob sha moved", async () => {
  const cfg = { repo: "openai/codex", path: "docs", maxFilesPerRun: 8 };
  const state = {};
  const listing = [docFile("sandbox.md", "aaa"), docFile("skills.md", "bbb")];

  const seedCtx = ghCtx(cfg, { state, api: async () => listing });
  const seeded = await codexDocs.collect(seedCtx);
  assert.equal(seeded.items.length, 0);
  assert.equal(seedCtx.calls.length, 1, "seeding downloads no bodies");

  const changed = [docFile("sandbox.md", "ccc"), docFile("skills.md", "bbb")];
  const runCtx = ghCtx(cfg, {
    state,
    api: async (endpoint) =>
      endpoint.endsWith("/docs")
        ? changed
        : { encoding: "base64", content: Buffer.from("# Sandbox\n\nNew wording.").toString("base64") },
  });
  const { items } = await codexDocs.collect(runCtx);

  assert.equal(items.length, 1);
  assert.equal(items[0].key, "codex-docs:docs/sandbox.md@ccc");
  assert.match(items[0].title, /docs\/sandbox\.md — changed/);
  assert.match(items[0].text, /New wording/);
});

test("a file that will not download keeps its old sha, so the change is not lost", async () => {
  const cfg = { repo: "openai/codex", path: "docs" };
  const state = { seeded: true, shas: { "docs/sandbox.md": "old" } };
  const ctx = ghCtx(cfg, {
    state,
    api: async (endpoint) => {
      if (endpoint.endsWith("/docs")) return [docFile("sandbox.md", "new")];
      throw Object.assign(new Error("blob unavailable"), { kind: "exec" });
    },
  });

  const { items, notes } = await codexDocs.collect(ctx);
  assert.equal(items.length, 0);
  assert.ok(notes.some((n) => /FAILED sandbox\.md/.test(n)));
  assert.equal(state.shas["docs/sandbox.md"], "old", "the new sha is NOT recorded, the old one stays, so the next run retries it as a change");
});

test("changed files past the per-run limit keep their old sha, so the next run still reports them", async () => {
  const cfg = { repo: "openai/codex", path: "docs", maxFilesPerRun: 1 };
  const state = { seeded: true, shas: { "docs/a.md": "a1", "docs/b.md": "b1" } };
  const listing = [docFile("a.md", "a2"), docFile("b.md", "b2"), docFile("c.md", "c1")];
  const blob = { encoding: "base64", content: Buffer.from("# Doc\n\nText.").toString("base64") };
  const api = async (endpoint) => (endpoint.endsWith("/docs") ? listing : blob);

  const first = await codexDocs.collect(ghCtx(cfg, { state, api }));
  assert.equal(first.items.length, 1);
  assert.ok(first.notes.some((n) => /2 more changed file\(s\) next run/.test(n)));
  assert.equal(state.shas["docs/a.md"], "a2");
  assert.equal(state.shas["docs/b.md"], "b1", "b was not read, so it keeps its old sha");
  assert.equal(state.shas["docs/c.md"], undefined, "c is new and was not read, so it stays unknown");

  const second = await codexDocs.collect(ghCtx(cfg, { state, api }));
  assert.equal(second.items.length, 1);
  assert.match(second.items[0].title, /docs\/b\.md — changed/);
  const third = await codexDocs.collect(ghCtx(cfg, { state, api }));
  assert.match(third.items[0].title, /docs\/c\.md — new file/);
});

test("a file disappearing from the docs folder is reported", async () => {
  const cfg = { repo: "openai/codex", path: "docs" };
  const state = { seeded: true, shas: { "docs/gone.md": "x", "docs/stays.md": "y" } };
  const ctx = ghCtx(cfg, { state, api: async () => [docFile("stays.md", "y")] });
  const { notes } = await codexDocs.collect(ctx);
  assert.ok(notes.some((n) => /removed: gone\.md/.test(n)));
});

// ------------------------------------------------------------------- gh lib

test("GraphQL strings are escaped, so a repo name can never break out of the query", () => {
  assert.equal(gqlString('a"b'), '"a\\"b"');
  assert.equal(gqlString(null), '""');
});

test("an awesome list past the per-run cap keeps the overflow for the next run, even with the README unchanged", async () => {
  const cfg = { maxPerList: 2, lists: [{ repo: "o/list", label: "the list" }] };
  const original = read("awesome-readme.md");
  const added = ["alpha", "bravo", "charlie", "delta"]
    .map((n) => `- [${n}](https://github.com/example/${n}) - Arrived this week.`)
    .join("\n");
  const grown = `${original}\n${added}\n`;
  const reply = (content, sha) => async () => ({ sha, encoding: "base64", content: Buffer.from(content).toString("base64") });
  const state = {};

  await awesome.collect(ghCtx(cfg, { state, api: reply(original, "sha1") }));

  const first = await awesome.collect(ghCtx(cfg, { state, api: reply(grown, "sha2") }));
  assert.deepEqual(first.items.map((i) => i.title), ["the list: alpha", "the list: bravo"]);

  const second = await awesome.collect(ghCtx(cfg, { state, api: reply(grown, "sha2") }));
  assert.deepEqual(second.items.map((i) => i.title), ["the list: charlie", "the list: delta"]);

  const third = await awesome.collect(ghCtx(cfg, { state, api: reply(grown, "sha2") }));
  assert.equal(third.items.length, 0);
});
