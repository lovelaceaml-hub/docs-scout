import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  GUIDE_SECTIONS,
  SECTION_IDS,
  GuideAnchorError,
  parseGuide,
  readSection,
  spliceSection,
  appendChangeLog,
  renderGuide,
  buildMap,
} from "../writer/lib/guideStructure.mjs";

import {
  chunkPages,
  chunkTag,
  buildMapPrompt,
  sanitisePractices,
  mergeCandidates,
  mapChunk,
  resumeMap,
  splitByHeading,
  enforceCitations,
  appendSourceLinks,
  citedCandidates,
  stripCitations,
  checkProse,
  offlineSections,
  courseCandidates,
  datedChangeCandidates,
  isUpcoming,
  repairSnippets,
  localDate,
  detectSurface,
  SURFACES_HE_DOES_NOT_USE,
  prefixSurface,
  unverifiedSnippets,
  humanUrl,
  buildGuide,
} from "../scripts/build-guide.mjs";

import { slugFor, firstHeading, fetchPage, pullCorpus } from "../archive/pull-docs.mjs";
import { courseMarkdown, courseSlug } from "../archive/pull-academy.mjs";
import { matchAntigravityModel, ANTIGRAVITY_DENYLIST, AiError } from "../writer/ai.mjs";

// ---------------------------------------------------------------- the anchors

const SAMPLE = renderGuide({
  title: "Claude Code — your working guide",
  intro: ["*built today*"],
  sections: [
    { id: "what-it-is", body: "## What this is, in one minute\n\nIt drives your terminal." },
    { id: "daily-use", body: "## Using it day to day\n\n- Plan first." },
    { id: "what-changed", body: "## What changed\n\n- **2026-07-31** — first build." },
  ],
});

test("renderGuide wraps every section in a matched anchor pair, in skeleton order", () => {
  const parsed = parseGuide(SAMPLE);
  assert.deepEqual(
    parsed.sections.map((s) => s.id),
    ["what-it-is", "daily-use", "what-changed"],
  );
  assert.match(SAMPLE, /<!-- section: daily-use -->/);
  assert.match(SAMPLE, /<!-- \/section: daily-use -->/);
  // A section with no body is left out of the file entirely rather than left empty.
  assert.ok(!SAMPLE.includes("section: troubleshooting"));
});

test("a section with an empty body is omitted, not rendered as an empty heading", () => {
  const md = renderGuide({ title: "T", sections: [{ id: "daily-use", body: "   " }, { id: "cost", body: "## Cost, limits and models\n\n- Pick a model." }] });
  assert.ok(!md.includes("daily-use"));
  assert.ok(md.includes("cost"));
});

test("readSection returns a section body, and null for one the guide does not carry", () => {
  assert.match(readSection(SAMPLE, "daily-use"), /Plan first/);
  assert.equal(readSection(SAMPLE, "troubleshooting"), null);
});

test("spliceSection rewrites ONE section and leaves every other byte alone", () => {
  const before = parseGuide(SAMPLE);
  const after = spliceSection(SAMPLE, "daily-use", "## Using it day to day\n\n- Plan first.\n- Then review.");
  const parsed = parseGuide(after);
  assert.match(readSection(after, "daily-use"), /Then review/);
  assert.equal(readSection(after, "what-it-is"), before.sections[0].body);
  assert.equal(readSection(after, "what-changed"), before.sections[2].body);
});

test("spliceSection creates a missing section in its skeleton position", () => {
  const after = spliceSection(SAMPLE, "setup-and-config", "## Setup and configuration\n\n- Edit settings.json.");
  const order = parseGuide(after).sections.map((s) => s.id);
  assert.deepEqual(order, ["what-it-is", "daily-use", "setup-and-config", "what-changed"]);
});

test("spliceSection refuses an id that is not part of the skeleton", () => {
  assert.throws(() => spliceSection(SAMPLE, "made-up", "x"), GuideAnchorError);
});

// This is the Section 8 gate, proved here where the parser lives: a damaged
// guide must fail loudly and be left untouched rather than spliced blind.
test("a corrupted anchor is a loud failure, and the guide is never edited", () => {
  const cases = {
    "unclosed section": SAMPLE.replace("<!-- /section: daily-use -->", ""),
    "mismatched close": SAMPLE.replace("<!-- /section: daily-use -->", "<!-- /section: cost -->"),
    "close with no open": `${SAMPLE}\n<!-- /section: cost -->`,
    "nested sections": SAMPLE.replace("<!-- section: daily-use -->", "<!-- section: daily-use -->\n<!-- section: cost -->"),
    "the same id twice": `${SAMPLE}\n<!-- section: daily-use -->\nx\n<!-- /section: daily-use -->`,
  };
  for (const [why, broken] of Object.entries(cases)) {
    assert.throws(() => parseGuide(broken), GuideAnchorError, why);
    assert.throws(() => spliceSection(broken, "daily-use", "new"), GuideAnchorError, why);
  }
});

test("appendChangeLog puts the newest dated line first", () => {
  const after = appendChangeLog(SAMPLE, "2026-08-07", "rewrote the hooks section");
  const log = readSection(after, "what-changed").split("\n").filter((l) => l.startsWith("- "));
  assert.match(log[0], /2026-08-07/);
  assert.match(log[1], /2026-07-31/);
});

