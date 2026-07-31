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

export const _internal = { clip, indent, VERSION };
