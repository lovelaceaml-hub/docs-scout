/**
 * Supabase changelog — https://supabase.com/changelog-rss.xml
 *
 * The feed gives a title, a link and a date. Nothing else. Writing a brief from
 * that would produce exactly the kind of bullet this project exists to avoid:
 * "Supabase changed something about metrics." So this adapter follows the link.
 *
 * Every changelog page has a markdown twin — append `.md` and you get clean
 * frontmatter plus the real prose (verified 2026-07-31, and bad slugs return a
 * genuine 404 rather than a soft-404 page, so the twin can be trusted). The HTML
 * page's `<article class="prose">` is the fallback for the day that changes.
 *
 * Follow-ups are spent only on items the ledger has not already reported, and
 * capped by `followLimit`. Fifty new items at once should cost fifty fetches,
 * not two hundred.
 */
import { parseFeed } from "../lib/feeds.mjs";
import { readableText } from "../lib/scrape.mjs";

export const id = "supabase-changelog";
export const title = "Supabase changelog";
export const area = "supabase";
export const brief = "web-stack";
export const tier = "official";
export const modes = ["daily", "weekly"];

/** Drop the YAML frontmatter block the .md twin starts with. */
export function stripFrontmatter(md) {
  const s = String(md ?? "");
  const m = s.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return (m ? s.slice(m[0].length) : s).trim();
}

async function fullText(ctx, url) {
  // Preferred: the markdown twin.
  try {
    const md = await ctx.fetchText(`${url}.md`, { expect: "markdown", allow404: true });
    if (!md.missing) {
      const text = stripFrontmatter(md.body);
      if (text) return { text, via: "md" };
    }
  } catch (err) {
    ctx.log(`markdown twin failed for ${url} (${err.kind || "error"}), falling back to the page`);
  }

  // Fallback: the rendered page.
  const html = await ctx.fetchText(url, { expect: "html", allow404: true });
  if (html.missing) return { text: "", via: "missing" };
  const text = readableText(html.body, { preferClass: "prose", preferTags: ["article", "main"] });
  return { text, via: "html" };
}

export async function collect(ctx) {
  const res = await ctx.fetchText(ctx.cfg.url, {
    expect: "xml",
    conditional: ctx.state,
    accept: "application/rss+xml, application/xml;q=0.9",
  });

  if (res.notModified) return { items: [], seenCount: 0, notes: ["not modified since last run"] };

  const { items } = parseFeed(res.body);
  const max = ctx.cfg.maxItems ?? 12;
  const followLimit = ctx.cfg.followLimit ?? 12;
  const follow = ctx.cfg.followLinks !== false;

  const out = [];
  const notes = [];
  let followed = 0;
  let missing = 0;

  for (const item of items.slice(0, max)) {
    const key = item.key || item.url;
    let text = item.text || "";

    if (follow && item.url && followed < followLimit && ctx.isNew(key)) {
      const got = await fullText(ctx, item.url);
      followed += 1;
      if (got.via === "missing") missing += 1;
      if (got.text) text = got.text;
    }

    out.push({
      key,
      title: item.title,
      url: item.url,
      published: item.published,
      text,
    });
  }

  if (followed > 0) notes.push(`followed ${followed} link(s) for the full text`);
  if (missing > 0) notes.push(`${missing} linked page(s) 404'd`);

  return { items: out, seenCount: items.length, notes };
}