test("buildMap records which sections are present and keeps the skeleton's order", () => {
  const map = buildMap({ product: "claude-code", label: "Claude Code", guidePath: "guides/claude-code.md", markdown: SAMPLE });
  assert.equal(map.sections.length, GUIDE_SECTIONS.length);
  assert.deepEqual(map.sections.map((s) => s.order), GUIDE_SECTIONS.map((_, i) => i));
  assert.equal(map.sections.find((s) => s.id === "daily-use").present, true);
  assert.equal(map.sections.find((s) => s.id === "troubleshooting").present, false);
  assert.equal(map.unfiled, "recently-noted");
});

// ---------------------------------------------------------------- chunking

const page = (n, chars, extra = {}) => ({
  n,
  title: `Page ${n}`,
  kind: "docs",
  url: `https://example.com/docs/p${n}.md`,
  text: "x".repeat(chars),
  ...extra,
});

test("chunkPages fills up to the byte budget and never splits a page across chunks", () => {
  const chunks = chunkPages([page(1, 60), page(2, 60), page(3, 60)], { chunkBytes: 150 });
  assert.deepEqual(chunks.map((c) => c.map((p) => p.n)), [[1, 2], [3]]);
});

test("a page bigger than a whole chunk is truncated and says so, rather than silently cut", () => {
  const [chunk] = chunkPages([page(1, 5000)], { chunkBytes: 1000 });
  assert.equal(chunk[0].truncated, true);
  assert.match(chunk[0].text, /this page continues/);
  assert.ok(chunk[0].text.length < 1100);
});

test("the chunk tag is stable for the same pages and different for different ones", () => {
  const a = [page(1, 10), page(2, 10)];
  assert.equal(chunkTag(a), chunkTag([page(1, 10), page(2, 10)]));
  assert.notEqual(chunkTag(a), chunkTag([page(1, 10), page(3, 10)]));
});

test("the map prompt puts the tag AFTER the documentation, where truncation would eat it", () => {
  const chunk = [page(1, 50)];
  const prompt = buildMapPrompt({ chunk, label: "Codex", maxPractices: 5, tag: "abc123" });
  assert.ok(prompt.indexOf("CHUNK TAG: abc123") > prompt.indexOf("<<<PAGE 1"));
  assert.ok(prompt.trimEnd().endsWith("It proves you received this message in full."));
});

// ------------------------------------------------------------- the map pass

const chunkOf = [page(7, 100), page(8, 100)];
const goodPractice = { page: 7, topic: "daily-use", title: "Plan before you build", what: "Use plan mode.", why: "", relevance: "core" };

test("sanitisePractices drops items pointing at a page outside the chunk", () => {
  const { practices, dropped } = sanitisePractices({ practices: [goodPractice, { ...goodPractice, page: 99 }] }, chunkOf);
  assert.equal(practices.length, 1);
  assert.match(dropped[0], /not in this chunk/);
});

test("sanitisePractices drops items filed under a topic that is not a real section", () => {
  const { practices, dropped } = sanitisePractices({ practices: [{ ...goodPractice, topic: "misc" }] }, chunkOf);
  assert.equal(practices.length, 0);
  assert.match(dropped[0], /unknown topic/);
});

test("a wrong chunk tag discards the WHOLE answer — a truncated prompt is never believed", () => {
  const res = sanitisePractices({ tag: "nope", practices: [goodPractice] }, chunkOf, "abc123");
  assert.equal(res.truncated, true);
  assert.deepEqual(res.practices, []);
  assert.equal(res.sawTag, "nope");
});

test("the right tag is accepted, case-insensitively", () => {
  const res = sanitisePractices({ tag: "ABC123", practices: [goodPractice] }, chunkOf, "abc123");
  assert.equal(res.truncated, false);
  assert.equal(res.practices.length, 1);
});

test("mapChunk falls through to the next provider when a leg truncates, and reports who answered", async () => {
  const calls = [];
  const cfg = {
    map: { provider: "antigravity", model: "match:x" },
    mapFallbacks: [{ provider: "codex", model: "gpt-5.6-terra" }, { provider: "claude", model: "sonnet" }],
  };
  const res = await mapChunk({
    chunk: chunkOf,
    label: "Codex",
    cfg,
    runners: {
      antigravity: async () => {
        calls.push("antigravity");
        return JSON.stringify({ tag: "wrong", practices: [goodPractice] });
      },
      codex: async () => {
        calls.push("codex");
        return JSON.stringify({ tag: chunkTag(chunkOf), practices: [goodPractice] });
      },
      claude: async () => {
        calls.push("claude");
        return "{}";
      },
    },
  });
  assert.equal(res.by, "codex");
  assert.equal(res.practices.length, 1);
  // Its JSON was well-formed, so runStructured accepted it and did not retry —
  // the tag check is what rejected it, one call later. No wasted second call.
  assert.equal(calls.filter((c) => c === "antigravity").length, 1);
  assert.ok(!calls.includes("claude"));
});

test("mapChunk returns nothing rather than something wrong when every leg fails", async () => {
  const res = await mapChunk({
    chunk: chunkOf,
    label: "Codex",
    cfg: { map: { provider: "claude", model: "sonnet" } },
    runners: {
      claude: async () => {
        throw new AiError("claude", "exit 1");
      },
    },
  });
  assert.equal(res.by, null);
  assert.deepEqual(res.practices, []);
});

// -------------------------------------------------------------- merging

