/**
 * Normalising a documentation page served as markdown, and working out what
 * actually changed in it.
 *
 * Two problems this solves.
 *
 * THE SOFT-404. `https://vercel.com/docs/anything-at-all.md` answers HTTP 200
 * with content-type text/markdown and a body reading "# Page Not Found".
 * Content-type assertion cannot catch that one — only the body can. Verified
 * live 2026-07-31.
 *
 * THE NOISE. "The hooks page changed" is a useless thing to tell Anthony. The
 * page is 240KB; he needs to know WHICH PART changed. So instead of one hash
 * per page, this keeps one short hash per `##` section. The state stays small
 * (a heading and eight hex characters), no page content is ever stored, and a
 * change can be reported as "the 'PreToolUse' section changed" with the new
 * text of just that section attached.
 */

/** Drop a leading YAML frontmatter block. */
export function stripFrontmatter(md) {
  const s = String(md ?? "");
  const m = s.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return (m ? s.slice(m[0].length) : s).trim();
}

/**
 * Drop the "> Fetch the complete documentation index at …" blockquote that
 * code.claude.com and developers.openai.com prepend to every markdown page.
 * It is identical on every page and changes when they reword their boilerplate,
 * which would otherwise look like every page in the docs changing at once.
 */
export function stripPrelude(md) {
  const lines = String(md ?? "").split(/\r?\n/);
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") i += 1;

  const start = i;
  const quoted = [];
  while (i < lines.length && lines[i].startsWith(">")) {
    quoted.push(lines[i]);
    i += 1;
  }
  if (quoted.length === 0) return String(md ?? "").trim();

  const blob = quoted.join(" ").toLowerCase();
  const boilerplate = /llms\.txt|documentation index|markdown versions of documentation/.test(blob);
  if (!boilerplate) return String(md ?? "").trim();

  return lines
    .slice(0, start)
    .concat(lines.slice(i))
    .join("\n")
    .trim();
}

/** Frontmatter and boilerplate removed — what the rest of this module works on. */
export function normalise(md) {
  return stripPrelude(stripFrontmatter(md));
}

/**
 * A 200 that is really a 404. Checked on the NORMALISED body, so the
 * boilerplate prelude cannot mask a short error page.
 */
export function looksMissing(md) {
  const body = normalise(md);
  if (body.length < 40) return true;
  const firstHeading = body.match(/^#{1,3}\s+(.*)$/m);
  if (firstHeading && /^(page )?not found$|^404\b/i.test(firstHeading[1].trim())) return true;
  return false;
}

/**
 * FNV-1a, 32 bits, as eight hex characters.
 *
 * Deliberately not SHA-256: this runs once per section per page, thousands of
 * times a run, and the whole-page SHA-256 is still the primary "did anything
 * change" test. A section collision would cost one missed sub-heading in one
 * brief, not a wrong fact.
 */
export function shortHash(text) {
  let h = 0x811c9dc5;
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Split a markdown page into `##`-level sections. Text before the first one is "(top)". */
export function sections(md) {
  const body = normalise(md);
  const lines = body.split(/\r?\n/);
  const out = [];
  let heading = "(top)";
  let buf = [];
  let inFence = false;

  const flush = () => {
    const text = buf.join("\n").trim();
    if (text || out.length === 0) out.push({ heading, text });
    buf = [];
  };

  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const m = !inFence && line.match(/^(#{1,3})\s+(.+?)\s*#*\s*$/);
    if (m) {
      flush();
      heading = m[2].trim();
      continue;
    }
    buf.push(line);
  }
  flush();

  // Two sections can share a heading ("Parameters" twice). Make the map key unique.
  const counts = new Map();
  return out.map((s) => {
    const n = (counts.get(s.heading) || 0) + 1;
    counts.set(s.heading, n);
    return { ...s, heading: n === 1 ? s.heading : `${s.heading} (${n})` };
  });
}

/** `{ heading: shortHash }` for a page. This is what gets stored. */
export function sectionHashes(md) {
  const map = {};
  for (const s of sections(md)) map[s.heading] = shortHash(s.text);
  return map;
}

/**
 * Compare stored section hashes against a freshly fetched page.
 *
 * @returns {{added: string[], changed: string[], removed: string[], hashes: object,
 *            text: string}}  `text` is the new prose of the added and changed
 *            sections only, capped, ready to go straight into a fact.
 */
export function diffSections(previousHashes, md, { maxChars = 2400 } = {}) {
  const now = sections(md);
  const nowHashes = {};
  for (const s of now) nowHashes[s.heading] = shortHash(s.text);

  const before = previousHashes && typeof previousHashes === "object" ? previousHashes : {};
  const added = [];
  const changed = [];
  for (const [heading, hash] of Object.entries(nowHashes)) {
    if (!(heading in before)) added.push(heading);
    else if (before[heading] !== hash) changed.push(heading);
  }
  const removed = Object.keys(before).filter((h) => !(h in nowHashes));

  const interesting = new Set([...added, ...changed]);
  const parts = [];
  let budget = maxChars;
  for (const s of now) {
    if (!interesting.has(s.heading) || !s.text) continue;
    if (budget <= 0) break;
    const slice = s.text.length > budget ? `${s.text.slice(0, budget)}…` : s.text;
    parts.push(`## ${s.heading}\n${slice}`);
    budget -= slice.length;
  }

  return { added, changed, removed, hashes: nowHashes, text: parts.join("\n\n") };
}
