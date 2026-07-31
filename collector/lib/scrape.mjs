/**
 * Turning HTML into something a writer model can quote from.
 *
 * The goal is readable plain text with the structure that carries meaning —
 * headings, list items, paragraph breaks — and nothing that carries none.
 * Script and style bodies are removed first; leaving them in is how a "full
 * text" capture ends up being 40KB of minified JavaScript.
 */
import { decodeEntities, tagBlocks } from "./xml.mjs";

const BLOCK_TAGS = "p|div|section|article|header|footer|li|tr|blockquote|pre|figcaption|dd|dt";
const HEADING_TAGS = "h1|h2|h3|h4|h5|h6";

/** HTML → plain text, keeping paragraph and list structure. */
export function htmlToText(html) {
  let s = String(html ?? "");

  // Anything whose body is not prose.
  s = s.replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, " ");
  s = s.replace(/<!--[\s\S]*?-->/g, " ");

  // Structure worth keeping.
  s = s.replace(new RegExp(`</(${HEADING_TAGS})\\s*>`, "gi"), "\n\n");
  s = s.replace(new RegExp(`<(${HEADING_TAGS})\\b[^>]*>`, "gi"), "\n\n");
  s = s.replace(/<li\b[^>]*>/gi, "\n- ");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(new RegExp(`</(${BLOCK_TAGS})\\s*>`, "gi"), "\n");

  // Everything else goes.
  s = s.replace(/<[^>]+>/g, "");
  s = decodeEntities(s);

  // Tidy: trailing spaces, runs of blank lines, leading/trailing whitespace.
  s = s.replace(/[ \t ]+/g, " ");
  s = s.replace(/ *\n */g, "\n");
  s = s.replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

/**
 * The inner HTML of the first element of `tag` whose class attribute contains
 * `className`. Returns null when there is no such element — callers decide
 * whether that is a failure or just a fallback path.
 */
export function blockByClass(html, tag, className) {
  for (const block of tagBlocks(html, tag)) {
    const cls = block.attrs.class || "";
    if (cls.toLowerCase().includes(className.toLowerCase())) return block.inner;
  }
  return null;
}

/** The inner HTML of the first `<tag …>` element, or null. */
export function firstBlock(html, tag) {
  const blocks = tagBlocks(html, tag);
  return blocks.length ? blocks[0].inner : null;
}

/**
 * Best-effort readable text for a page: the first matching container if one of
 * the usual suspects is present, otherwise the whole body. Always returns text.
 */
export function readableText(html, { preferClass = "prose", preferTags = ["article", "main"] } = {}) {
  for (const tag of preferTags) {
    const scoped = blockByClass(html, tag, preferClass);
    if (scoped && htmlToText(scoped).length > 120) return htmlToText(scoped);
  }
  for (const tag of preferTags) {
    const block = firstBlock(html, tag);
    if (block && htmlToText(block).length > 120) return htmlToText(block);
  }
  return htmlToText(html);
}

/** Resolve a possibly-relative href against a page URL. Returns null if unusable. */
export function absoluteUrl(href, base) {
  if (!href) return null;
  try {
    return new URL(decodeEntities(href), base).toString();
  } catch {
    return null;
  }
}

/** Every `<a href>` in the html, as `{ href, text }`, hrefs absolutised. */
export function links(html, base) {
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let m;
  while ((m = re.exec(String(html ?? ""))) !== null) {
    const hrefMatch = m[1].match(/href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const href = hrefMatch ? hrefMatch[2] ?? hrefMatch[3] ?? hrefMatch[4] : null;
    const abs = absoluteUrl(href, base);
    if (abs) out.push({ href: abs, text: htmlToText(m[2]) });
  }
  return out;
}