test("mergeCandidates dedupes the same finding, keeps the fuller wording, and numbers what survives", () => {
  const pages = new Map([[7, { title: "Hooks", url: "https://example.com/docs/hooks.md", kind: "docs" }]]);
  const { candidates } = mergeCandidates(
    [
      { page: 7, topic: "extending", title: "Hooks run shell commands", what: "short", why: "", relevance: "core" },
      { page: 7, topic: "extending", title: "hooks run shell commands!", what: "a much longer description of the same thing", why: "and why", relevance: "core" },
    ],
    pages,
  );
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].c, 1);
  assert.match(candidates[0].text, /much longer/);
  // The .md twin is never the link a human is given.
  assert.equal(candidates[0].url, "https://example.com/docs/hooks");
});

test("the candidate cap drops niche items before core ones", () => {
  const pages = new Map([[1, { title: "P", url: "https://e.com/a.md", kind: "docs" }]]);
  const raw = [
    { page: 1, topic: "daily-use", title: "niche thing here", what: "n", why: "", relevance: "niche" },
    { page: 1, topic: "daily-use", title: "core thing here", what: "c", why: "", relevance: "core" },
  ];
  const { candidates, droppedForCap } = mergeCandidates(raw, pages, { max: 1 });
  assert.equal(candidates[0].title, "core thing here");
  assert.equal(droppedForCap, 1);
});

// The bug this guards: a sort-then-slice would cut the LAST sections off
// entirely, and the last sections are the two Anthony asked for by name.
test("the cap trims the fattest section rather than deleting the last sections", () => {
  const pages = new Map([[1, { title: "P", url: "https://e.com/a.md", kind: "docs" }]]);
  const raw = [];
  for (let i = 0; i < 20; i += 1) {
    raw.push({ page: 1, topic: "daily-use", title: `daily item number ${i}`, what: "x", why: "", relevance: "core" });
  }
  raw.push({ page: 1, topic: "worth-adopting", title: "a thing you do not use", what: "x", why: "", relevance: "core" });
  raw.push({ page: 1, topic: "courses", title: "a course worth doing", what: "x", why: "", relevance: "core" });

  const { candidates } = mergeCandidates(raw, pages, { max: 6 });
  const topics = new Set(candidates.map((c) => c.topic));
  assert.ok(topics.has("worth-adopting"), "worth-adopting survived the cap");
  assert.ok(topics.has("courses"), "courses survived the cap");
  assert.equal(candidates.length, 6);
});

// The map pass returned zero course items on the first real build, which is why
// courses are built from the manifest in code rather than hoped for.
test("every archived course becomes a candidate, with its blurb and syllabus", () => {
  const pages = [
    { n: 5, kind: "docs", title: "Hooks", text: "# Hooks" },
    {
      n: 9,
      kind: "academy",
      title: "Claude Code in Action",
      text: "# Claude Code in Action\n\nSource: https://a.com/c\n\nRun long, hands-off sessions.\n\n## Page text\n\nNav Search About this course You will scope and steer long sessions. Curriculum Hooks Plugins",
    },
    { n: 10, kind: "academy", title: "Empty course", text: "# Empty\n\nSource: https://a.com/d\n\n## Page text\n\n" },
  ];
  const out = courseCandidates(pages);
  assert.equal(out.length, 1);
  assert.equal(out[0].topic, "courses");
  assert.equal(out[0].page, 9);
  assert.match(out[0].what, /Run long, hands-off sessions/);
  assert.match(out[0].what, /About this course/);
  // The site's own suffix is not part of the course name.
  assert.equal(courseCandidates([{ ...pages[1], title: "Intro to Codex - Video | OpenAI Academy" }])[0].title, "Intro to Codex");
});

test("courseCandidates is capped so a big academy cannot crowd out the guide", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({
    n: i + 1,
    kind: "academy",
    title: `Course ${i}`,
    text: `# C\n\nSource: https://a.com/${i}\n\nA blurb.\n\n## Page text\n\nAbout this course text`,
  }));
  assert.equal(courseCandidates(many).length, 14);
  assert.equal(courseCandidates(many, { max: 3 }).length, 3);
});

// Section 6 settled this for the briefs; the first guide build proved it here.
// The Codex docs carry an August 31 model retirement and the map pass missed it.
test("an upcoming dated cutoff is lifted out of the corpus, not left to the map pass", () => {
  const today = new Date(2026, 6, 31);
  const pages = [
    {
      n: 3,
      kind: "docs",
      text: "Intro paragraph.\n\nThe `gpt-5.4` and `gpt-5.4-mini` models retire from Codex on August 31, 2026. Use terra instead.",
    },
  ];
  const [found] = datedChangeCandidates(pages, { today });
  assert.equal(found.page, 3);
  assert.equal(found.topic, "cost");
  assert.equal(found.relevance, "core", "it must survive the candidate cap");
  assert.match(found.what, /retire from Codex on August 31, 2026/);
});

test("a cutoff already in the past is history, not a warning", () => {
  const today = new Date(2026, 6, 31);
  const pages = [{ n: 1, kind: "docs", text: "The `context-1m-2025-08-07` beta is retired as of April 30, 2026." }];
  assert.deepEqual(datedChangeCandidates(pages, { today }), []);
  assert.equal(isUpcoming("retired as of April 30, 2026.", today), false);
  assert.equal(isUpcoming("retire on August 31, 2026.", today), true);
});

