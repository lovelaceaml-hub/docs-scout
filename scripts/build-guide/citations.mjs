/**
 * Citation handling for the reduce pass: checking which candidates a bullet
 * cites, attaching surface badges and source links from those citations,
 * repairing mangled commands against the corpus, and the offline fallback.
 */
import { GUIDE_SECTIONS } from "../../writer/lib/guideStructure.mjs";
import { linkLabel, normTitle } from "./common.mjs";

// ------------------------------------------------- checking what came back

const isBullet = (line) => /^\s*([-*+]|\d+\.)\s+/.test(line);

export function citedCandidates(text) {
  const out = new Set();
  for (const m of String(text || "").matchAll(/\[c\s*(\d+)\s*\]/gi)) out.add(Number(m[1]));
  return out;
}

export function stripCitations(text) {
  return String(text || "")
    .replace(/\[c\s*\d+\s*\]/gi, "")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+$/gm, "");
}

/**
 * Split the reduce pass's answer at its `##` headings and match each to a
 * skeleton section by title. A heading we did not ask for is dropped and
 * reported — better a missing section than text filed under an invented one.
 */
export function splitByHeading(markdown) {
  const wanted = new Map(GUIDE_SECTIONS.map((s) => [normTitle(s.title), s.id]));
  const found = new Map();
  const unknown = [];
  let current = null;
  let buf = [];

  const flush = () => {
    if (!current) return;
    const body = buf.join("\n").trim();
    if (body) found.set(current, body);
    buf = [];
  };

  for (const line of String(markdown || "").split("\n")) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) {
      flush();
      const id = wanted.get(normTitle(h[1]));
      if (!id) {
        unknown.push(h[1].trim());
        current = null;
        continue;
      }
      current = id;
      continue;
    }
    if (current) buf.push(line);
  }
  flush();
  return { found, unknown };
}

/** Drop every bullet that cites nothing real. Prose paragraphs are checked as a block. */
export function enforceCitations(body, allowed) {
  const kept = [];
  let dropped = 0;
  let bullets = 0;
  for (const line of String(body || "").split("\n")) {
    if (!isBullet(line)) {
      kept.push(line);
      continue;
    }
    bullets += 1;
    const cited = [...citedCandidates(line)].filter((n) => allowed.has(n));
    if (cited.length === 0) {
      dropped += 1;
      continue;
    }
    kept.push(line);
  }
  return { body: kept.join("\n").trim(), dropped, bullets };
}

/**
 * Put "(desktop app)" or "(cloud)" in front of a bullet whose every source says
 * so. Attached from the citations in code, for the same reason the links are: a
 * model asked to remember which surface a feature belongs to forgets on exactly
 * the pages where forgetting costs the most.
 *
 * Only when EVERY cited source agrees, and never when one of them says CLI —
 * a bullet merging a CLI flag with a desktop shortcut is about both, and a badge
 * claiming otherwise would be worse than no badge.
 */
