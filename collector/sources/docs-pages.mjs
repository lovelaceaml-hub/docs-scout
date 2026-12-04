/**
 * The documentation watcher — Claude Code, Codex, Supabase and Vercel docs.
 *
 * Each product publishes an `llms.txt` index of every page it has. This adapter
 * watches those four indexes on two levels:
 *
 *   THE INDEX ITSELF (one fetch each). A page appearing in the index is a new
 *   feature being documented, which is the single highest-signal thing in this
 *   whole source. A page disappearing, or its one-line description being
 *   rewritten, is worth knowing too. Cheap, and it covers all 3,000-odd pages.
 *
 *   THE PAGE BODIES (a rotating slice each run). Vercel alone lists 1,184 docs
 *   pages; fetching all of them daily would be rude and slow. So each run polls
 *   `maxPagesPerRun` pages starting where the last run stopped, and the whole
 *   corpus comes round every few days. What is stored is a hash per `##`
 *   section, never the page — so a change is reported as "the 'Skills' section
 *   changed", with that section's new text, rather than "something changed".
 *
 * THE FIRST RUN SAYS NOTHING. Seeding 3,000 pages would mean 3,000 facts on day
 * one. The first time an index is seen it is recorded silently and a note says
 * so; everything after that is a real change. `--reset docs-pages` re-seeds.
 *
 * Traps this adapter exists in spite of, all verified live 2026-07-31:
 *   - vercel.com/<anything>.md answers 200 + text/markdown + "# Page Not Found"
 *   - vercel.com/academy.md answers 200 + text/HTML — .md only works under /docs
 *   - code.claude.com sets last-modified to the current moment on every request,
 *     so conditional GET is worthless there and hashing is the only honest test
 *   - developers.openai.com mixes six products into one index; only the
 *     "## Codex — …" sections belong to us
 */
import { parseLlmsIndex, selectPages } from "../lib/docsindex.mjs";
import { normalise, looksMissing, shortHash, diffSections } from "../lib/mdpage.mjs";

export const id = "docs-pages";
export const title = "Documentation pages";
export const area = "docs";
export const brief = "ai-tools";
export const tier = "official";
export const modes = ["daily", "weekly"];

/** `maxPagesPerRun` may be a number or `{ daily, weekly }`. */
function budgetFor(value, mode, fallback) {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && Number.isFinite(value[mode])) return value[mode];
  return fallback;
}

/** What we store per index entry: a hash of the title and blurb, never the text. */
const entryHash = (entry) => shortHash(`${entry.title}\u0000${entry.description}`);

function indexState(state, indexId) {
  state.indexes = state.indexes || {};
  state.indexes[indexId] = state.indexes[indexId] || { seeded: false, cursor: 0, entries: {}, pages: {} };
  return state.indexes[indexId];
}

/**
 * Fetch one page's markdown. Returns null when the page is not really there —
 * a genuine 404, or one of the 200-shaped ones.
 */