test("a release-note block is not mistaken for a deadline, and a sentence is never cut in half", () => {
  const today = new Date(2026, 0, 1);
  const pages = [
    {
      n: 1,
      kind: "docs",
      // A real shape from the Claude Code corpus: MDX markup, and a line wrap
      // mid-sentence that a newline split would truncate.
      text: '<Update label="2.1.15" description="January 21, 2026">\n* Added a deprecation notice, removing npm installs on March 1, 2026\nfor everyone signed in with a subscription.',
    },
  ];
  const [found] = datedChangeCandidates(pages, { today });
  assert.ok(!found.what.includes("<Update"), "the markup is stripped");
  assert.match(found.what, /for everyone signed in with a subscription/, "the wrapped tail is kept");
});

test("the guide is dated where Anthony is, not in UTC", () => {
  // 10pm Pacific on 31 July is already 1 August in UTC; the guide must say July.
  const late = new Date(2026, 6, 31, 22, 55);
  assert.equal(localDate(late), "2026-07-31");
});

test("humanUrl strips the .md twin for docs and leaves an academy URL alone", () => {
  assert.equal(humanUrl({ kind: "docs", url: "https://code.claude.com/docs/en/hooks.md" }), "https://code.claude.com/docs/en/hooks");
  assert.equal(humanUrl({ kind: "academy", url: "https://anthropic.skilljar.com/claude-code-101" }), "https://anthropic.skilljar.com/claude-code-101");
});

// ------------------------------------------------------ checking the reduce

test("splitByHeading matches the skeleton's headings and drops invented ones", () => {
  const { found, unknown } = splitByHeading(
    "## Using it day to day\n- a [c1]\n\n## My Own Heading\n- b [c2]\n\n## Cost, limits and models\n- c [c3]",
  );
  assert.deepEqual([...found.keys()], ["daily-use", "cost"]);
  assert.deepEqual(unknown, ["My Own Heading"]);
});

test("a bullet citing nothing, or citing a candidate that does not exist, is deleted", () => {
  const { body, dropped, bullets } = enforceCitations("- real [c1]\n- invented\n- hallucinated [c99]", new Set([1]));
  assert.equal(bullets, 3);
  assert.equal(dropped, 2);
  assert.equal(body, "- real [c1]");
});

test("source links are looked up from the citation, never taken from the model's text", () => {
  const byNumber = new Map([
    [1, { url: "https://code.claude.com/docs/en/hooks", pageTitle: "Hooks" }],
    [2, { url: "https://code.claude.com/docs/en/settings", pageTitle: "Settings" }],
  ]);
  const out = appendSourceLinks("- hooks and settings [c1][c2]\n- nothing here", byNumber);
  assert.match(out, /\[Hooks\]\(https:\/\/code\.claude\.com\/docs\/en\/hooks\) · \[Settings\]\(https:\/\/code\.claude\.com\/docs\/en\/settings\)/);
  assert.equal(out.split("\n")[1], "- nothing here");
});

test("a bullet that already carries its own link is left alone", () => {
  const byNumber = new Map([[1, { url: "https://e.com/a", pageTitle: "A" }]]);
  const line = "- see [the docs](https://e.com/other) [c1]";
  assert.equal(appendSourceLinks(line, byNumber), line);
});

// Everything below came out of the independent reviewer's findings on the first
// real build. Each one is a rule in code, not a plea in the prompt.

test("a page's surface comes from its own URL", () => {
  const at = (p) => detectSurface({ url: `https://developers.openai.com${p}` });
  assert.equal(at("/codex/enterprise/access-tokens.md"), "admin only");
  assert.equal(at("/codex/administration.md"), "admin only");
  assert.equal(at("/codex/cloud/internet-access.md"), "cloud");
  assert.equal(at("/codex/app/commands.md"), "desktop app");
  assert.equal(at("/codex/ide/commands.md"), "IDE extension");
  assert.equal(at("/codex/cli/reference.md"), "CLI");
  assert.equal(at("/codex/hooks.md"), null, "no claim is better than a guessed one");
});

// The reviewer traced four of the Claude Code guide's five worst errors to an
// Agent SDK page being read where a CLI page existed.
// Excluding the SDK pages took Claude Code from 42 chunks to 37. An
// index-keyed cache would have loaded map-01..37 and thrown away five chunks'
// findings about real pages, with nothing downstream able to notice.
test("resuming after the page set changes keeps every cached finding and re-reads only what is missing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guide-cache-"));
  const buildDir = path.join(dir, "guide-build", "demo");
  fs.mkdirSync(buildDir, { recursive: true });
  // Two answers from an earlier run, when the corpus was larger.
  fs.writeFileSync(
    path.join(buildDir, "map-01.json"),
    JSON.stringify({ pages: [1, 2], by: "antigravity", practices: [{ page: 1, topic: "daily-use", title: "From page one", what: "x", why: "", relevance: "core" }] }),
  );
  fs.writeFileSync(
    path.join(buildDir, "map-02.json"),
    JSON.stringify({ pages: [3], by: "antigravity", practices: [{ page: 3, topic: "cost", title: "From the last chunk", what: "y", why: "", relevance: "core" }] }),
  );

  const seen = [];
  const runners = {
    antigravity: async () => {
      throw new AiError("not used here");
    },
    codex: async () => {
      throw new AiError("not used here");
    },
    claude: async () => {
      seen.push("called");
      return JSON.stringify({
        tag: chunkTag([{ n: 4 }]),
        practices: [{ page: 4, topic: "safety", title: "Newly read", what: "z", why: "", relevance: "core" }],
      });
    },
  };

  // Page 4 is new; pages 1-3 are already covered even though the chunking differs.
  const chunks = [
    [{ n: 1, kind: "docs", title: "A", url: "https://x/a.md", text: "a" }, { n: 3, kind: "docs", title: "C", url: "https://x/c.md", text: "c" }],
    [{ n: 4, kind: "docs", title: "D", url: "https://x/d.md", text: "d" }],
  ];
  const cfg = { map: { provider: "antigravity", model: "match:x" }, mapFallbacks: [{ provider: "codex", model: "t" }, { provider: "claude", model: "sonnet" }] };
  const { practicesFor } = await resumeMap({ buildDir, chunks, label: "Demo", cfg, runners, log: () => {} });
  const titles = practicesFor.map((p) => p.title).sort();
  assert.deepEqual(titles, ["From page one", "From the last chunk", "Newly read"]);
  assert.equal(seen.length, 1, "only the chunk with an unread page was sent to a model");
  // The new answer is stored under a content-derived name, not the next index.
  const files = fs.readdirSync(buildDir).sort();
  assert.equal(files.length, 3);
  assert.ok(files.some((f) => f === `map-${chunkTag(chunks[1])}.json`));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("Agent SDK pages are a surface he does not work on", () => {
  assert.equal(detectSurface({ url: "https://code.claude.com/docs/en/agent-sdk/permissions.md" }), "SDK");
  assert.equal(detectSurface({ url: "https://code.claude.com/docs/en/permissions.md" }), null);
  assert.ok(SURFACES_HE_DOES_NOT_USE.includes("SDK"));
  assert.ok(SURFACES_HE_DOES_NOT_USE.includes("admin only"));
});

