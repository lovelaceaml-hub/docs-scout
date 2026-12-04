/**
 * Adapter behaviour, driven by fixtures through a fake ctx — the same shape the
 * real runner supplies. No network.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as githubReleases from "../collector/sources/github-releases.mjs";
import * as claudeCode from "../collector/sources/claude-code-changelog.mjs";
import * as supabase from "../collector/sources/supabase-changelog.mjs";
import { contentHash } from "../collector/lib/http.mjs";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");

/** A ctx whose fetchText answers from a { url: {body, contentType} } table. */
function fakeCtx(cfg, responses, { state = {}, isNew = () => true } = {}) {
  const requested = [];
  return {
    cfg,
    config: {},
    state,
    mode: "daily",
    now: "2026-07-31T00:00:00.000Z",
    requested,
    log: () => {},
    isNew,
    http: { contentHash },
    async fetchText(url, opts = {}) {
      requested.push(url);
      const hit = responses[url];
      if (!hit) {
        if (opts.allow404) return { missing: true, body: "", status: 404, finalUrl: url };
        const err = new Error(`HTTP 404 from ${url}`);
        err.kind = "status";
        throw err;
      }
      if (hit.throws) throw Object.assign(new Error(hit.throws), { kind: "format" });
      return {
        status: 200,
        notModified: Boolean(hit.notModified),
        missing: false,
        body: hit.body ?? "",
        contentType: hit.contentType ?? "text/plain",
        finalUrl: hit.finalUrl ?? url,
      };
    },
  };
}

// ---------------------------------------------------------------- github-releases

test("prereleases never reach the fact sheet", () => {
  for (const tag of [
    "v3.0.0-rc.1",
    "v2.9.0-alpha.4",
    "1.0.0-beta.2",
    "0.146.0-alpha.9.2",
    "v1.2.3-canary.0",
    "v1.2.3-nightly",
    "v2.0.0-preview",
  ]) {
    assert.ok(githubReleases.isPrerelease(tag), `${tag} must be filtered`);
  }
  for (const tag of ["v2.1.220", "0.146.0", "v1.0.0", "rusty-v8-v150.4.0"]) {
    assert.ok(!githubReleases.isPrerelease(tag), `${tag} must not be filtered as a prerelease`);
  }
});

test("github-releases keeps stable releases and drops the -rc, the alpha and the sibling tag", async () => {
  const cfg = {
    maxItems: 10,
    repos: [{ repo: "example/tool", area: "codex", brief: "ai-tools", tagPattern: "^v?\\d+\\.\\d+\\.\\d+$" }],
  };
  const ctx = fakeCtx(cfg, {
    "https://github.com/example/tool/releases.atom": {
      body: read("github-releases.atom"),
      contentType: "application/atom+xml",
    },
  });

  const { items, seenCount, notes } = await githubReleases.collect(ctx);

  assert.equal(seenCount, 5);
  assert.deepEqual(
    items.map((i) => i.version),
    ["v2.8.0", "v2.7.0"],
  );
  assert.ok(!items.some((i) => /rc|alpha|rusty/.test(i.version)));
  assert.equal(items[0].area, "codex", "per-repo area override must be applied");
  assert.match(items[0].text, /Added a real feature/);
  assert.ok(notes.some((n) => /3 prerelease/.test(n)), `expected a filtered count, got: ${notes.join(" | ")}`);
});

test("github-releases survives one dead repo but not all of them", async () => {
  const two = [
    { repo: "example/tool", area: "a", brief: "ai-tools" },
    { repo: "example/dead", area: "b", brief: "ai-tools" },
  ];
  const ok = fakeCtx({ repos: two }, {
    "https://github.com/example/tool/releases.atom": {
      body: read("github-releases.atom"),
      contentType: "application/atom+xml",
    },
  });
  const result = await githubReleases.collect(ok);
  assert.ok(result.items.length > 0, "the healthy repo still reports");
  assert.ok(result.notes.some((n) => n.startsWith("FAILED example/dead")));

  const allDead = fakeCtx({ repos: two }, {});
  await assert.rejects(() => githubReleases.collect(allDead), /every repo feed failed/);
});

// ------------------------------------------------------- claude-code-changelog

const CHANGELOG_MD = `# Claude Code changelog

<Update label="2.1.220" description="July 25, 2026">
  * Bug fixes and reliability improvements
</Update>

<Update label="2.1.219" description="July 24, 2026">
  * Added Claude Opus 5
  * Fixed a thing
</Update>
`;

test("claude-code changelog parses versions, dates and notes", async () => {
  const cfg = { url: "https://code.claude.com/docs/en/changelog.md", maxItems: 12 };
  const ctx = fakeCtx(cfg, { [cfg.url]: { body: CHANGELOG_MD, contentType: "text/markdown" } });

  const { items, seenCount } = await claudeCode.collect(ctx);
  assert.equal(seenCount, 2);
  assert.equal(items[0].key, "claude-code@2.1.220");
  assert.equal(items[0].version, "2.1.220");
  assert.equal(items[0].published.slice(0, 10), "2026-07-25");
  assert.match(items[1].text, /Added Claude Opus 5/);
  assert.doesNotMatch(items[1].text, /<Update/);
});

