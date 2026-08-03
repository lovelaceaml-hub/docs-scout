/**
 * The shape of a living guide, and the anchors that make it surgically editable.
 *
 * A guide is not a document that gets regenerated — regenerating it would throw
 * away every correction Anthony ever made to it. It is a document that gets
 * EDITED, one section at a time, by the weekly run (Section 8). For that to be
 * safe, three things have to be true:
 *
 *   1. Every section is delimited by a comment pair that survives editing:
 *          <!-- section: daily-use -->
 *          ## Using it day to day
 *          …
 *          <!-- /section: daily-use -->
 *      The id is repeated on the closing tag on purpose. An unbalanced or
 *      crossed pair is then detectable, and `parseGuide()` throws rather than
 *      splicing new text into the wrong place.
 *
 *   2. The section list is FIXED and shared by all five guides, so the updater
 *      never has to invent a heading, and "which section does this belong in?"
 *      is a choice from a short list rather than free text.
 *
 *   3. A section with nothing to say is left OUT of the file (an empty heading
 *      is noise — the same rule the Sunday briefs follow), but stays in the
 *      map.json with `present: false` and its position, so the updater knows
 *      exactly where to insert it the day there is something to file.
 */

/**
 * The skeleton. Order here is the order in the file.
 *
 * `belongs` is written for a model: it is the sentence the weekly updater and
 * the guide builder are both shown when deciding where a practice goes.
 */
export const GUIDE_SECTIONS = [
  {
    id: "what-it-is",
    title: "What this is, in one minute",
    belongs: "What the tool actually is and what it is for, in plain words. No settings, no flags.",
  },
  {
    id: "daily-use",
    title: "Using it day to day",
    belongs:
      "How to actually work with it: how to ask for things, plan, review, correct course, keep a long session on track. The habits that make it work well.",
  },
  {
    id: "setup-and-config",
    title: "Setup and configuration",
    belongs: "Installation, settings files, project instructions, environment variables, model choice, anything you configure once.",
  },
  {
    id: "extending",
    title: "Extending it",
    belongs: "Skills, subagents, plugins, MCP servers, hooks, custom commands and tools — the ways you add capability to it.",
  },
  {
    id: "automation",
    title: "Running it without you",
    belongs: "Headless and scripted use, scheduled runs, CI and GitHub, piping it into your own pipelines, unattended work.",
  },
  {
    id: "safety",
    title: "Permissions, safety and what it can touch",
    belongs: "Permission modes, sandboxing, approval, secrets, what it is allowed to read, write, run or reach on the network.",
  },
  {
    id: "cost",
    title: "Cost, limits and models",
    belongs: "Which model to use for what, usage limits, token and context budget, pricing, anything that decides what a session costs.",
  },
  {
    id: "troubleshooting",
    title: "When it goes wrong",
    belongs: "Known failure modes, error messages, debugging, recovery, things that silently do not work.",
  },
  {
    id: "worth-adopting",
    title: "Worth adopting (you're not using this yet)",
    belongs:
      "Capabilities that are real, documented and would genuinely help him, but that nothing in his current way of working uses. Anthony asked for this section by name.",
  },
  {
    id: "courses",
    title: "Courses worth doing",
    belongs: "Official academy courses and lessons, what each one covers, and roughly how much of his time it costs.",
  },
  {
    id: "recently-noted",
    title: "Recently noted (not yet filed)",
    belongs:
      "Things the weekly run found that do not fit any section above yet. Kept verbatim rather than forced into the wrong place.",
  },
  {
    id: "what-changed",
    title: "What changed",
    belongs: "A dated log of edits to THIS guide. Never product release notes.",
  },
];

export const SECTION_IDS = GUIDE_SECTIONS.map((s) => s.id);

export function sectionById(id) {
  return GUIDE_SECTIONS.find((s) => s.id === id) || null;
}

/** The section list as a model is shown it, one line each. */
export function sectionMenu() {
  return GUIDE_SECTIONS.filter((s) => s.id !== "recently-noted" && s.id !== "what-changed")
    .map((s) => `  ${s.id} — ${s.title}: ${s.belongs}`)
    .join("\n");
}

const OPEN = (id) => `<!-- section: ${id} -->`;
const CLOSE = (id) => `<!-- /section: ${id} -->`;

export class GuideAnchorError extends Error {
  constructor(message) {
    super(message);
    this.name = "GuideAnchorError";
  }
}

const OPEN_RE = /^<!--\s*section:\s*([a-z0-9-]+)\s*-->\s*$/;
const CLOSE_RE = /^<!--\s*\/section:\s*([a-z0-9-]+)\s*-->\s*$/;

/**
 * Read a guide's anchors.
 *
 * Throws on anything structurally wrong — an unclosed section, a close with no
 * open, a mismatched id, a nested section, the same id twice. A guide whose
 * anchors are damaged must fail loudly and be left untouched, because the
 * alternative is an automated edit landing in the middle of someone else's
 * paragraph.
 *
 * @returns {{preamble: string[], sections: Array<{id,title,body,openLine,closeLine}>, lines: string[]}}
 */