// This is what carries a surface exclusion through a map pass that ran before
// the exclusion existed — the pages were read, their findings must not survive.
test("a finding about a page the guide no longer draws from is dropped, not left unlinked", () => {
  const pages = new Map([[1, { n: 1, kind: "docs", title: "Permissions", url: "https://x/permissions.md" }]]);
  const findings = [
    { page: 1, topic: "safety", title: "Deny rules win", what: "They override allow.", why: "", relevance: "core" },
    { page: 99, topic: "safety", title: "SDK only thing", what: "settingSources: []", why: "", relevance: "core" },
  ];
  const { candidates, orphaned } = mergeCandidates(findings, pages);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].title, "Deny rules win");
  assert.equal(orphaned, 1);
});

test("a page with no telling URL is read for the docs' own words", () => {
  const url = "https://developers.openai.com/codex/environments/git-worktrees.md";
  assert.equal(detectSurface({ url, text: "Worktrees are available only in Codex in the ChatGPT desktop app." }), "desktop app");
  assert.equal(detectSurface({ url, text: "Codex CLI doesn't provide the Scheduled management interface." }), "desktop app");
  assert.equal(detectSurface({ url, text: "Hooks intercept tool calls before they run." }), null);
});

test("a bullet is badged only when every source it cites agrees, and never for the CLI", () => {
  const byNumber = new Map([
    [1, { surface: "desktop app" }],
    [2, { surface: "desktop app" }],
    [3, { surface: "CLI" }],
    [4, { surface: null }],
  ]);
  const out = prefixSurface(
    ["- both desktop [c1][c2]", "- mixed [c1][c3]", "- cli only [c3]", "- one unknown [c1][c4]"].join("\n"),
    byNumber,
  ).split("\n");
  assert.equal(out[0], "- *(desktop app)* both desktop [c1][c2]");
  assert.equal(out[1], "- mixed [c1][c3]", "a bullet about two surfaces gets no badge");
  assert.equal(out[2], "- cli only [c3]", "the CLI is the assumed surface, so it is never badged");
  assert.equal(out[3], "- one unknown [c1][c4]", "silence beats a badge built from a partial answer");
});

// The first real build shipped `--output-schema./schema.json`; the docs say
// `--output-schema ./schema.json`.
test("a command that is not verbatim in the docs is reported", () => {
  const corpus = "Run codex exec --output-schema ./schema.json to force JSON. Set log_dir = \"/tmp\" in config.";
  const found = unverifiedSnippets(
    "- use `--output-schema./schema.json` [c1]\n- and `--output-schema ./schema.json` [c2]\n- and `log_dir = \"/tmp\"` [c3]",
    corpus,
  );
  assert.deepEqual(found, ["--output-schema./schema.json"]);
});

// `claude --plugin-dir./path/to/plugin` — the docs name the flag but never
// show it with a path, so there is no verbatim string to repair against.
test("a flag glued to a value is fixed when the FLAG is real, even if the whole command is not in the docs", () => {
  const corpus = "Load a plugin from disk with `--plugin-dir`. See also --settings and --verbose.";
  const { markdown, fixes } = repairSnippets("- run `claude --plugin-dir./path/to/plugin` [c1]", corpus);
  assert.match(markdown, /`claude --plugin-dir \.\/path\/to\/plugin`/);
  assert.deepEqual(fixes, [{ from: "claude --plugin-dir./path/to/plugin", to: "claude --plugin-dir ./path/to/plugin" }]);
});

// A guide shipped `[ "$CLAUDE_CODE_REMOTE"!= "true" ]`. The missing space makes
// `test` report "unary operator expected" and return false, so the guard never
// fires and the cloud-only install it was fencing off runs on his laptop.
test("a comparison glued to its operands is repaired, because in shell that inverts a guard", () => {
  const corpus = 'Guard it: if [ "$CLAUDE_CODE_REMOTE" != "true" ]; then exit 0; fi';
  const { markdown, fixes } = repairSnippets('- guard with `[ "$CLAUDE_CODE_REMOTE"!= "true" ]` [c1]', corpus);
  assert.match(markdown, /\[ "\$CLAUDE_CODE_REMOTE" != "true" \]/);
  assert.equal(fixes.length, 1);
});

