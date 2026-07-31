import test from "node:test";
import assert from "node:assert/strict";
import {
  BRIEFS,
  appendSourceLinks,
  areaLabel,
  buildBriefPrompt,
  citedNumbers,
  dayLabel,
  dropEmptyHeadings,
  enforceCitations,
  markAlerted,
  offlineBrief,
  staleLabelFor,
  stripCitations,
  tidyMarkdown,
  writeBrief,
} from "../writer/digest.mjs";

function entry(n, over = {}) {
  return {
    n,
    fact: {
      source: "claude-code-changelog",
      brief: "ai-tools",
      area: "claude-code",
      tier: "official",
      title: `Fact number ${n}`,
      url: `https://code.claude.com/${n}`,
      published: "2026-07-29",
      text: `The body of fact ${n}.`,
      ...over,
    },
    alertedOn: over.alertedOn || null,
  };
}

const AI_TOOLS = BRIEFS[0];
const base = { brief: AI_TOOLS, date: "Sunday, August 2, 2026", sheetName: "week-2026-08-02-combined.txt" };

// --- the post-check that makes the whole architecture true --------------------

test("a bullet citing nothing is deleted before Anthony ever sees it", () => {
  const md = ["- a real one [1]", "- one the model made up", "- another real one [2]"].join("\n");
  const { markdown, dropped, bullets } = enforceCitations(md, new Set([1, 2]));
  assert.equal(bullets, 3);
  assert.equal(dropped, 1);
  assert.equal(markdown.includes("made up"), false);
});

test("a bullet citing a number from another brief's slice is deleted too", () => {
  const { dropped, markdown } = enforceCitations("- borrowed from the web-stack brief [99]", new Set([1, 2]));
  assert.equal(dropped, 1);
  assert.equal(markdown.trim(), "");
});

test("citations are found in every shape a model writes them", () => {
  assert.deepEqual([...citedNumbers("a [3] b [4][5] c [6, 7]")].sort((a, b) => a - b), [3, 4, 5, 6, 7]);
});

test("stripping citations leaves markdown links alone", () => {
  assert.equal(
    stripCitations("See [the changelog](https://code.claude.com/x) for this [7]."),
    "See [the changelog](https://code.claude.com/x) for this.",
  );
});

// --- the reader-facing shaping ------------------------------------------------

test("a heading with nothing under it is dropped, not left saying 'nothing this week'", () => {
  const md = ["## Official — Codex", "", "## Official — Claude Code", "", "- a thing [1]", "", "## Community worth a look", ""].join("\n");
  const out = dropEmptyHeadings(md);
  assert.equal(out.includes("Official — Codex"), false);
  assert.equal(out.includes("Community worth a look"), false);
  assert.equal(out.includes("Official — Claude Code"), true);
});

