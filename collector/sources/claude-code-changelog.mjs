/**
 * Claude Code changelog — https://code.claude.com/docs/en/changelog.md
 *
 * Not a feed. It is the docs page served as markdown, and each released version
 * is an MDX block:
 *
 *   <Update label="2.1.219" description="July 24, 2026">
 *     * Added Claude Opus 5 …
 *   </Update>
 *
 * Two deliberate choices:
 *
 *   - NO conditional GET. This page answers with `last-modified` set to the
 *     moment of the request, so If-Modified-Since can never legitimately match
 *     and might one day match wrongly. A hash of the body is the honest test,
 *     and the ledger keyed on version is what actually prevents repeats.
 *   - The version label is the ledger key. It is stable, it is what Anthony sees
 *     when he runs `claude --version`, and it cannot drift the way a heading can.
 */
import { tagBlocks } from "../lib/xml.mjs";
import { toIso } from "../lib/feeds.mjs";

export const id = "claude-code-changelog";
export const title = "Claude Code changelog";
export const area = "claude-code";
export const brief = "ai-tools";
export const tier = "official";
export const modes = ["daily", "weekly"];

const SOURCE_URL = "https://code.claude.com/docs/en/changelog";

export async function collect(ctx) {
  const res = await ctx.fetchText(ctx.cfg.url, {
    expect: "markdown",
    accept: "text/markdown, text/plain;q=0.9",
  });

  const hash = await ctx.http.contentHash(res.body);
  if (ctx.state.bodyHash === hash) {
    return { items: [], seenCount: 0, notes: ["page unchanged since last run"] };
  }
  ctx.state.bodyHash = hash;

  let blocks = tagBlocks(res.body, "Update");
  if (blocks.length === 0) {
    // The published page changed from MDX <Update> blocks to Markdown version
    // headings. Keep the same version key and extract the release date from
    // the first date line after each heading.
    const headings = [...res.body.matchAll(/^\*\*(\d+\.\d+\.\d+)\*\*\s*$/gm)];
    blocks = headings.map((heading, index) => {
      const start = heading.index + heading[0].length;
      const end = headings[index + 1]?.index ?? res.body.length;
      const section = res.body.slice(start, end).trim();
      const date = section.match(/^(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}$/m)?.[0];
      const inner = date ? section.replace(date, "").trim() : section;
      return { attrs: { label: heading[1], description: date }, inner };
    });
  }
  if (blocks.length === 0) {
    // The page fetched fine but stopped looking like itself. That is a source
    // change worth being told about, not an empty result to shrug at.
    throw new Error(
      `${ctx.cfg.url} returned markdown with no <Update> blocks — the changelog format has changed and this adapter needs updating`,
    );
  }

  const max = ctx.cfg.maxItems ?? 12;
  const items = [];

  for (const block of blocks.slice(0, max)) {
    const version = (block.attrs.label || "").trim();
    if (!version) continue; // one malformed block is skipped, never fatal
    const text = block.inner
      .split("\n")
      .map((line) => line.replace(/^ {0,4}/, ""))
      .join("\n")
      .trim();

    items.push({
      key: `claude-code@${version}`,
      version,
      title: `Claude Code ${version}`,
      url: SOURCE_URL,
      published: toIso(block.attrs.description) || null,
      text: text || `(no notes published for ${version})`,
    });
  }

  const skipped = Math.min(blocks.length, max) - items.length;
  return {
    items,
    seenCount: blocks.length,
    notes: skipped > 0 ? [`${skipped} <Update> block(s) had no version label and were skipped`] : [],
  };
}