async function fetchPage(ctx, url, { allowOctetStream = false } = {}) {
  const res = await ctx.fetchText(url, {
    expect: allowOctetStream ? ["markdown", "application/octet-stream"] : "markdown",
    accept: "text/markdown, text/plain;q=0.9, application/octet-stream;q=0.8",
    allow404: true,
  });
  if (res.missing) return null;
  if (looksMissing(res.body)) return null;
  const octetStreamMarkdown =
    allowOctetStream &&
    res.contentType?.toLowerCase().includes("application/octet-stream");
  const hasMarkdownStructure = /^\s*(?:---\s*$|#{1,6}\s|>\s)/m.test(res.body);
  if (octetStreamMarkdown && !hasMarkdownStructure) {
    throw Object.assign(new Error(`${url} returned application/octet-stream without a Markdown document structure`), { kind: "format" });
  }
  return res.body;
}

async function collectIndex(ctx, index, out) {
  const st = indexState(ctx.state, index.id);
  const seeding = !st.seeded;

  const res = await ctx.fetchText(index.url, {
    expect: ["markdown", "text/plain"],
    accept: "text/plain, text/markdown;q=0.9",
  });

  const { entries } = parseLlmsIndex(res.body);
  const pages = selectPages(entries, {
    sectionPrefix: index.sectionPrefix,
    pathPrefix: index.pathPrefix,
    appendMd: index.appendMd,
  }).filter((page) => {
    const exclusions = index.excludeUrlPatterns || [];
    return !exclusions.some((pattern) => new RegExp(pattern, "i").test(page.mdUrl));
  });
  const octetStreamMarkdownUrls = new Set(index.octetStreamMarkdownUrls || []);

  if (pages.length === 0) {
    throw new Error(
      `${index.url} parsed to zero pages for "${index.id}" — the index format or the section headings have changed`,
    );
  }

  out.seenCount += pages.length;

  // ---- level one: what the index itself says --------------------------------
  const before = st.entries || {};
  const after = {};
  const appeared = [];
  const reworded = [];

  for (const page of pages) {
    after[page.url] = entryHash(page);
    if (seeding) continue;
    if (!(page.url in before)) appeared.push(page);
    else if (before[page.url] !== after[page.url]) reworded.push(page);
  }
  const vanished = seeding ? [] : Object.keys(before).filter((url) => !(url in after));

  const newPageLimit = index.newPageFetchLimit ?? 8;
  let fetchedNew = 0;

  for (const page of appeared) {
    let body = "";
    if (fetchedNew < newPageLimit) {
      try {
        const md = await fetchPage(ctx, page.mdUrl, {
          allowOctetStream: octetStreamMarkdownUrls.has(page.mdUrl),
        });
        fetchedNew += 1;
        if (md) body = normalise(md).slice(0, index.maxTextChars ?? 6000);
      } catch (err) {
        ctx.log(`could not read the new page ${page.mdUrl} (${err.kind || "error"})`);
      }
    }
    out.items.push({
      key: `docs:${index.id}:new:${page.url}`,
      title: `New ${index.label} docs page — ${page.title}`,
      url: page.url,
      published: null,
      area: index.area,
      brief: index.brief,
      text: [page.description, body].filter(Boolean).join("\n\n") || `${page.url} was added to the docs index.`,
    });
  }

  for (const page of reworded) {
    out.items.push({
      key: `docs:${index.id}:idx:${page.url}#${after[page.url]}`,
      title: `${index.label} docs entry rewritten — ${page.title}`,
      url: page.url,
      published: null,
      area: index.area,
      brief: index.brief,
      text: `The docs index now describes this page as:\n${page.description || "(no description)"}`,
    });
  }

  for (const url of vanished) {
    out.items.push({
      key: `docs:${index.id}:gone:${url}`,
      title: `${index.label} docs page removed`,
      url,
      published: null,
      area: index.area,
      brief: index.brief,
      text: `${url} is no longer listed in ${index.url}. Removed, renamed or moved.`,
    });
  }

  st.entries = after;

  // ---- level two: a rotating slice of the page bodies -----------------------
  const budget = budgetFor(index.maxPagesPerRun, ctx.mode, 25);
  const ordered = pages.slice().sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  const start = Number.isFinite(st.cursor) ? st.cursor % ordered.length : 0;
  const slice = [];
  for (let i = 0; i < Math.min(budget, ordered.length); i += 1) {
    slice.push(ordered[(start + i) % ordered.length]);
  }
  st.cursor = (start + slice.length) % ordered.length;

  st.pages = st.pages || {};
  let polled = 0;
  let missing = 0;
  let muted = 0;
  let seeded = 0;
  let failed = 0;

  for (const page of slice) {
    let md;
    try {
      md = await fetchPage(ctx, page.mdUrl, {
        allowOctetStream: octetStreamMarkdownUrls.has(page.mdUrl),
      });
      polled += 1;
    } catch (err) {
      // One unreadable page is not a dead source.
      failed += 1;
      ctx.log(`${page.mdUrl}: ${err.kind || "error"} — ${err.message}`);
      continue;
    }

    if (md === null) {
      missing += 1;
      delete st.pages[page.url];
      continue;
    }

    const known = st.pages[page.url];
    const body = normalise(md);
    const bodyHash = shortHash(body);

    if (!known) {
      st.pages[page.url] = { h: bodyHash, s: diffSections({}, md).hashes, at: ctx.now };
      seeded += 1;
      continue;
    }

    const changed = known.h !== bodyHash;
    const verdict = ctx.churn.observe(page.url, changed);

    if (!changed) continue;

    const diff = diffSections(known.s || {}, md, { maxChars: index.maxTextChars ?? 2400 });
    st.pages[page.url] = { h: bodyHash, s: diff.hashes, at: ctx.now };

    if (verdict.muted) {
      muted += 1;
      continue;
    }

    const parts = [];
    if (diff.added.length) parts.push(`New sections: ${diff.added.join(", ")}`);
    if (diff.changed.length) parts.push(`Changed sections: ${diff.changed.join(", ")}`);
    if (diff.removed.length) parts.push(`Removed sections: ${diff.removed.join(", ")}`);
    if (parts.length === 0) parts.push("The page changed without any section heading changing.");
    if (verdict.justMuted) {
      parts.push(
        `This page has changed on ${verdict.streak} polls in a row, so it is being muted for a while — it looks like it carries something that changes on every request rather than real edits.`,
      );
    }

    out.items.push({
      key: `docs:${index.id}:body:${page.url}#${bodyHash}`,
      title: `${index.label} docs updated — ${page.title}`,
      url: page.url,
      published: null,
      area: index.area,
      brief: index.brief,
      text: [parts.join("\n"), diff.text].filter(Boolean).join("\n\n"),
    });
  }

  if (seeding) {
    st.seeded = true;
    out.notes.push(
      `${index.id}: first look — recorded ${pages.length} page(s) without reporting them; changes are reported from the next run`,
    );
  }

  const detail = [`${polled} polled of ${ordered.length}`];
  if (seeded) detail.push(`${seeded} newly tracked`);
  if (missing) detail.push(`${missing} gone`);
  if (muted) detail.push(`${muted} muted for churn`);
  if (failed) detail.push(`${failed} unreadable`);
  out.notes.push(`${index.id}: ${detail.join(", ")}`);
}

export async function collect(ctx) {
  const indexes = (ctx.cfg.indexes || []).filter((i) => i.enabled !== false);
  if (indexes.length === 0) throw new Error("docs-pages has no indexes configured");

  const out = { items: [], seenCount: 0, notes: [] };
  const dead = [];

  for (const index of indexes) {
    try {
      await collectIndex(ctx, index, out);
    } catch (err) {
      // One product's docs going dark must not cost the other three.
      dead.push(index.id);
      out.notes.push(`FAILED ${index.id}: ${err.message}`);
      ctx.log(`FAILED ${index.id}: ${err.message}`);
    }
  }

  if (dead.length === indexes.length) {
    throw new Error(`every docs index failed (${dead.join(", ")})`);
  }

  return out;
}