export function parseGuide(markdown) {
  const lines = String(markdown ?? "").split("\n");
  const sections = [];
  const seen = new Set();
  let open = null;
  let buf = [];
  const preamble = [];

  lines.forEach((line, i) => {
    const o = line.match(OPEN_RE);
    const c = line.match(CLOSE_RE);
    if (o) {
      if (open) throw new GuideAnchorError(`section "${o[1]}" opens on line ${i + 1} while "${open.id}" is still open`);
      if (seen.has(o[1])) throw new GuideAnchorError(`section "${o[1]}" opens twice (line ${i + 1})`);
      seen.add(o[1]);
      open = { id: o[1], openLine: i };
      buf = [];
      return;
    }
    if (c) {
      if (!open) throw new GuideAnchorError(`section "${c[1]}" closes on line ${i + 1} but was never opened`);
      if (open.id !== c[1]) throw new GuideAnchorError(`section "${open.id}" is closed by "${c[1]}" on line ${i + 1}`);
      const body = buf.join("\n").trim();
      const heading = body.match(/^##\s+(.+)$/m);
      sections.push({ id: open.id, title: heading ? heading[1].trim() : null, body, openLine: open.openLine, closeLine: i });
      open = null;
      buf = [];
      return;
    }
    if (open) buf.push(line);
    else preamble.push(line);
  });

  if (open) throw new GuideAnchorError(`section "${open.id}" is never closed`);
  return { preamble, sections, lines };
}

/** One section's body, or null when the guide does not carry it. */
export function readSection(markdown, id) {
  return parseGuide(markdown).sections.find((s) => s.id === id)?.body ?? null;
}

/**
 * Replace one section's body, leaving every byte outside its anchors alone.
 *
 * When the section is not in the file, it is inserted at the position
 * GUIDE_SECTIONS gives it — after the last earlier section that IS present, or
 * before the first later one. That is what lets an empty section be omitted
 * from the shipped guide without the updater losing the ability to create it.
 */
export function spliceSection(markdown, id, body, { requireExisting = false } = {}) {
  if (!sectionById(id)) throw new GuideAnchorError(`"${id}" is not one of the guide's sections`);
  const parsed = parseGuide(markdown);
  const lines = [...parsed.lines];
  const block = [OPEN(id), "", String(body).trim(), "", CLOSE(id)];

  const existing = parsed.sections.find((s) => s.id === id);
  if (existing) {
    lines.splice(existing.openLine, existing.closeLine - existing.openLine + 1, ...block);
    return lines.join("\n").replace(/\n{3,}/g, "\n\n");
  }

  if (requireExisting) {
    throw new GuideAnchorError(`section "${id}" is recorded as present but its anchor pair is missing`);
  }

  const order = SECTION_IDS.indexOf(id);
  const before = parsed.sections.filter((s) => SECTION_IDS.indexOf(s.id) < order).pop();
  const after = parsed.sections.find((s) => SECTION_IDS.indexOf(s.id) > order);
  const at = before ? before.closeLine + 1 : after ? after.openLine : lines.length;
  lines.splice(at, 0, "", ...block, "");
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

/**
 * Add a dated line to the "What changed" log, newest first.
 * Creates the section if a guide somehow lacks it.
 */
export function appendChangeLog(markdown, date, line) {
  const entry = `- **${date}** — ${String(line).trim()}`;
  const current = readSection(markdown, "what-changed");
  if (current == null) {
    return spliceSection(markdown, "what-changed", `## ${sectionById("what-changed").title}\n\n${entry}`);
  }
  const lines = current.split("\n");
  const firstBullet = lines.findIndex((l) => /^\s*-\s/.test(l));
  if (firstBullet === -1) lines.push("", entry);
  else lines.splice(firstBullet, 0, entry);
  return spliceSection(markdown, "what-changed", lines.join("\n"));
}

/**
 * Assemble a whole guide.
 *
 * @param {object} input
 * @param {string} input.title       "Claude Code — your working guide"
 * @param {string[]} input.intro     lines above the first anchor
 * @param {Array<{id:string, body:string}>} input.sections  in any order; rendered in GUIDE_SECTIONS order
 */
export function renderGuide({ title, intro = [], sections = [] }) {
  const byId = new Map(sections.filter((s) => String(s.body || "").trim()).map((s) => [s.id, s.body.trim()]));
  const out = [`# ${title}`, "", ...intro, ""];
  for (const spec of GUIDE_SECTIONS) {
    const body = byId.get(spec.id);
    if (!body) continue;
    out.push(OPEN(spec.id), "", body, "", CLOSE(spec.id), "");
  }
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

/**
 * The sidecar the weekly updater reads: which sections exist, what belongs in
 * each, and what the guide was built from. Keeping the "what belongs here"
 * sentence next to the guide rather than only in code means a human can read
 * why a weekly edit landed where it did.
 */
export function buildMap({ product, label, guidePath, markdown, sources = {}, builtAt = new Date().toISOString() }) {
  const present = new Set(parseGuide(markdown).sections.map((s) => s.id));
  return {
    product,
    label,
    guide: guidePath,
    builtAt,
    unfiled: "recently-noted",
    changeLog: "what-changed",
    sources,
    sections: GUIDE_SECTIONS.map((s, i) => ({
      id: s.id,
      title: s.title,
      order: i,
      belongs: s.belongs,
      present: present.has(s.id),
    })),
  };
}