export function prefixSurface(body, byNumber, { cliSurface = "CLI" } = {}) {
  return String(body || "")
    .split("\n")
    .map((line) => {
      if (!isBullet(line) || /^\s*[-*+]\s+\*\(/.test(line)) return line;
      const surfaces = [...citedCandidates(line)]
        .map((n) => byNumber.get(n)?.surface)
        .filter(Boolean);
      const cited = [...citedCandidates(line)].filter((n) => byNumber.has(n)).length;
      if (surfaces.length === 0 || surfaces.length !== cited) return line;
      const unique = [...new Set(surfaces)];
      if (unique.length !== 1 || unique[0] === cliSurface) return line;
      return line.replace(/^(\s*[-*+]\s+)/, `$1*(${unique[0]})* `);
    })
    .join("\n");
}

/**
 * Attach the source link for each bullet, looked up from the numbers the bullet
 * itself cites. Never asked of the model — see the header.
 */
export function appendSourceLinks(body, byNumber, { max = 2 } = {}) {
  return String(body || "")
    .split("\n")
    .map((line) => {
      if (!isBullet(line) || /\]\(https?:\/\//.test(line)) return line;
      const seen = new Set();
      const bits = [];
      for (const n of citedCandidates(line)) {
        const c = byNumber.get(n);
        if (!c?.url || seen.has(c.url)) continue;
        seen.add(c.url);
        bits.push(`[${linkLabel(c)}](${c.url})`);
        if (bits.length >= max) break;
      }
      if (!bits.length) return line;
      return `${line.replace(/\s+$/, "")} — ${bits.join(" · ")}`;
    })
    .join("\n");
}



/**
 * Every backticked command, flag or config key in the guide, checked against
 * the corpus it was written from.
 *
 * The first real build shipped `--output-schema./schema.json` — the docs say
 * `--output-schema ./schema.json` and a space went missing somewhere between
 * the page and the sentence. A reader copies that and it does not run. No
 * amount of "be careful with commands" in a prompt catches a dropped space;
 * comparing against the source text does.
 *
 * Reported, not deleted: a guide is allowed to write `~/.codex/config.toml`
 * when the docs only ever show `config.toml`, and cutting a whole bullet over a
 * path prefix would be worse than the problem. The list lands next to the build
 * so it can be read.
 */
const SNIPPET = /`([^`\n]{4,120})`/g;
// `!=` and `==` earn their place here: a guide shipped
// `[ "$CLAUDE_CODE_REMOTE"!= "true" ]`, where the missing space makes the test
// fail with "unary operator expected" and the guard never fires — so the very
// command it was written to fence off runs anyway.
const LOOKS_LIKE_CODE = /^[-$]|--|\s=\s|[!=]=|\/|\.(toml|json|md|mjs|sh)\b|^\w+\.\w+/;

export function unverifiedSnippets(markdown, corpusText) {
  const out = [];
  const seen = new Set();
  for (const m of String(markdown || "").matchAll(SNIPPET)) {
    const snippet = m[1].trim();
    if (seen.has(snippet) || !LOOKS_LIKE_CODE.test(snippet)) continue;
    seen.add(snippet);
    // Whitespace-insensitive: the docs may wrap a long command across lines.
    const needle = snippet.replace(/\s+/g, " ");
    if (corpusText.includes(needle)) continue;
    out.push(snippet);
  }
  return out;
}

/**
 * Repair a command whose spacing got mangled, but ONLY when the repair makes it
 * match the documentation exactly.
 *
 * `--output-schema./schema.json` came back a second time after the prompt was
 * told to copy commands exactly, which is the signal that it belongs in code.
 * The rule is narrow and self-checking: try a small set of spacing repairs, and
 * accept one only if the result appears verbatim in the corpus. A repair that
 * cannot be verified is not applied, so this can never invent a command — the
 * worst case is that the snippet stays as written and stays on the report.
 */
const REPAIRS = [
  [/(--[a-z][\w-]*)(?=[./~"'])/g, "$1 "],
  [/(--[a-z][\w-]*)(?=[A-Za-z]+\/)/g, "$1 "],
  [/([\w.\]]+)=(["'\w[])/g, "$1 = $2"],
  // A comparison glued to either side. In shell this is not a style problem:
  // `[ "$X"!= "y" ]` passes `test` two arguments where it expects an operator,
  // so it reports an error, returns false, and the guarded branch runs anyway.
  [/(["'\w\])])\s*(!=|==)\s*(["'\w])/g, "$1 $2 $3"],
];

/**
 * A flag glued to a value the docs never spell out.
 *
 * `claude --plugin-dir./path/to/plugin` survived the whole-snippet check
 * because the docs mention `--plugin-dir` but never with an example path, so
 * there was no verbatim string to match against. The flag is still real and a
 * flag is still always separated from its value — that is CLI syntax, not a
 * guess — so the check moves down a level: verify the FLAG exists in the docs
 * as its own token, then put the space back.
 */
const GLUED_FLAG = /(--[a-z][\w-]*)(?=[./~])/;

function flagIsReal(flag, corpusText) {
  return new RegExp(`${flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\`,.)=]`).test(corpusText);
}

export function repairSnippets(markdown, corpusText) {
  const fixes = [];
  let out = String(markdown || "");
  for (const snippet of unverifiedSnippets(out, corpusText)) {
    let candidate = null;
    for (const [re, to] of REPAIRS) {
      const tried = snippet.replace(re, to).replace(/\s{2,}/g, " ").trim();
      if (tried !== snippet && corpusText.includes(tried)) {
        candidate = tried;
        break;
      }
    }
    // Second chance: the whole command is not in the docs, but the flag is.
    if (!candidate) {
      const glued = GLUED_FLAG.exec(snippet);
      if (glued && flagIsReal(glued[1], corpusText)) {
        candidate = snippet.replace(GLUED_FLAG, "$1 ").replace(/\s{2,}/g, " ").trim();
      }
    }
    if (!candidate || candidate === snippet) continue;
    out = out.split(`\`${snippet}\``).join(`\`${candidate}\``);
    fixes.push({ from: snippet, to: candidate });
  }
  return { markdown: out, fixes };
}

/** A paragraph section (the opener) that cites nothing is replaced, not deleted. */
export function checkProse(body, allowed, replacement) {
  const cited = [...citedCandidates(body)].filter((n) => allowed.has(n));
  return cited.length ? { body, replaced: false } : { body: replacement, replaced: true };
}

// ------------------------------------------------------------ the offline copy

export function offlineSections(candidates) {
  const byTopic = new Map();
  for (const c of candidates) {
    if (!byTopic.has(c.topic)) byTopic.set(c.topic, []);
    byTopic.get(c.topic).push(c);
  }
  const out = [];
  for (const spec of GUIDE_SECTIONS) {
    const list = byTopic.get(spec.id);
    if (!list?.length) continue;
    const lines = [`## ${spec.title}`, ""];
    for (const c of list) {
      lines.push(`- **${c.title}** — ${c.text}${c.url ? ` — [${linkLabel(c)}](${c.url})` : ""}`);
    }
    out.push({ id: spec.id, body: lines.join("\n") });
  }
  return out;
}