test("an invented flag is left alone rather than tidied into something plausible", () => {
  const corpus = "Load a plugin from disk with `--plugin-dir`.";
  const { markdown, fixes } = repairSnippets("- run `claude --made-up-flag./path` [c1]", corpus);
  assert.match(markdown, /`claude --made-up-flag\.\/path`/, "untouched");
  assert.deepEqual(fixes, []);
});

test("ordinary prose in backticks is not treated as a command", () => {
  assert.deepEqual(unverifiedSnippets("- press `Enter` to steer, or `Tab` [c1]", "nothing here"), []);
});

test("citations are found and then stripped, leaving clean prose", () => {
  assert.deepEqual([...citedCandidates("a [c3] b [c12]")], [3, 12]);
  assert.equal(stripCitations("Plan first [c3] , then build [c12]."), "Plan first, then build.");
});

test("an uncited opening paragraph is replaced rather than kept", () => {
  assert.equal(checkProse("It is a great tool.", new Set([1]), "").replaced, true);
  assert.equal(checkProse("It drives your terminal [c1].", new Set([1]), "").replaced, false);
});

test("the offline guide carries every candidate with its real link, grouped by section", () => {
  const sections = offlineSections([
    { c: 1, topic: "daily-use", title: "T1", text: "t1", url: "https://e.com/a", pageTitle: "A" },
    { c: 2, topic: "cost", title: "T2", text: "t2", url: "https://e.com/b", pageTitle: "B" },
  ]);
  assert.deepEqual(sections.map((s) => s.id), ["daily-use", "cost"]);
  assert.match(sections[0].body, /\[A\]\(https:\/\/e\.com\/a\)/);
});

// -------------------------------------------------------- the whole build

function tinyCorpus(dir) {
  const cdir = path.join(dir, "corpus", "demo", "docs");
  fs.mkdirSync(cdir, { recursive: true });
  fs.writeFileSync(path.join(cdir, "hooks.md"), "# Hooks\n\nHooks run shell commands.");
  fs.writeFileSync(
    path.join(dir, "corpus", "demo", "manifest.json"),
    JSON.stringify({
      product: "demo",
      label: "Demo",
      pages: [{ n: 1, slug: "hooks", file: "docs/hooks.md", url: "https://e.com/docs/hooks.md", title: "Hooks", kind: "docs", bytes: 30 }],
    }),
  );
}

const DEMO_CONFIG = {
  archive: { corpora: [{ id: "demo", label: "Demo", url: "https://e.com/llms.txt", guide: "guides/demo.md" }] },
  guides: { chunkBytes: 100000, map: { provider: "claude", model: "sonnet" }, reduce: { model: "opus" } },
};

test("buildGuide writes an anchored guide and a map.json, with links attached from citations", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guide-build-"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guide-root-"));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });
  tinyCorpus(dir);

  let call = 0;
  const claude = async (prompt) => {
    call += 1;
    if (call === 1) {
      return JSON.stringify({
        tag: prompt.match(/CHUNK TAG: (\w+)/)[1],
        practices: [{ page: 1, topic: "extending", title: "Hooks run shell commands", what: "They run at fixed points.", why: "", relevance: "core" }],
      });
    }
    return "## Extending it\n\n- **Hooks** run a shell command at fixed points. [c1]\n- This one cites nothing.\n\n## When it goes wrong\n\n";
  };

  const res = await buildGuide({
    product: "demo",
    config: DEMO_CONFIG,
    dataDir: dir,
    root,
    log: () => {},
    runners: { claude },
  });

  assert.equal(res.usedFallback, false);
  assert.equal(res.dropped, 1);
  const md = fs.readFileSync(path.join(root, "guides/demo.md"), "utf8");
  assert.match(md, /<!-- section: extending -->/);
  assert.match(md, /\[Hooks\]\(https:\/\/e\.com\/docs\/hooks\)/);
  assert.ok(!md.includes("cites nothing"));
  // An empty heading the model wrote never reaches the file.
  assert.ok(!md.includes("troubleshooting"));
  // Every guide gets the two sections the weekly run needs, even on a first build.
  assert.match(md, /<!-- section: recently-noted -->/);
  assert.match(md, /<!-- section: what-changed -->/);
  assert.doesNotThrow(() => parseGuide(md));

  const map = JSON.parse(fs.readFileSync(path.join(root, "guides/demo.map.json"), "utf8"));
  assert.equal(map.sections.find((s) => s.id === "extending").present, true);
  assert.equal(map.sources.usedFallback, false);
});

test("when the reduce pass fails the guide STILL ships, as the raw findings, and says so", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guide-build-"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guide-root-"));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });
  tinyCorpus(dir);

  let call = 0;
  const claude = async (prompt) => {
    call += 1;
    if (call === 1) {
      return JSON.stringify({
        tag: prompt.match(/CHUNK TAG: (\w+)/)[1],
        practices: [{ page: 1, topic: "extending", title: "Hooks run shell commands", what: "They run at fixed points.", why: "", relevance: "core" }],
      });
    }
    throw new AiError("claude", "exit 1: out of tokens");
  };

  const res = await buildGuide({ product: "demo", config: DEMO_CONFIG, dataDir: dir, root, log: () => {}, runners: { claude } });
  assert.equal(res.usedFallback, true);
  const md = fs.readFileSync(path.join(root, "guides/demo.md"), "utf8");
  // The footer must not claim work that did not happen (Section 6's rule).
  assert.match(md, /could not be written up/);
  assert.ok(!md.includes("Nothing was written from memory"));
  assert.match(md, /\[Hooks\]\(https:\/\/e\.com\/docs\/hooks\)/);
  assert.doesNotThrow(() => parseGuide(md));
});

