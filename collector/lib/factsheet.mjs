/**
 * The fact sheet — the seam between the two halves of this system.
 *
 * Everything above this file is machine work: fetch, diff, dedupe. Nothing here
 * involved an AI, and nothing here is a summary. Everything below it (triage,
 * alerts, the three briefs, the guide updates) is allowed to state exactly one
 * kind of thing: what a numbered line on this sheet says.
 *
 * That is why every fact carries a number. A brief bullet with no [n] behind it
 * is a hallucination by definition, and the writer half post-checks for it.
 *
 * The format is deliberately plain text, not JSON: it is the thing Anthony can
 * open and read himself when he wants to know why a brief said something.
 */

const VERSION = 1;

function indent(text, pad = "      ") {
  return String(text ?? "")
    .split("\n")
    .map((line) => (line.trim() === "" ? "" : pad + line))
    .join("\n");
}

function clip(text, maxChars) {
  const s = String(text ?? "").trim();
  if (!maxChars || s.length <= maxChars) return s;
  return `${s.slice(0, maxChars).trimEnd()}\n… [truncated at ${maxChars} characters — full text at the url above]`;
}

function pad(text, width) {
  const s = String(text ?? "");
  return s.length >= width ? s : s + " ".repeat(width - s.length);
}

/**
 * Render the fact sheet.
 *
 * @param {object} input
 * @param {object[]} input.facts     Ordered facts. Each: { source, brief, area, tier, title, url, published, text }
 * @param {object[]} input.sources   Per-source outcome: { id, status, newCount, seenCount, note }
 * @param {object[]} input.failures  { id, kind, message }
 * @param {string[]} input.notes
 * @param {string} input.mode
 * @param {string} input.generatedAt ISO
 * @param {number} input.maxBodyChars
 */
export function renderFactSheet({
  facts = [],
  sources = [],
  failures = [],
  notes = [],
  mode = "daily",
  generatedAt = new Date().toISOString(),
  maxBodyChars = 4000,
} = {}) {
  const ok = sources.filter((s) => s.status === "ok").length;
  const unchanged = sources.filter((s) => s.status === "unchanged").length;

  const out = [];
  out.push("DOCS SCOUT FACT SHEET");
  out.push(`version: ${VERSION}`);
  out.push(`mode: ${mode}`);
  out.push(`generated: ${generatedAt}`);
  out.push(`new facts: ${facts.length}`);
  out.push(
    `sources: ${sources.length} run — ${ok} with new items, ${unchanged} unchanged, ${failures.length} failed`,
  );
  out.push("");
  out.push("Every claim written from this sheet must cite one of the [n] numbers below.");
  out.push("Nothing that is not on this sheet may be written. An empty section is dropped, never guessed at.");
  out.push("");

  out.push("=== FACTS ===");
  if (facts.length === 0) {
    out.push("");
    out.push("(none — nothing new since the last run)");
  }
  facts.forEach((fact, i) => {
    const n = i + 1;
    out.push("");
    out.push(
      `[${n}] brief=${fact.brief || "?"}  area=${fact.area || "?"}  tier=${fact.tier || "official"}  source=${fact.source}`,
    );
    if (fact.published) out.push(`    date=${String(fact.published).slice(0, 10)}`);
    out.push(`    title=${(fact.title || "").replace(/\s+/g, " ").trim()}`);
    if (fact.url) out.push(`    url=${fact.url}`);
    if (fact.version) out.push(`    version=${fact.version}`);
    const text = clip(fact.text, maxBodyChars);
    if (text) {
      out.push("    text:");
      out.push(indent(text));
    } else {
      out.push("    text: (none — the source gave a title and link only)");
    }
  });

  out.push("");
  out.push("=== SOURCES ===");
  if (sources.length === 0) out.push("(none enabled for this mode)");
  for (const s of sources) {
    const counts = s.status === "failed" ? "" : `${s.newCount} new / ${s.seenCount} on the source`;
    out.push(`${pad(s.id, 26)}${pad(s.status, 12)}${counts}${s.note ? `  — ${s.note}` : ""}`);
  }

  out.push("");
  out.push("=== SOURCES THAT FAILED ===");
  if (failures.length === 0) {
    out.push("(none)");
  } else {
    for (const f of failures) {
      out.push(`${pad(f.id, 26)}${pad(f.kind || "error", 12)}${f.message}`);
    }
  }

  if (notes.length > 0) {
    out.push("");
    out.push("=== NOTES ===");
    for (const n of notes) out.push(n);
  }

  out.push("");
  return out.join("\n");
}

// ---------------------------------------------------------------- the readable view

/**
 * The same facts, as a page Anthony can actually read.
 *
 * This is a VIEW, not a second source of truth. It renders the identical in-memory
 * facts — it never re-parses the text sheet — so the two can never drift and say
 * different things. The plain sheet stays the machine's copy: it is what the writer
 * half is fed, and feeding a model HTML would cost tokens for nothing.
 *
 * Self-contained: no fonts, no scripts, no network. It has to open in five years.
 */

