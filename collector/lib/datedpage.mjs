/**
 * Release-note pages, where the headings are dates.
 *
 * Three of Brief C's sources are one long page that grows a new dated section
 * every few days — the Claude Platform release notes (markdown), the Claude Apps
 * release notes (HTML), and the Firebase release notes (HTML). None has a feed.
 * Watching them with a whole-page hash would say "the release notes changed",
 * which is not a fact anybody can act on.
 *
 * So the page is split at its headings, the headings that parse as a date become
 * entries, and each entry is its own item. "Anthropic published release notes for
 * July 24 saying Opus 5 is out and disabling thinking above effort high is now a
 * 400" is a fact. "The page changed" is not.
 *
 * WHAT IS STORED: one 8-character hash per date, never any content. An entry
 * whose hash later changes is reported again, marked as revised — publishers do
 * edit yesterday's notes, and that edit is usually the correction that matters.
 */
import { htmlToText } from "./scrape.mjs";
import { decodeEntities } from "./xml.mjs";
import { sections, shortHash, normalise } from "./mdpage.mjs";

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

/**
 * Is this heading a date, and if so which one? Returns `YYYY-MM-DD` or null.
 *
 * Deliberately strict. "July 2026" is a month heading, not an entry, and
 * treating it as one would swallow every entry underneath it. Only a heading
 * naming a specific day counts.
 */
export function parseHeadingDate(heading) {
  const s = String(heading ?? "").replace(/\s+/g, " ").trim();

  // 2026-07-24
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  // July 24, 2026 · Jul 24 2026 · 24 July 2026
  const mdy = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  const dmy = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/);
  const m = mdy ? { mon: mdy[1], day: mdy[2], year: mdy[3] } : dmy ? { mon: dmy[2], day: dmy[1], year: dmy[3] } : null;
  if (!m) return null;

  const month = MONTHS[m.mon.toLowerCase()];
  if (!month) return null;
  const day = Number(m.day);
  if (!(day >= 1 && day <= 31)) return null;
  return `${m.year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** `july|jul|june|jun|…`, longest first so "july" cannot be eaten by "jul". */
const MONTH_ALTERNATION = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join("|");

/**
 * A date found ANYWHERE inside a string, as `YYYY-MM-DD`, or null.
 *
 * Unlike parseHeadingDate — which is anchored, because a heading that is only
 * partly a date is not a release entry — this one goes looking. It has to: a
 * news card renders as "AnnouncementsJul 9, 2026 Inviting hard questions", with
 * no whitespace between the category and the month, so the month name must be
 * matched by name rather than as "some letters followed by a space".
 */
export function findDate(text) {
  const re = new RegExp(`(${MONTH_ALTERNATION})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})`, "i");
  const m = String(text ?? "").match(re);
  if (!m) return null;
  return parseHeadingDate(`${m[1]} ${m[2]}, ${m[3]}`);
}

/** The same match, for callers that want to cut the date back out of a label. */
export function dateRegex() {
  return new RegExp(`(${MONTH_ALTERNATION})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}`, "i");
}

/**
 * Split an HTML page at its heading tags, in document order.
 *
 * A section runs until the next heading at the same level or higher, so an
 * `<h3>` sub-heading stays inside its `<h2>` entry — which is exactly how the
 * Firebase page nests "SDK Releases" under "July 30, 2026".
 *
 * @returns {Array<{level:number, heading:string, html:string}>}
 */
export function htmlSections(html) {
  const s = String(html ?? "");
  const re = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi;
  const marks = [];
  let m;
  while ((m = re.exec(s)) !== null) {
    marks.push({
      level: Number(m[1]),
      heading: decodeEntities(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim(),
      start: m.index,
      bodyStart: m.index + m[0].length,
    });
  }

  return marks.map((mark, i) => {
    let end = s.length;
    for (let j = i + 1; j < marks.length; j += 1) {
      if (marks[j].level <= mark.level) {
        end = marks[j].start;
        break;
      }
    }
    return { level: mark.level, heading: mark.heading, html: s.slice(mark.bodyStart, end) };
  });
}

/**
 * The dated entries on a page.
 *
 * @param {string} body        the page, as fetched
 * @param {"markdown"|"html"} format
 * @param {object} opts
 * @param {number} [opts.maxChars]  per-entry text budget
 * @returns {Array<{date:string, heading:string, text:string, hash:string}>} newest first
 */
export function datedEntries(body, format, { maxChars = 3000 } = {}) {
  const raw =
    format === "markdown"
      ? sections(normalise(body)).map((s) => ({ heading: s.heading, text: s.text }))
      : htmlSections(body).map((s) => ({ heading: s.heading, text: htmlToText(s.html) }));

  const out = [];
  for (const s of raw) {
    const date = parseHeadingDate(s.heading);
    if (!date) continue;
    const text = s.text.trim();
    // A dated heading with nothing under it is a table-of-contents link, not an
    // entry. Firebase's page carries several of those.
    if (text.length < 20) continue;
    out.push({
      date,
      heading: s.heading,
      text: text.length > maxChars ? `${text.slice(0, maxChars)}…` : text,
      hash: shortHash(text),
    });
  }

  // Newest first, and one entry per date — a page that repeats a date (Firebase
  // lists the same day twice when two products ship) gets its parts joined.
  const byDate = new Map();
  for (const e of out) {
    const prev = byDate.get(e.date);
    if (!prev) byDate.set(e.date, e);
    else {
      const text = `${prev.text}\n\n${e.text}`.slice(0, maxChars);
      byDate.set(e.date, { ...prev, text, hash: shortHash(text) });
    }
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}
