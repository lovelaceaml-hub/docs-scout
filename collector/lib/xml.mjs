/**
 * Just enough XML/HTML tag walking for feeds and scraping, with no dependencies.
 *
 * This is deliberately not a parser. It finds a named tag, respects nesting of
 * that same tag name, and hands back the raw inner text. That is all the feeds
 * we read require, and it does not fall over on the malformed HTML that a real
 * parser would either choke on or silently "correct".
 */

const NAMED = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
  copy: "©",
  reg: "®",
  trade: "™",
  middot: "·",
  bull: "•",
  deg: "°",
};

/** Decode XML/HTML entities, including numeric and hex forms. Repeats once for double-encoded feeds. */
export function decodeEntities(text, passes = 2) {
  let out = String(text ?? "");
  for (let i = 0; i < passes; i += 1) {
    const before = out;
    out = out.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body) => {
      if (body[0] === "#") {
        const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return whole;
        try {
          return String.fromCodePoint(code);
        } catch {
          return whole;
        }
      }
      const named = NAMED[body.toLowerCase()];
      return named === undefined ? whole : named;
    });
    if (out === before) break;
  }
  return out;
}

/** Strip a `<![CDATA[ … ]]>` wrapper if there is one. */
export function stripCdata(text) {
  const t = String(text ?? "").trim();
  const m = t.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return m ? m[1] : t;
}

/** CDATA passes through untouched; everything else gets entity-decoded. */
export function textOf(raw) {
  const t = String(raw ?? "").trim();
  if (/^<!\[CDATA\[[\s\S]*\]\]>$/.test(t)) return stripCdata(t);
  return decodeEntities(t);
}

function parseAttrs(attrString) {
  const attrs = {};
  const re = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m;
  while ((m = re.exec(attrString || "")) !== null) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? "");
  }
  return attrs;
}

/**
 * Every `<name …>…</name>` block in `xml`, nesting-aware for that tag name.
 * Self-closing tags come back with `inner: ""`.
 *
 * @returns {{attrs: object, inner: string, selfClosing: boolean}[]}
 */
export function tagBlocks(xml, name) {
  const src = String(xml ?? "");
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const open = new RegExp(`<${escaped}(\\s[^>]*?)?(/?)>`, "gi");
  const out = [];
  let m;

  while ((m = open.exec(src)) !== null) {
    const attrs = parseAttrs(m[1] || "");
    if (m[2] === "/") {
      out.push({ attrs, inner: "", selfClosing: true });
      continue;
    }

    const innerStart = open.lastIndex;

    // Walk forward for the matching close, counting same-name opens.
    const scan = new RegExp(`<(/?)${escaped}(\\s[^>]*?)?(/?)>`, "gi");
    scan.lastIndex = innerStart;
    let depth = 1;
    let end = -1;
    let s;
    while ((s = scan.exec(src)) !== null) {
      if (s[1] === "/") {
        depth -= 1;
        if (depth === 0) {
          end = s.index;
          open.lastIndex = scan.lastIndex;
          break;
        }
      } else if (s[3] !== "/") {
        depth += 1;
      }
    }

    if (end === -1) {
      // Unclosed tag: take the rest of the document rather than dropping the item.
      out.push({ attrs, inner: src.slice(innerStart), selfClosing: false });
      break;
    }
    out.push({ attrs, inner: src.slice(innerStart, end), selfClosing: false });
  }

  return out;
}

/** The first `<name>` block's inner text, decoded. `null` when absent. */
export function firstText(xml, name) {
  const blocks = tagBlocks(xml, name);
  if (blocks.length === 0) return null;
  return textOf(blocks[0].inner);
}

/** The first `<name>` block's attributes. `null` when absent. */
export function firstAttrs(xml, name) {
  const blocks = tagBlocks(xml, name);
  return blocks.length === 0 ? null : blocks[0].attrs;
}
