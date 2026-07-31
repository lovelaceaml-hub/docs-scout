/**
 * Reading a course catalogue out of an HTML listing page.
 *
 * The four academies have no feed, no llms.txt and no API between them. What
 * they do all have is a page listing their courses as ordinary links, which is
 * enough to answer the only question worth asking weekly: is there a course
 * here that was not here before?
 *
 * THE `<title>` TRAP. Every one of these pages contains several `<title>`
 * elements — the real one in `<head>`, and one inside each inline `<svg>` icon.
 * academy.openai.com's first `<title>` in document order reads "Arrow Nav Down".
 * So `headTitle()` looks in `<head>` and nowhere else.
 */
import { decodeEntities } from "./xml.mjs";
import { links as allLinks, htmlToText } from "./scrape.mjs";

/** The document title, taken from `<head>` only. Null when there isn't one. */
export function headTitle(html) {
  const s = String(html ?? "");
  const end = s.search(/<\/head\s*>/i);
  const head = end === -1 ? s.slice(0, 40000) : s.slice(0, end);
  const m = head.match(/<title[^>]*>([\s\S]*?)<\/title\s*>/i);
  return m ? decodeEntities(m[1]).replace(/\s+/g, " ").trim() : null;
}

/** The content of a `<meta property="og:x">` or `<meta name="x">`, or null. */
export function metaContent(html, key) {
  const s = String(html ?? "");
  const re = new RegExp(
    `<meta[^>]+(?:property|name)\\s*=\\s*["']${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>`,
    "i",
  );
  const tag = s.match(re);
  if (!tag) return null;
  const content = tag[0].match(/content\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
  if (!content) return null;
  return decodeEntities(content[2] ?? content[3] ?? content[4] ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Every link on the page that matches, as `{ url, text }`, de-duplicated by URL
 * and with the query string and fragment dropped — the same course is linked
 * three times on these pages, once with `?autoRsvp=true`.
 *
 * @param {string} html
 * @param {object} opts
 * @param {string} opts.base      the page URL, for resolving relative hrefs
 * @param {RegExp} opts.include   a URL must match this
 * @param {RegExp} [opts.exclude] …and must not match this
 * @param {boolean} [opts.keepQuery]
 */
export function catalogLinks(html, { base, include, exclude, keepQuery = false } = {}) {
  const byUrl = new Map();

  for (const link of allLinks(html, base)) {
    let url = link.href;
    if (!keepQuery) {
      try {
        const u = new URL(url);
        u.hash = "";
        u.search = "";
        url = u.toString().replace(/\/$/, "") || u.toString();
      } catch {
        continue;
      }
    }
    if (include && !include.test(url)) continue;
    if (exclude && exclude.test(url)) continue;

    const text = (link.text || "").replace(/\s+/g, " ").trim();
    const existing = byUrl.get(url);
    // Keep the most descriptive anchor text we saw for this URL.
    if (!existing || (text.length > existing.text.length && text.length < 200)) {
      byUrl.set(url, { url, text: text.length < 200 ? text : "" });
    }
  }

  return [...byUrl.values()];
}

/**
 * The diff every catalogue-watching source needs: what is new, what was
 * renamed, what is gone.
 *
 * The store lives in the source's own state as `{ url: label }` — a label, not
 * a page, so state stays small. The first run seeds silently: a listing page
 * with 22 courses on it would otherwise announce 22 "new" courses on the day
 * the adapter was written, which is a lie of omission.
 *
 * @param {object} state    the source's state object; MUTATED
 * @param {Array<{url,text}>} entries
 * @returns {{seeding: boolean, appeared: Array, renamed: Array, vanished: string[]}}
 */
export function diffCatalog(state, entries, { key = "entries" } = {}) {
  const known = (state[key] = state[key] || {});
  const seeding = !state.seeded;

  const appeared = [];
  const renamed = [];
  const present = new Set();

  for (const entry of entries) {
    present.add(entry.url);
    const label = entry.text || "";
    if (!(entry.url in known)) {
      if (!seeding) appeared.push(entry);
      known[entry.url] = label;
    } else if (label && known[entry.url] && label !== known[entry.url]) {
      if (!seeding) renamed.push({ ...entry, was: known[entry.url] });
      known[entry.url] = label;
    } else if (label && !known[entry.url]) {
      known[entry.url] = label;
    }
  }

  const vanished = [];
  for (const url of Object.keys(known)) {
    if (present.has(url)) continue;
    if (!seeding) vanished.push(url);
    delete known[url];
  }

  if (seeding) state.seeded = true;
  return { seeding, appeared, renamed, vanished };
}

/**
 * A readable name and blurb for one course page. Falls back through the places
 * these sites actually put it.
 */
export function pageSummary(html, { maxChars = 600 } = {}) {
  const title = metaContent(html, "og:title") || headTitle(html) || null;
  const description =
    metaContent(html, "og:description") || metaContent(html, "description") || "";
  const heading = (() => {
    const m = String(html ?? "").match(/<h1[^>]*>([\s\S]*?)<\/h1\s*>/i);
    return m ? htmlToText(m[1]).trim() : "";
  })();
  return {
    title: title || heading || null,
    description: description.slice(0, maxChars),
    heading,
  };
}
