/**
 * A minimal Atom + RSS reader.
 *
 * Both formats collapse to the same shape because the rest of the collector
 * should never care which one a source happens to publish:
 *
 *   { key, title, url, published, summary, body, bodyFormat }
 *
 * `body` is the full text when the feed carries one — Vercel ships xhtml
 * <content>, GitHub ships escaped html <content>, the Codex changelog ships raw
 * markdown in <content:encoded>. Supabase ships nothing at all, which is why
 * adapters can follow the link. `bodyFormat` says which, so the caller knows
 * whether to run it through htmlToText.
 */
import { tagBlocks, textOf, firstText, decodeEntities } from "./xml.mjs";
import { htmlToText } from "./scrape.mjs";

/** Feed dates arrive as RFC-822 (RSS) or ISO-8601 (Atom). Normalise to ISO, or null. */
export function toIso(value) {
  if (!value) return null;
  const t = Date.parse(String(value).trim());
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

function pickLink(entryXml) {
  // Atom: <link href="…" rel="alternate"/>. Prefer alternate, then any href.
  const links = tagBlocks(entryXml, "link");
  let fallback = null;
  for (const l of links) {
    const href = l.attrs.href;
    if (!href) continue;
    const rel = (l.attrs.rel || "alternate").toLowerCase();
    if (rel === "alternate") return href;
    if (!fallback) fallback = href;
  }
  if (fallback) return fallback;

  // RSS: <link>https://…</link>
  const plain = firstText(entryXml, "link");
  return plain ? plain.trim() : null;
}

function pickBody(entryXml) {
  const encoded = tagBlocks(entryXml, "content:encoded");
  if (encoded.length > 0) {
    const raw = textOf(encoded[0].inner);
    if (raw.trim()) return { body: raw, bodyFormat: /<\w+[\s>]/.test(raw) ? "html" : "markdown" };
  }

  const content = tagBlocks(entryXml, "content");
  if (content.length > 0) {
    const type = (content[0].attrs.type || "").toLowerCase();
    const raw = type === "xhtml" ? content[0].inner : textOf(content[0].inner);
    if (raw.trim()) return { body: raw, bodyFormat: type === "text" ? "text" : "html" };
  }

  const desc = tagBlocks(entryXml, "description");
  if (desc.length > 0) {
    const raw = textOf(desc[0].inner);
    if (raw.trim()) return { body: raw, bodyFormat: /<\w+[\s>]/.test(raw) ? "html" : "text" };
  }

  return { body: "", bodyFormat: "text" };
}

function pickSummary(entryXml) {
  const summary = firstText(entryXml, "summary");
  if (summary) return summary;
  const desc = firstText(entryXml, "description");
  return desc || "";
}

/**
 * Parse an Atom or RSS document.
 *
 * @param {string} xml
 * @returns {{feedTitle: string|null, items: object[]}}
 */
export function parseFeed(xml) {
  const src = String(xml ?? "");
  const isAtom = /<entry[\s>]/i.test(src);
  const entries = isAtom ? tagBlocks(src, "entry") : tagBlocks(src, "item");

  // The channel/feed title, not an item's — read it before entries are considered.
  const head = src.slice(0, entries.length ? src.indexOf(isAtom ? "<entry" : "<item") : src.length);
  const feedTitle = firstText(head, "title");

  const items = entries.map(({ inner }) => {
    const title = (firstText(inner, "title") || "").trim();
    const url = pickLink(inner);
    const id = firstText(inner, "id") || firstText(inner, "guid") || url || title;
    const published =
      toIso(firstText(inner, "published")) ||
      toIso(firstText(inner, "updated")) ||
      toIso(firstText(inner, "pubDate")) ||
      toIso(firstText(inner, "dc:date"));
    const { body, bodyFormat } = pickBody(inner);

    return {
      key: (id || "").trim(),
      title,
      url: url ? decodeEntities(url).trim() : null,
      published,
      summary: pickSummary(inner).trim(),
      body,
      bodyFormat,
      /** Plain readable text regardless of how the feed encoded the body. */
      get text() {
        return bodyFormat === "html" ? htmlToText(body) : body.trim();
      },
    };
  });

  return { feedTitle, items };
}