test("claude-code changelog parses the current Markdown version format", async () => {
  const cfg = { url: "https://code.claude.com/docs/en/changelog.md", maxItems: 12 };
  const body = `# Claude Code changelog\n\n**2.1.336**\n\nDecember 3, 2026\n\n**Added**\n\n* Added a feature\n\n**2.1.335**\n\nDecember 2, 2026\n\n**Fixed**\n\n* Fixed a bug\n`;
  const ctx = fakeCtx(cfg, { [cfg.url]: { body, contentType: "text/markdown" } });

  const { items, seenCount } = await claudeCode.collect(ctx);
  assert.equal(seenCount, 2);
  assert.equal(items[0].key, "claude-code@2.1.336");
  assert.equal(items[0].published.slice(0, 10), "2026-12-03");
  assert.match(items[0].text, /Added a feature/);
  assert.equal(items[1].version, "2.1.335");
});

test("claude-code changelog reports nothing when the page has not changed", async () => {
  const cfg = { url: "https://code.claude.com/docs/en/changelog.md" };
  const state = {};
  const responses = { [cfg.url]: { body: CHANGELOG_MD, contentType: "text/markdown" } };

  const first = await claudeCode.collect(fakeCtx(cfg, responses, { state }));
  assert.equal(first.items.length, 2);
  assert.ok(state.bodyHash);

  const second = await claudeCode.collect(fakeCtx(cfg, responses, { state }));
  assert.equal(second.items.length, 0);
  assert.match(second.notes[0], /unchanged/);
});

test("a changelog that stops looking like a changelog fails loudly", async () => {
  const cfg = { url: "https://code.claude.com/docs/en/changelog.md" };
  const ctx = fakeCtx(cfg, { [cfg.url]: { body: "# Changelog\n\nNothing here any more.", contentType: "text/markdown" } });
  await assert.rejects(() => claudeCode.collect(ctx), /format has changed/);
});

// ---------------------------------------------------------- supabase-changelog

const SUPABASE_RSS = `<rss version="2.0"><channel><title>Supabase Changelog</title>
  <item>
    <guid isPermaLink="true">https://supabase.com/changelog/one</guid>
    <title>First change</title>
    <link>https://supabase.com/changelog/one</link>
    <pubDate>Wed, 29 Jul 2026 00:00:00 +0000</pubDate>
  </item>
  <item>
    <guid isPermaLink="true">https://supabase.com/changelog/two</guid>
    <title>Second change</title>
    <link>https://supabase.com/changelog/two</link>
    <pubDate>Tue, 28 Jul 2026 00:00:00 +0000</pubDate>
  </item>
</channel></rss>`;

test("stripFrontmatter removes the yaml block and nothing else", () => {
  const md = "---\nslug: x\npublished: 2026-07-29\n---\n\n# Title\n\nBody --- with dashes.";
  assert.equal(supabase.stripFrontmatter(md), "# Title\n\nBody --- with dashes.");
  assert.equal(supabase.stripFrontmatter("# No frontmatter"), "# No frontmatter");
});

test("supabase follows each link to the markdown twin for the real text", async () => {
  const cfg = { url: "https://supabase.com/changelog-rss.xml", maxItems: 12, followLinks: true, followLimit: 12 };
  const ctx = fakeCtx(cfg, {
    [cfg.url]: { body: SUPABASE_RSS, contentType: "application/rss+xml" },
    "https://supabase.com/changelog/one.md": {
      body: "---\nslug: one\n---\n\n# First change\n\nThe full prose of the first change.",
      contentType: "text/markdown",
    },
    "https://supabase.com/changelog/two.md": {
      body: "---\nslug: two\n---\n\n# Second change\n\nThe full prose of the second change.",
      contentType: "text/markdown",
    },
  });

  const { items, notes } = await supabase.collect(ctx);
  assert.equal(items.length, 2);
  assert.match(items[0].text, /The full prose of the first change/);
  assert.doesNotMatch(items[0].text, /slug:/, "frontmatter must not reach the fact sheet");
  assert.ok(notes.some((n) => /followed 2 link/.test(n)));
});

test("supabase falls back to the page when the markdown twin is gone", async () => {
  const cfg = { url: "https://supabase.com/changelog-rss.xml", maxItems: 1, followLinks: true, followLimit: 1 };
  const ctx = fakeCtx(cfg, {
    [cfg.url]: { body: SUPABASE_RSS, contentType: "application/rss+xml" },
    "https://supabase.com/changelog/one.md": { throws: "content-type text/html, expected markdown" },
    "https://supabase.com/changelog/one": {
      body: `<html><body><article class="prose"><h1>First change</h1><p>${"Recovered prose from the rendered page. ".repeat(6)}</p></article></body></html>`,
      contentType: "text/html",
    },
  });

  const { items } = await supabase.collect(ctx);
  assert.match(items[0].text, /Recovered prose from the rendered page/);
});

test("supabase spends no follow-up fetch on an item already reported", async () => {
  const cfg = { url: "https://supabase.com/changelog-rss.xml", maxItems: 12, followLinks: true, followLimit: 12 };
  const ctx = fakeCtx(
    cfg,
    {
      [cfg.url]: { body: SUPABASE_RSS, contentType: "application/rss+xml" },
      "https://supabase.com/changelog/two.md": { body: "# Second change\n\nProse.", contentType: "text/markdown" },
    },
    { isNew: (key) => key === "https://supabase.com/changelog/two" },
  );

  const { items } = await supabase.collect(ctx);
  assert.equal(items.length, 2, "every item is still returned — dedupe belongs to the runner");
  assert.ok(!ctx.requested.includes("https://supabase.com/changelog/one.md"));
  assert.ok(ctx.requested.includes("https://supabase.com/changelog/two.md"));
});
