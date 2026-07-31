/**
 * The three libraries Section 2 added: reading an llms.txt index, normalising a
 * markdown docs page, and muting a page that changes every time we look.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseLlmsIndex, selectPages, isIndexUrl } from "../collector/lib/docsindex.mjs";
import {
  stripFrontmatter,
  stripPrelude,
  normalise,
  looksMissing,
  sections,
  sectionHashes,
  diffSections,
} from "../collector/lib/mdpage.mjs";
import { churnStore } from "../collector/lib/churn.mjs";
import { headTitle, metaContent, catalogLinks, diffCatalog } from "../collector/lib/catalog.mjs";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");

// ------------------------------------------------------------------ docsindex

test("llms.txt parsing keeps pages and refuses to follow the index files", () => {
  const { title, entries } = parseLlmsIndex(read("llms-index.txt"));
  assert.equal(title, "Example Developers");

  const urls = entries.map((e) => e.url);
  assert.ok(!urls.some(isIndexUrl), "llms.txt and llms-full.txt links must never become pages to fetch");
  assert.ok(!urls.includes("https://example.com/other/llms-full.txt"));

  const quickstart = entries.find((e) => e.url.endsWith("quickstart.md"));
  assert.equal(quickstart.title, "Widget quickstart");
  assert.equal(quickstart.description, "Get a widget running in five minutes.");
  assert.equal(quickstart.section, "Widgets — Basics");

  const flags = entries.find((e) => e.url.endsWith("cli/flags.md"));
  assert.ok(flags, "indented sub-entries are pages too — Vercel's index is nested throughout");
  assert.equal(flags.section, "Codex — Cli");

  assert.equal(urls.filter((u) => u.endsWith("/codex/skills.md")).length, 1, "a repeated line is one page");
});

test("selectPages narrows to one product's sections", () => {
  const { entries } = parseLlmsIndex(read("llms-index.txt"));
  const codex = selectPages(entries, { sectionPrefix: "Codex — " });
  assert.deepEqual(
    codex.map((p) => p.url),
    [
      "https://example.com/codex/cli.md",
      "https://example.com/codex/cli/flags.md",
      "https://example.com/codex/skills.md",
    ],
  );
  assert.ok(!codex.some((p) => p.url.includes("widgets")));
});

test("selectPages filters by path and adds the .md twin only where it is missing", () => {
  const { entries } = parseLlmsIndex(read("llms-index.txt"));
  const docs = selectPages(entries, { pathPrefix: "/docs", appendMd: true });
  assert.deepEqual(
    docs.map((p) => p.mdUrl),
    ["https://example.com/docs/plain.md"],
  );
  assert.ok(!docs.some((p) => p.url.includes("/kb/")), "off-path pages are excluded");

  const already = selectPages(entries, { sectionPrefix: "Codex — ", appendMd: true });
  assert.ok(!already.some((p) => p.mdUrl.endsWith(".md.md")), "a .md URL must not gain a second .md");
});

// --------------------------------------------------------------------- mdpage

test("a 200-with-markdown Page Not Found is treated as missing", () => {
  // The live trap: vercel.com/docs/<anything>.md answers HTTP 200 with
  // content-type text/markdown. Only the body gives it away.
  assert.equal(looksMissing(read("page-not-found.md")), true);
  assert.equal(looksMissing("# Builds\n\nVercel transforms your source code into optimized assets."), false);
  assert.equal(looksMissing("   "), true, "an all-but-empty page is not a page");
});

test("frontmatter and the docs-index boilerplate are stripped, real blockquotes are not", () => {
  assert.equal(stripFrontmatter("---\nslug: x\n---\n\n# Title\n\nBody --- with dashes."), "# Title\n\nBody --- with dashes.");

  const withPrelude = "> ## Documentation Index\n> Fetch the complete documentation index at: https://code.claude.com/docs/llms.txt\n\n# Hooks reference\n\nReal content.";
  assert.equal(stripPrelude(withPrelude), "# Hooks reference\n\nReal content.");

  const realQuote = "> Note: this is an actual callout in the docs.\n\n# Title";
  assert.equal(stripPrelude(realQuote), realQuote, "a blockquote that is not the index boilerplate stays");
});

test("sections split on headings, ignore headings inside code fences, and stay unique", () => {
  const md = [
    "Intro paragraph.",
    "",
    "## Setup",
    "Install it.",
    "",
    "```sh",
    "# not a heading",
    "```",
    "",
    "## Options",
    "First options block.",
    "",
    "## Options",
    "Second options block.",
  ].join("\n");

  const got = sections(md).map((s) => s.heading);
  assert.deepEqual(got, ["(top)", "Setup", "Options", "Options (2)"]);
  assert.match(sections(md)[1].text, /not a heading/, "fenced content belongs to its section");
});

test("diffSections names what changed and carries only the new prose", () => {
  const before = sectionHashes("# P\n\n## Alpha\nOne.\n\n## Beta\nTwo.\n\n## Gamma\nThree.");
  const after = "# P\n\n## Alpha\nOne.\n\n## Beta\nTwo, rewritten entirely.\n\n## Delta\nBrand new.";

  const diff = diffSections(before, after);
  assert.deepEqual(diff.added, ["Delta"]);
  assert.deepEqual(diff.changed, ["Beta"]);
  assert.deepEqual(diff.removed, ["Gamma"]);
  assert.match(diff.text, /Two, rewritten entirely/);
  assert.match(diff.text, /Brand new/);
  assert.doesNotMatch(diff.text, /One\./, "an unchanged section must not be quoted as news");
});

test("diffSections respects its character budget", () => {
  const before = {};
  const big = `# P\n\n## Long\n${"x".repeat(5000)}`;
  const diff = diffSections(before, big, { maxChars: 200 });
  assert.ok(diff.text.length < 300, `expected a capped excerpt, got ${diff.text.length} chars`);
});

test("the boilerplate prelude cannot make an unchanged page look changed", () => {
  const body = "# Hooks reference\n\n## PreToolUse\nRuns before a tool.";
  const a = normalise(`> Fetch the complete documentation index at: https://code.claude.com/docs/llms.txt\n\n${body}`);
  const b = normalise(`> For the complete documentation index, see llms.txt. Reworded on their side.\n\n${body}`);
  assert.equal(a, b);
});

// ---------------------------------------------------------------------- churn

test("a page that changes on every poll goes quiet, and one calm poll wakes it up", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "churn-")), "churn.json");
  const churn = churnStore(file, { muteAfter: 3, muteDays: 14 });
  const at = (n) => new Date(Date.UTC(2026, 6, n)).toISOString();

  assert.equal(churn.observe("s", "p", true, at(1)).muted, false);
  assert.equal(churn.observe("s", "p", true, at(2)).muted, false);

  const third = churn.observe("s", "p", true, at(3));
  assert.equal(third.justMuted, true, "the poll that trips the mute is still reported, with a note");
  assert.equal(third.muted, false);

  assert.equal(churn.observe("s", "p", true, at(4)).muted, true, "now it is quiet");
  assert.deepEqual(churn.mutedKeys("s", at(4)), ["p"]);
  assert.deepEqual(churn.mutedKeys("other-source", at(4)), [], "mutes are namespaced by source");

  assert.equal(churn.observe("s", "p", false, at(5)).muted, false, "it settled");
  assert.equal(churn.observe("s", "p", true, at(6)).muted, false, "and the streak started over");
});

test("a churn mute expires on its own", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "churn-")), "churn.json");
  const churn = churnStore(file, { muteAfter: 2, muteDays: 7 });
  const at = (d) => new Date(Date.UTC(2026, 6, d)).toISOString();

  churn.observe("s", "p", true, at(1));
  churn.observe("s", "p", true, at(2)); // justMuted
  assert.equal(churn.observe("s", "p", true, at(3)).muted, true);
  assert.equal(churn.observe("s", "p", true, at(20)).muted, false, "past the mute window it speaks again");
});

test("churn survives a round trip through its file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "churn-"));
  const file = path.join(dir, "churn.json");
  const now = "2026-07-31T00:00:00.000Z";

  const first = churnStore(file, { muteAfter: 2, muteDays: 30 });
  first.observe("s", "p", true, now);
  first.observe("s", "p", true, now);
  first.save(now);

  const second = churnStore(file, { muteAfter: 2, muteDays: 30 });
  assert.deepEqual(second.mutedKeys("s", now), ["p"]);
  second.clear("s");
  assert.deepEqual(second.mutedKeys("s", now), []);
});

// -------------------------------------------------------------------- catalog

test("headTitle reads <head> and ignores the <title> inside every svg icon", () => {
  const html = read("skilljar-course.html");
  assert.equal(headTitle(html), "Claude Code in Action");
  assert.equal(metaContent(html, "og:description").slice(0, 20), "Run long, hands-off ");
  // Document order would have found the SVG's title first.
  assert.notEqual(headTitle(html), "Arrow Nav Down");
});

test("catalogLinks keeps the courses, drops the furniture and de-duplicates the query string", () => {
  const links = catalogLinks(read("skilljar-catalog.html"), {
    base: "https://anthropic.skilljar.com/",
    include: /^https:\/\/anthropic\.skilljar\.com\/(?:path\/)?[a-z0-9][a-z0-9-]{4,}$/i,
    exclude: /\/(auth|domain|search|certification-faq)\b/i,
  });
  const urls = links.map((l) => l.url).sort();
  assert.deepEqual(urls, [
    "https://anthropic.skilljar.com/claude-code-101",
    "https://anthropic.skilljar.com/claude-code-in-action",
    "https://anthropic.skilljar.com/introduction-to-agent-skills",
  ]);
  assert.ok(!urls.some((u) => u.includes("auth/login")));
  assert.equal(links.find((l) => l.url.endsWith("claude-code-in-action")).text, "Claude Code in Action");
});

test("the first look at a catalogue reports nothing at all", () => {
  const state = {};
  const entries = [
    { url: "https://x/one", text: "One" },
    { url: "https://x/two", text: "Two" },
  ];

  const first = diffCatalog(state, entries);
  assert.equal(first.seeding, true);
  assert.deepEqual(first.appeared, []);
  assert.deepEqual(first.vanished, []);

  const second = diffCatalog(state, [
    { url: "https://x/one", text: "One, renamed" },
    { url: "https://x/three", text: "Three" },
  ]);
  assert.deepEqual(second.appeared.map((e) => e.url), ["https://x/three"]);
  assert.deepEqual(second.renamed.map((e) => [e.was, e.text]), [["One", "One, renamed"]]);
  assert.deepEqual(second.vanished, ["https://x/two"]);

  const third = diffCatalog(state, [
    { url: "https://x/one", text: "One, renamed" },
    { url: "https://x/three", text: "Three" },
  ]);
  assert.deepEqual(third.appeared, [], "the same catalogue twice is not news");
  assert.deepEqual(third.renamed, []);
  assert.deepEqual(third.vanished, []);
});
