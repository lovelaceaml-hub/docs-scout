/**
 * Small helpers shared by the build-guide modules: dates, page labels,
 * title normalisation, chunk rendering and the link label used in guides.
 */

/** Today, where Anthony is, as YYYY-MM-DD. */
export function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The page a human should open — the docs URL without its .md twin suffix. */
export function humanUrl(page) {
  const url = page.url || page.mdUrl || "";
  if (page.kind === "academy" || page.keepMd) return url;
  return url.replace(/\.md$/i, "");
}

export function renderChunk(chunk) {
  return chunk
    .map(
      (p) =>
        `<<<PAGE ${p.n} | ${p.kind} | ${p.title}${p.section ? ` | ${p.section}` : ""}>>>\n${p.text}\n<<<END PAGE ${p.n}>>>`,
    )
    .join("\n\n");
}

/**
 * A page title without the site's own furniture. Academies append their brand
 * and the format to every `<title>`, which reads badly as a link label:
 * "Codex bootcamp 101 - Video | OpenAI Academy" truncates to
 * "Codex bootcamp 101: Agentic coding - Video | …" and the useful part is lost.
 */
export function cleanPageTitle(title) {
  return String(title || "")
    .replace(/\s*[-–|]\s*(Video|Event|Course|Replay)\b/i, "")
    .replace(/\s*\|\s*(OpenAI Academy|Anthropic Academy|Anthropic)\s*$/i, "")
    .trim();
}

export const normTitle = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export function linkLabel(c) {
  const t = String(c.pageTitle || "").trim();
  if (!t) {
    try {
      return new URL(c.url).hostname.replace(/^www\./, "");
    } catch {
      return "source";
    }
  }
  return t.length > 46 ? `${t.slice(0, 45)}…` : t;
}