// ------------------------------------------------------------- pull-docs

test("slugFor is path-derived, stable, and keeps more of the path on a collision", () => {
  const taken = new Set();
  const a = slugFor("https://code.claude.com/docs/en/hooks.md", taken);
  taken.add(a);
  assert.equal(a, "hooks");
  assert.equal(slugFor("https://code.claude.com/docs/en/agent-sdk/hooks.md", taken), "agent-sdk--hooks");
  assert.equal(slugFor("https://code.claude.com/docs/en/hooks.md", new Set()), "hooks");
});

test("firstHeading reads a page's own title", () => {
  assert.equal(firstHeading("# Use hooks\n\ntext"), "Use hooks");
  assert.equal(firstHeading("no heading"), null);
});

test("fetchPage classifies the three live traps instead of throwing", async () => {
  const soft404 = await fetchPage(
    { mdUrl: "https://vercel.com/docs/nope.md" },
    { fetchImpl: async () => ({ body: "# Page Not Found\n", finalUrl: "x" }) },
  );
  assert.equal(soft404.kind, "missing");

  const wrongType = await fetchPage(
    { mdUrl: "https://developers.openai.com/codex/community/codex-for-oss.md" },
    {
      fetchImpl: async () => {
        const err = new Error('returned HTTP 200 with content-type "text/html" — expected markdown');
        err.kind = "format";
        throw err;
      },
    },
  );
  assert.equal(wrongType.kind, "wrong-type");

  const ok = await fetchPage(
    { mdUrl: "https://code.claude.com/docs/en/hooks.md" },
    { fetchImpl: async () => ({ body: "> Fetch the complete documentation index at llms.txt\n\n# Hooks\n\nreal content here, long enough to pass", finalUrl: "u" }) },
  );
  assert.equal(ok.kind, "ok");
  // The boilerplate prelude both sites prepend to every page is gone.
  assert.ok(!ok.body.includes("documentation index"));
});

test("pullCorpus counts the pages it could not use and still writes a manifest", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pull-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const index = "# Docs\n\n## Docs\n\n- [Good](https://e.com/docs/good.md): fine\n- [Bad](https://e.com/docs/bad.md): a stub\n- [Bundle](https://e.com/llms-full.txt): never fetched\n";
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    if (url.endsWith("llms.txt")) return { body: index, finalUrl: url };
    if (url.endsWith("bad.md")) return { body: "# Page Not Found\n", finalUrl: url };
    return { body: "# Good\n\nreal content, long enough to be a real page", finalUrl: url };
  };

  const manifest = await pullCorpus({
    corpus: { id: "demo", label: "Demo", url: "https://e.com/llms.txt" },
    dataDir: dir,
    spacingMs: 0,
    fetchImpl,
    log: () => {},
  });

  assert.equal(manifest.counts.docs, 1);
  assert.equal(manifest.problems.length, 1);
  assert.equal(manifest.problems[0].kind, "missing");
  // Rule 2: the multi-megabyte bundle is never requested.
  assert.ok(!seen.some((u) => u.includes("llms-full")));
  assert.equal(manifest.pages[0].n, 1);
  assert.ok(fs.existsSync(path.join(dir, "corpus", "demo", "docs", "good.md")));
});

test("a supplemental page newly present in the index is archived once, not duplicated", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pull-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let pageFetches = 0;
  const url = "https://e.com/docs/reference.md";
  const manifest = await pullCorpus({
    corpus: {
      id: "demo",
      label: "Demo",
      url: "https://e.com/llms.txt",
      manualPages: [{ title: "Reference fallback", url }],
    },
    dataDir: dir,
    spacingMs: 0,
    fetchImpl: async (requested) => {
      if (requested.endsWith("llms.txt")) return { body: `# Docs\n\n- [Reference](${url}): full reference`, finalUrl: requested };
      pageFetches += 1;
      return { body: "# Reference\n\nThe complete reference has enough real documentation text to pass the missing-page guard.", finalUrl: requested };
    },
  });
  assert.equal(manifest.pages.length, 1);
  assert.equal(pageFetches, 1);
});

test("a forced refresh keeps the last verified page when one source fetch fails", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pull-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const index = "# Docs\n\n- [Good](https://e.com/docs/good.md): fine\n";
  await pullCorpus({
    corpus: { id: "demo", label: "Demo", url: "https://e.com/llms.txt" },
    dataDir: dir,
    spacingMs: 0,
    fetchImpl: async (url) => ({ body: url.endsWith("llms.txt") ? index : "# Good\n\nVerified copy with enough real documentation text to pass the missing-page guard.", finalUrl: url }),
  });
  const refreshed = await pullCorpus({
    corpus: { id: "demo", label: "Demo", url: "https://e.com/llms.txt" },
    dataDir: dir,
    spacingMs: 0,
    force: true,
    fetchImpl: async (url) => {
      if (url.endsWith("llms.txt")) return { body: index, finalUrl: url };
      throw new Error("temporary network failure");
    },
  });
  assert.equal(refreshed.pages.length, 1);
  assert.equal(refreshed.counts.stale, 1);
  assert.match(fs.readFileSync(path.join(dir, "corpus", "demo", "docs", "good.md"), "utf8"), /Verified copy/);
});

