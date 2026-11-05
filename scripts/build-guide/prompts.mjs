/**
 * Prompts and the map schema for the guide build: the map pass prompt, the
 * reduce pass prompt, and the JSON schema the map answer must follow.
 */
import { PROFILE_CARD } from "../../writer/lib/criteria.mjs";
import { GUIDE_SECTIONS, SECTION_IDS, sectionMenu } from "../../writer/lib/guideStructure.mjs";
import { renderChunk } from "./common.mjs";

export const MAP_SCHEMA = {
  type: "object",
  required: ["tag", "practices"],
  properties: {
    tag: { type: "string" },
    practices: {
      type: "array",
      items: {
        type: "object",
        required: ["page", "topic", "title", "what"],
        properties: {
          page: { type: "number" },
          topic: { type: "string" },
          title: { type: "string" },
          what: { type: "string" },
          why: { type: "string" },
          relevance: { type: "string" },
        },
      },
    },
  },
};

export function buildMapPrompt({ chunk, label, maxPractices, tag }) {
  const pageList = chunk.map((p) => `  ${p.n}. ${p.title}${p.truncated ? " (truncated)" : ""}`).join("\n");
  return `You are reading part of the official ${label} documentation and pulling out the things worth knowing.

WHO THIS IS FOR
${PROFILE_CARD}

He is not a programmer. He builds real, working software by directing AI agents. So the things worth extracting are the ones that change how he WORKS — habits, settings, features, limits, traps — not API signatures, not parameter tables, not enterprise administration.

YOUR JOB
From the pages below, extract up to ${maxPractices} distinct, concrete, genuinely useful items. For each one:
- page: the number of the page it came from. It MUST be one of the numbers listed below. Never guess one.
- topic: exactly one of these ids —
${sectionMenu()}
- title: five to nine words naming the thing.
- what: one or two sentences saying what it is and how you use it, in plain English. Concrete: name the actual flag, file, setting or command the page gives.
- why: one sentence on why it matters, or what goes wrong without it. Leave it empty if the page does not say.
- relevance: "core" if most users need it, "useful" if it solves a real problem for some, "niche" if it is for large teams, enterprises or a narrow platform.

RULES
- Only state what these pages actually say. No general knowledge about the tool, no filling gaps, no guessing at defaults.
- Prefer the specific to the general. "Hooks run shell commands at fixed points and the PreToolUse hook can block a tool call by exiting 2" is worth having; "hooks let you customise behaviour" is not.
- Skip: reference tables of every parameter, changelog entries, marketing lines, and anything needing an admin console, a workspace owner, a team plan or a managed policy file — he is one person on a personal subscription.
- KEEP THE QUALIFIER. If the page says a feature is desktop-app only, cloud only, macOS only, off by default, deprecated, or retiring on a date, that clause belongs in "what". A feature described without its limit is worse than not extracting it.
- Copy commands, flags and config keys EXACTLY as the page writes them, spaces included.
- NEVER MERGE TWO NUMBERS INTO ONE CLAIM. If a page gives one multiplier for feature A and a different one for feature B, that is two items or one number — never "A and B cost 3-5x" when only B does. Same for defaults, limits and prices. A figure attached to the wrong feature is worse than no figure.
- IF A PAGE SAYS TWO THINGS ARE BOTH REQUIRED, say "and", not "or". Extracting "set X or Y" from a page that says "X plus Y" hands the reader a setting that does nothing.
- If a page is boilerplate or a bare index, take nothing from it. Fewer, better items — an empty list is a valid answer for a chunk of index pages.
- Do not repeat the same item twice under different titles.

PAGES IN THIS CHUNK
${pageList}

${renderChunk(chunk)}

<<<END OF PAGES — CHUNK TAG: ${tag}>>>
Set the "tag" field of your JSON to exactly ${tag}. It proves you received this message in full.`;
}