test("headings always end up with a blank line above and below them", () => {
  const out = tidyMarkdown("Lede sentence.\n## Official — Codex\n- a thing\n## Community worth a look\n- another");
  assert.match(out, /Lede sentence\.\n\n## Official — Codex\n\n- a thing\n\n## Community worth a look\n\n- another/);
});

test("something already alerted during the week is marked, and never marked twice", () => {
  const once = markAlerted("- the breaking change [4]", new Map([[4, "Tue"]]));
  assert.equal(once, "- the breaking change [4] (alerted Tue)");
  assert.equal(markAlerted(once, new Map([[4, "Tue"]])), once);
});

test("dayLabel names the weekday an alert actually went out on", () => {
  assert.equal(dayLabel("2026-07-28T08:20:00.000Z"), "Tue");
  assert.equal(dayLabel("not a date"), null);
});

test("area names become headings Anthony would recognise", () => {
  assert.equal(areaLabel("local-ai"), "Free and local models");
  assert.equal(areaLabel("something-new"), "something-new");
});

// --- the prompt ---------------------------------------------------------------

test("the prompt separates official from community and never leaks another brief's facts", () => {
  const prompt = buildBriefPrompt({
    brief: AI_TOOLS,
    entries: [entry(1), entry(2, { tier: "community", source: "reddit", area: "claude-code" })],
  });
  assert.match(prompt, /OFFICIAL FACTS/);
  assert.match(prompt, /COMMUNITY FACTS/);
  assert.match(prompt, /\[1\] Claude Code · claude-code-changelog\n/);
  assert.match(prompt, /\[2\] Claude Code · reddit · community/);
  assert.match(prompt, /never state or imply how popular/i);
});

test("a fact with no text says so rather than inviting the model to guess", () => {
  const prompt = buildBriefPrompt({ brief: AI_TOOLS, entries: [entry(1, { text: "" })] });
  assert.match(prompt, /do not invent what it said/);
});

// --- the whole brief ----------------------------------------------------------

test("a normal week produces a brief with the citations checked and then stripped", async () => {
  const runModel = async () =>
    ["Two things changed [1][2].", "", "## Official — Claude Code", "- the first thing [1]", "- the second thing [2]"].join("\n");
  const result = await writeBrief({ ...base, entries: [entry(1), entry(2)], runModel });
  assert.equal(result.usedFallback, false);
  assert.equal(result.dropped, 0);
  assert.equal(/\[\d+\]/.test(result.markdown), false);
  assert.match(result.markdown, /# AI Tools Brief/);
  assert.match(result.markdown, /from 2 things found this week/);
  assert.match(result.markdown, /week-2026-08-02-combined\.txt/);
});

test("a forced model failure still ships a brief, built from the raw facts", async () => {
  const runModel = async () => {
    throw new Error("claude exit 1: not logged in");
  };
  const result = await writeBrief({ ...base, entries: [entry(1), entry(2)], runModel });
  assert.equal(result.usedFallback, true);
  assert.match(result.error, /not logged in/);
  assert.match(result.markdown, /could not be produced this week/);
  assert.match(result.markdown, /Fact number 1/);
  assert.match(result.markdown, /Fact number 2/);
  assert.equal(/\[\d+\]/.test(result.markdown.replace(/\]\(/g, "](")), false);
});

test("an empty response is a failure, not an empty brief", async () => {
  const result = await writeBrief({ ...base, entries: [entry(1)], runModel: async () => "   " });
  assert.equal(result.usedFallback, true);
  assert.match(result.markdown, /Fact number 1/);
});

test("a write-up where every bullet is uncited falls back rather than shipping nothing", async () => {
  const runModel = async () => "Here is the week.\n\n## Official — Claude Code\n- invented\n- also invented";
  const result = await writeBrief({ ...base, entries: [entry(1)], runModel });
  assert.equal(result.usedFallback, true);
  assert.match(result.error, /cited nothing on the sheet/);
  assert.match(result.markdown, /Fact number 1/);
});

test("a partly-uncited write-up keeps the good bullets and counts the dropped ones", async () => {
  const runModel = async () => "The week [1].\n\n## Official — Claude Code\n- real [1]\n- invented";
  const result = await writeBrief({ ...base, entries: [entry(1)], runModel });
  assert.equal(result.usedFallback, false);
  assert.equal(result.dropped, 1);
  assert.match(result.markdown, /1 sentence was removed for citing nothing/);
});

test("an uncited lede is replaced instead of being trusted", async () => {
  const runModel = async () => "This week was quiet and I am summarising from memory.\n\n## Official — Claude Code\n- real [1]";
  const result = await writeBrief({ ...base, entries: [entry(1)], runModel });
  assert.equal(result.markdown.includes("This week was quiet"), false);
  assert.match(result.markdown, /The short version:/);
});

test("something alerted mid-week reads '(alerted Tue)' in the brief", async () => {
  const runModel = async () => "The week [1].\n\n## Official — Claude Code\n- the breaking change [1]";
  const result = await writeBrief({ ...base, entries: [{ ...entry(1), alertedOn: "Tue" }], runModel });
  assert.match(result.markdown, /- the breaking change .*\(alerted Tue\)/);
});

test("failed sources are listed by the code, not written by the model", async () => {
  const runModel = async () => "The week [1].\n\n## Official — Claude Code\n- real [1]";
  const result = await writeBrief({
    ...base,
    entries: [entry(1)],
    failures: [{ id: "reddit", kind: "http", message: "429 from r/ClaudeAI after 3 tries" }],
    runModel,
  });
  assert.match(result.markdown, /## Sources that failed/);
  assert.match(result.markdown, /`reddit` — 429 from r\/ClaudeAI/);
});

test("the guide-updates heading is absent until there are guide updates", async () => {
  const runModel = async () => "The week [1].\n\n## Official — Claude Code\n- real [1]";
  const without = await writeBrief({ ...base, entries: [entry(1)], runModel });
  assert.equal(without.markdown.includes("Guide updates this week"), false);

  const withOne = await writeBrief({
    ...base,
    entries: [entry(1)],
    guideUpdates: [{ guide: "claude-code.md", summary: "added the new hook", section: "hooks" }],
    runModel,
  });
  assert.match(withOne.markdown, /## Guide updates this week/);
  assert.match(withOne.markdown, /added the new hook/);
});

test("a brief with no facts says so plainly and never calls a model", async () => {
  let called = false;
  const result = await writeBrief({
    ...base,
    entries: [],
    runModel: async () => {
      called = true;
      return "x";
    },
  });
  assert.equal(called, false);
  assert.match(result.markdown, /Nothing new this week/);
});

test("the offline template groups by area and keeps every fact", () => {
  const md = offlineBrief({
    brief: AI_TOOLS,
    entries: [entry(1), entry(2, { area: "codex" }), entry(3, { tier: "community", source: "reddit" })],
    reason: "the model timed out",
  });
  assert.match(md, /## Official — Claude Code/);
  assert.match(md, /## Official — Codex/);
  assert.match(md, /## Community worth a look/);
  for (const n of [1, 2, 3]) assert.match(md, new RegExp(`Fact number ${n}`));
});

test("a fallback brief never claims a write-up was checked, because there was none", async () => {
  const good = await writeBrief({ ...base, entries: [entry(1)], runModel: async () => "The week [1].\n\n## Official — Claude Code\n- real [1]" });
  assert.match(good.markdown, /checked against the fact sheet/);

  const fell = await writeBrief({
    ...base,
    entries: [entry(1)],
    runModel: async () => {
      throw new Error("claude exit 1");
    },
  });
  assert.equal(fell.markdown.includes("checked against the fact sheet"), false);
  assert.match(fell.markdown, /copied straight off the fact sheet/);
});

test("every bullet gets a tappable source link, built from its own citation", async () => {
  const runModel = async () => "The week [1][2].\n\n## Official — Claude Code\n- the first thing [1]\n- both at once [1][2]";
  const result = await writeBrief({ ...base, entries: [entry(1), entry(2)], runModel });
  assert.match(result.markdown, /- the first thing — \[code\.claude\.com\]\(https:\/\/code\.claude\.com\/1\)/);
});

test("a bullet the model already linked is left alone", () => {
  const line = "- see [the changelog](https://code.claude.com/x) [1]";
  assert.equal(appendSourceLinks(line, new Map([[1, "https://code.claude.com/1"]])), line);
});

test("a fact with no url simply gets no link, never a broken one", () => {
  assert.equal(appendSourceLinks("- a thing [1]", new Map()), "- a thing [1]");
});

test("the source link and the alerted note sit together and read in order", async () => {
  const runModel = async () => "The week [1].\n\n## Official — Claude Code\n- the breaking change [1]";
  const result = await writeBrief({ ...base, entries: [{ ...entry(1), alertedOn: "Tue" }], runModel });
  assert.match(result.markdown, /- the breaking change — \[code\.claude\.com\]\(https:\/\/code\.claude\.com\/1\) \(alerted Tue\)/);
});

test("a bullet about something published before this week says so", async () => {
  const runModel = async () => "The week [1][2].\n\n## Official — Claude Code\n- an old one [1]\n- a fresh one [2]";
  const result = await writeBrief({
    ...base,
    weekFrom: "2026-07-26T00:00:00.000Z",
    entries: [entry(1, { published: "2026-06-06" }), entry(2, { published: "2026-07-29" })],
    runModel,
  });
  assert.match(result.markdown, /- an old one — \[code\.claude\.com\]\(\S+\), published June 6/);
  assert.equal(/- a fresh one[^\n]*published/.test(result.markdown), false, "an item from this week is not date-stamped");
});

test("staleLabelFor only fires for things older than the week", () => {
  assert.equal(staleLabelFor("2026-06-06", "2026-07-26T00:00:00.000Z"), "published June 6");
  assert.equal(staleLabelFor("2026-07-29", "2026-07-26T00:00:00.000Z"), null);
  assert.equal(staleLabelFor(undefined, "2026-07-26T00:00:00.000Z"), null);
  assert.equal(staleLabelFor("2026-06-06", null), null);
});

test("the prompt spells out the accuracy failures a brief must not make", () => {
  const p = buildBriefPrompt({ brief: AI_TOOLS, entries: [entry(1)] });
  assert.match(p, /NEVER INVERT WHO IS AFFECTED/);
  assert.match(p, /KEEP EVERY QUALIFIER/);
  assert.match(p, /A COMMUNITY FACT IS NOT AN OFFICIAL ONE/);
  assert.match(p, /A TITLE-ONLY FACT IS NOT A RECOMMENDATION/);
  assert.match(p, /DON'T PAD WITH NON-NEWS/);
  assert.match(p, /NEVER DROP A DATED CHANGE/);
});