test("an academy catalog failure keeps the last verified course pages", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pull-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const corpusRoot = path.join(dir, "corpus", "demo");
  fs.mkdirSync(path.join(corpusRoot, "academy"), { recursive: true });
  fs.writeFileSync(path.join(corpusRoot, "academy", "course.md"), "# Course\n\nSource: https://academy.example/course\n\nLast verified lesson text.");
  fs.writeFileSync(
    path.join(corpusRoot, "manifest.json"),
    JSON.stringify({ pages: [] }),
  );
  const index = "# Docs\n\n- [Good](https://e.com/docs/good.md): fine\n";
  const manifest = await pullCorpus({
    corpus: { id: "demo", label: "Demo", url: "https://e.com/llms.txt", academy: { url: "https://academy.example" } },
    dataDir: dir,
    spacingMs: 0,
    force: true,
    fetchImpl: async (url) => ({ body: url.endsWith("llms.txt") ? index : "# Good\n\nEnough real documentation text to pass the missing-page guard.", finalUrl: url }),
    academyImpl: async () => { throw new Error("catalog markup changed"); },
  });
  assert.equal(manifest.pages.filter((page) => page.kind === "academy").length, 1);
  assert.match(manifest.pages.find((page) => page.kind === "academy").staleBecause, /catalog markup changed/);
  assert.equal(manifest.pages.find((page) => page.kind === "academy").url, "https://academy.example/course");
});

test("one academy course-page failure keeps that course while refreshing the others", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pull-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const corpusRoot = path.join(dir, "corpus", "demo");
  fs.mkdirSync(path.join(corpusRoot, "academy"), { recursive: true });
  fs.writeFileSync(path.join(corpusRoot, "academy", "old.md"), "# Old course\n\nSource: https://academy.example/old\n\nLast verified lesson text.");
  fs.writeFileSync(
    path.join(corpusRoot, "manifest.json"),
    JSON.stringify({ pages: [{ kind: "academy", file: "academy/old.md", slug: "academy--old", url: "https://academy.example/old", title: "Old course" }] }),
  );
  const index = "# Docs\n\n- [Good](https://e.com/docs/good.md): fine\n";
  const manifest = await pullCorpus({
    corpus: { id: "demo", label: "Demo", url: "https://e.com/llms.txt", academy: { url: "https://academy.example" } },
    dataDir: dir,
    spacingMs: 0,
    force: true,
    fetchImpl: async (url) => ({ body: url.endsWith("llms.txt") ? index : "# Good\n\nEnough real documentation text to pass the missing-page guard.", finalUrl: url }),
    academyImpl: async () => ({ pages: [], notes: ["old failed"], failedUrls: ["https://academy.example/old"], catalogComplete: true }),
  });
  const kept = manifest.pages.find((page) => page.url === "https://academy.example/old");
  assert.ok(kept);
  assert.match(kept.staleBecause, /academy page or listing failed/);
});

test("a corpus that yields no pages is a loud failure, not an empty manifest", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pull-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  await assert.rejects(
    pullCorpus({
      corpus: { id: "demo", label: "Demo", url: "https://e.com/llms.txt" },
      dataDir: dir,
      fetchImpl: async () => ({ body: "# Docs\n\nnothing linked here", finalUrl: "u" }),
      log: () => {},
    }),
    /no pages in scope/,
  );
});

test("a course page is written with its title, blurb and source URL", () => {
  const md = courseMarkdown({ title: "Claude Code in Action", description: "Run long sessions.", body: "Curriculum | Hooks", url: "https://anthropic.skilljar.com/claude-code-in-action" });
  assert.match(md, /^# Claude Code in Action/);
  assert.match(md, /Source: https:\/\/anthropic\.skilljar\.com\/claude-code-in-action/);
  assert.match(md, /Curriculum \| Hooks/);
  assert.equal(courseSlug("https://academy.openai.com/en/public/videos/intro-to-codex"), "videos--intro-to-codex");
});

// --------------------------------------------------- the Antigravity models

test("a capability pattern picks the first listed model containing every word", () => {
  const models = ["gemini-3.6-flash-low", "gemini-3.1-pro-high", "gemini-3.1-pro-low", "claude-sonnet-4-6"];
  assert.equal(matchAntigravityModel("match:3.1+pro+low", models), "gemini-3.1-pro-low");
  assert.equal(matchAntigravityModel("match:3.6+flash", models), "gemini-3.6-flash-low");
  assert.throws(() => matchAntigravityModel("match:4.0+pro", models), /no Antigravity model matches/);
});

test("the denylisted model can never be selected, by pattern or by name", () => {
  const models = ["gemini-3.5-flash-high", "gemini-3.5-flash-low"];
  assert.equal(ANTIGRAVITY_DENYLIST.includes("gemini-3.5-flash-high"), true);
  assert.equal(matchAntigravityModel("match:3.5+flash", models), "gemini-3.5-flash-low");
});

test("every skeleton section id is unique and every one has a 'what belongs here' sentence", () => {
  assert.equal(new Set(SECTION_IDS).size, SECTION_IDS.length);
  for (const s of GUIDE_SECTIONS) {
    assert.ok(s.belongs && s.belongs.length > 20, `${s.id} needs a belongs sentence`);
    assert.ok(s.title && !s.title.includes("#"));
  }
});