const escapeHtml = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Only http/https links become clickable — never a javascript: or data: url from a feed. */
function safeHref(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

const BRIEF_LABELS = {
  "ai-tools": "AI tools",
  "web-stack": "Web stack",
  "ai-news": "AI news",
};

function prettyDate(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

const STYLE = `
:root { color-scheme: light dark; --bg:#fbfaf8; --card:#fff; --ink:#1c1b19; --muted:#6b6862;
        --line:#e6e2dc; --accent:#8a5a2b; --chip:#f1ece4; }
@media (prefers-color-scheme: dark) {
  :root { --bg:#16151a; --card:#1e1d24; --ink:#eceaf2; --muted:#9d99a8;
          --line:#312f3a; --accent:#d8a76a; --chip:#2a2833; }
}
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--ink);
       font:16px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
.wrap { max-width: 46rem; margin:0 auto; padding: 2.5rem 1.25rem 5rem; }
h1 { font-size:1.6rem; margin:0 0 .35rem; letter-spacing:-.015em; }
.sub { color:var(--muted); margin:0 0 .35rem; }
.lede { color:var(--muted); font-size:.95rem; border-left:3px solid var(--line);
        padding-left:.85rem; margin:1.5rem 0 2.25rem; }
h2 { font-size:.8rem; text-transform:uppercase; letter-spacing:.1em; color:var(--muted);
     margin:2.75rem 0 .9rem; font-weight:600; }
.fact { background:var(--card); border:1px solid var(--line); border-radius:12px;
        padding:1.15rem 1.35rem 1.35rem; margin:0 0 1rem; }
.fact h3 { font-size:1.08rem; margin:.15rem 0 .5rem; line-height:1.4; }
.meta { display:flex; flex-wrap:wrap; gap:.45rem; align-items:center;
        font-size:.78rem; color:var(--muted); }
.chip { background:var(--chip); border-radius:999px; padding:.12rem .55rem; white-space:nowrap; }
.num { font-variant-numeric:tabular-nums; color:var(--accent); font-weight:600; }
.body { margin:.85rem 0 0; white-space:pre-wrap; overflow-wrap:anywhere;
        font-size:.94rem; color:var(--ink); }
a { color:var(--accent); }
.src { font-size:.9rem; }
table { border-collapse:collapse; width:100%; font-size:.9rem; }
td { padding:.4rem .6rem .4rem 0; border-bottom:1px solid var(--line); vertical-align:top; }
td.right { color:var(--muted); white-space:nowrap; }
.quiet { color:var(--muted); font-style:italic; }
.bad { color:#b3261e; } @media (prefers-color-scheme: dark) { .bad { color:#ff8a80; } }
.scroll { overflow-x:auto; }
`;

export function renderFactSheetHtml({
  facts = [],
  sources = [],
  failures = [],
  mode = "daily",
  generatedAt = new Date().toISOString(),
  maxBodyChars = 4000,
} = {}) {
  const h = [];
  h.push(`<title>Docs Scout — ${escapeHtml(mode)} fact sheet</title>`);
  h.push(`<meta name="viewport" content="width=device-width, initial-scale=1">`);
  h.push(`<style>${STYLE}</style>`);
  h.push(`<div class="wrap">`);
  h.push(`<h1>What changed</h1>`);
  h.push(`<p class="sub">${escapeHtml(prettyDate(generatedAt))} · ${escapeHtml(mode)} check</p>`);
  h.push(
    `<p class="sub"><strong>${facts.length}</strong> new ${facts.length === 1 ? "item" : "items"} from ` +
      `${sources.length} ${sources.length === 1 ? "source" : "sources"}` +
      (failures.length ? ` · <span class="bad">${failures.length} failed</span>` : "") +
      `</p>`,
  );
  h.push(
    `<p class="lede">This is the raw record, not a brief — everything found, in the order it was found, ` +
      `with nothing summarised and nothing judged. The numbers are what a brief has to point at, ` +
      `so you can always trace a claim back to the thing it came from.</p>`,
  );

  if (facts.length === 0) {
    h.push(`<p class="quiet">Nothing new since the last check. That is the normal, healthy answer.</p>`);
  }

  facts.forEach((fact, i) => {
    const href = safeHref(fact.url);
    const label = BRIEF_LABELS[fact.brief] || fact.brief || "unsorted";
    h.push(`<div class="fact">`);
    h.push(`<div class="meta">`);
    h.push(`<span class="num">${i + 1}</span>`);
    h.push(`<span class="chip">${escapeHtml(label)}</span>`);
    h.push(`<span class="chip">${escapeHtml(fact.area || "")}</span>`);
    if (fact.tier && fact.tier !== "official") h.push(`<span class="chip">${escapeHtml(fact.tier)}</span>`);
    if (fact.published) h.push(`<span>${escapeHtml(String(fact.published).slice(0, 10))}</span>`);
    h.push(`</div>`);
    const title = escapeHtml((fact.title || "").replace(/\s+/g, " ").trim());
    h.push(`<h3>${href ? `<a href="${escapeHtml(href)}">${title}</a>` : title}</h3>`);
    const text = clip(fact.text, maxBodyChars);
    h.push(
      text
        ? `<div class="body">${escapeHtml(text)}</div>`
        : `<div class="body quiet">The source gave a title and a link only.</div>`,
    );
    h.push(`</div>`);
  });

  h.push(`<h2>Where this came from</h2>`);
  h.push(`<div class="scroll"><table>`);
  for (const s of sources) {
    const outcome =
      s.status === "failed"
        ? `<span class="bad">failed</span>`
        : s.status === "unchanged"
          ? `<span class="quiet">nothing new</span>`
          : `${s.newCount} new`;
    h.push(`<tr><td class="src">${escapeHtml(s.id)}</td><td class="right">${outcome}</td></tr>`);
  }
  if (sources.length === 0) h.push(`<tr><td class="quiet">no sources ran</td><td></td></tr>`);
  h.push(`</table></div>`);

  if (failures.length > 0) {
    h.push(`<h2>Sources that failed</h2>`);
    h.push(`<div class="scroll"><table>`);
    for (const f of failures) {
      h.push(
        `<tr><td class="src bad">${escapeHtml(f.id)}</td><td>${escapeHtml(f.message)}</td></tr>`,
      );
    }
    h.push(`</table></div>`);
  }

  h.push(`</div>`);
  return h.join("\n");
}

export const _internal = { clip, indent, escapeHtml, safeHref, VERSION };