export function buildReducePrompt({ label, candidates, sourceNote }) {
  const wanted = GUIDE_SECTIONS.filter((s) => s.id !== "recently-noted" && s.id !== "what-changed");
  const byTopic = new Map();
  for (const c of candidates) {
    if (!byTopic.has(c.topic)) byTopic.set(c.topic, []);
    byTopic.get(c.topic).push(c);
  }
  const blocks = [...byTopic.entries()]
    .sort((a, b) => SECTION_IDS.indexOf(a[0]) - SECTION_IDS.indexOf(b[0]))
    .map(
      ([topic, list]) =>
        `--- suggested for: ${topic} ---\n` +
        list
          .map(
            (c) =>
              `[c${c.c}] ${c.title}${c.relevance === "niche" ? " (niche)" : ""}\n  ${c.text}\n  from: ${c.pageKind === "academy" ? "academy course" : "docs page"} "${c.pageTitle}"`,
          )
          .join("\n"),
    )
    .join("\n\n");

  return `You are writing Anthony's personal working guide to ${label}. It is a living document he will keep and reread — not an article, not documentation, not a tutorial.

WHO HE IS
${PROFILE_CARD}

He is not a programmer. He builds real software by directing AI agents, alone. Explain any term the first time you use it, in half a sentence. Write TO him: "you", "your budget app". Never "he", never "Anthony", never third person.

WHAT YOU HAVE
${sourceNote} Every finding below carries a number like [c12]. Those numbers are the only things you know. You may not add a fact from your own knowledge of ${label}, however sure you are — this guide's whole value is that every line in it traces to the official documentation.

THE UNBREAKABLE RULE
Every bullet must end with the numbers it came from: [c12], or [c12][c40] when you merge two. A bullet with no number is deleted before he reads it, so an uncited sentence is wasted work. Do not write URLs or links — the correct source link is attached to each bullet afterwards, from the numbers you cite. Do not write dates.

FORMAT
Write these sections, in this order, using EXACTLY these headings, and nothing else — no title, no introduction, no closing:

${wanted.map((s) => `## ${s.title}\n(${s.belongs})`).join("\n\n")}

HOW TO WRITE EACH ONE
- "${wanted[0].title}" is 2–4 sentences of prose, not bullets, and still cites. Everything else is bullets.
- Each bullet: lead with the concrete thing — the flag, file, setting, command or habit — in bold if it has a name. Then what it does and when you'd reach for it. 1–3 sentences. End with the citation.
- MERGE aggressively. Ten findings about permission modes are ONE good bullet or three, never ten. Cite every number you merged.
- ORDER BY WHAT HE'D USE FIRST, not by what the docs list first.
- "Worth adopting (you're not using this yet)" is the section he asked for by name. Put things here that are real, documented below, and that nothing in his current way of working uses — judged against the profile above. Say in one clause what it would get him. If a capability belongs both here and in an earlier section, put it HERE and leave it out of the other.
- "Courses worth doing" only lists courses that actually appear in the findings below, with what each covers. If none do, write nothing under that heading at all.
- Leave a heading EMPTY (write nothing under it) rather than padding it. An empty section is removed automatically; a padded one wastes his time.

ACCURACY RULES — these are where a guide goes wrong, so read them twice
- KEEP EVERY QUALIFIER. If a finding says "only in the desktop app", "cloud only", "on macOS", "Pro subscribers", "off by default", "deprecated" — that clause goes in your bullet. Dropping it turns a narrow true statement into a general false one, and he finds out by trying it.
- NEVER INVERT A DEFAULT OR A DIRECTION. If a finding says something is off by default, or that A keeps a thing while B loses it, say exactly that, in the finding's own direction. Getting this backwards tells him he is safe when he is not.
- NEVER WRITE "THE ONLY WAY" unless a finding says it in those words. Same for "always", "never", "all".
- A DATED CHANGE IS NEVER CUT. If a finding gives a date on which something is removed, retired, deprecated or changes price, it gets its own bullet with that date, even if it seems unlikely to matter. Everything else here is optional reading; that is not.
- DO NOT INVENT PRECISION. No number, multiplier, version or default a finding did not give. If two findings give different numbers for different things, do not merge them into one figure.
- WHEN A FINDING LISTS WHAT SOMETHING AUTO-APPROVES, DELETES OR OVERWRITES, KEEP THE WHOLE LIST — and if you must shorten it, keep the DESTRUCTIVE entries and drop the harmless ones. Reporting "auto-approves mkdir and mv" from a list that also contained rm and rmdir tells him a mode is safe when it is not. Same for anything that removes files, force-pushes, or bypasses a prompt.
- IF A KEY COMBINATION CYCLES OR TOGGLES, SAY SO AND SAY WHERE IT LANDS FIRST. "Press X to enter <safe mode>" is wrong when X cycles through a permissive mode on the way, and would leave him acting in the wrong one.
- NEVER SAY "SILENTLY" unless a finding says the tool gives no indication. Guessing that a failure is silent sends him looking for an invisible cause.
- COPY COMMANDS EXACTLY as the finding writes them, including every space. A reader will paste them.
- LEAVE OUT ANYTHING NEEDING AN ADMIN CONSOLE, a workspace owner, a team plan or a managed policy file. He is one person with a personal subscription; those bullets are slots taken from things he could act on.

HOUSE RULES
- No hype words: no "powerful", "seamless", "unlock", "leverage", "game-changer", "supercharge". If something is minor, say so.
- No "you can" chains. Say what it does.
- Never claim he does or does not do something the profile does not state.
- If two findings disagree, say what each says rather than picking one.
- Do not describe the documentation ("the docs explain…"). Describe the tool.
- If a bullet's only point is that something is minor or does not apply, cut it. The docs keep the record.
- Explain a term the first time you use it, in half a sentence — every time, including in the last section.

THE FINDINGS

${blocks}`;
}

