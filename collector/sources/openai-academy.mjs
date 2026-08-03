/**
 * OpenAI Academy — https://academy.openai.com/
 *
 * A Next.js app with no feed, but the listings are server-rendered: the event
 * and resource links are real `<a href>` elements in the HTML. Three listing
 * pages between them cover everything public — events, content, and whatever
 * the home page is featuring — and they overlap, which is fine because the
 * catalogue is de-duplicated by URL.
 *
 * TWO TRAPS HERE.
 *   - The anchor text is not a title. It reads "Livestream · Builders" — the
 *     format and the club. The readable name lives in `og:title` on the item's
 *     own page, so a new item costs one follow-up fetch. Until then the slug is
 *     turned into something readable rather than showing a raw URL.
 *   - Anchors contain inline `<style>` blocks. `htmlToText` drops them; a
 *     hand-rolled tag-stripper would put emotion CSS in the fact sheet.
 *
 * A bad slug answers a real 404 AND wears `og:title = "OpenAI Academy"`. Both
 * are checked, because only one of them is under our control.
 *
 * Weekly only.
 */
import { catalogLinks, diffCatalog, metaContent } from "../lib/catalog.mjs";

export const id = "openai-academy";
export const title = "OpenAI Academy";
export const area = "codex";
export const brief = "ai-tools";
export const tier = "official";
export const modes = ["weekly"];

const BASE = "https://academy.openai.com/";
const INCLUDE = /^https:\/\/academy\.openai\.com\/(?:en\/)?public\/(?:(?:videos|events|resources)\/[^/?#]+|clubs\/[^/?#]+\/(?:videos|events|resources)\/[^/?#]+)$/i;
const SHELL_TITLE = "OpenAI Academy";

/** "codex-bootcamp-201-team-workflows-a3krsush07" → "Codex bootcamp 201 team workflows". */
export function readableSlug(url) {
  const slug = String(url).split("/").pop() || "";
  const words = slug
    .split("-")
    // The trailing token is a random id, not a word.
    .filter((w, i, all) => !(i === all.length - 1 && /^[a-z0-9]{8,}$/.test(w) && /\d/.test(w)))
    .join(" ")
    .trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : slug;
}

async function describe(ctx, url) {
  const res = await ctx.fetchText(url, { expect: "html", allow404: true });
  if (res.missing) return { missing: true };
  const ogTitle = metaContent(res.body, "og:title") || "";
  if (!ogTitle || ogTitle === SHELL_TITLE) return { missing: true };
  return {
    missing: false,
    // "Codex bootcamp 201: Team workflows - Event | OpenAI Academy" → the useful half.
    title: ogTitle.replace(/\s*(?:-\s*(?:Event|Resource|Video)\s*)?\|\s*OpenAI Academy\s*$/i, "").trim(),
    description: (metaContent(res.body, "og:description") || "").slice(0, 900),
  };
}

export async function collect(ctx) {
  const listings = ctx.cfg.listings || [BASE];
  const found = new Map();
  const notes = [];
  let dead = 0;

  for (const listing of listings) {
    try {
      const res = await ctx.fetchText(listing, { expect: "html" });
      for (const link of catalogLinks(res.body, { base: BASE, include: INCLUDE })) {
        if (!found.has(link.url)) found.set(link.url, link);
      }
    } catch (err) {
      dead += 1;
      notes.push(`listing ${listing} failed (${err.kind || "error"})`);
      ctx.log(`listing ${listing} failed — ${err.message}`);
    }
  }

  if (dead === listings.length) throw new Error("every OpenAI Academy listing page failed");
  if (found.size === 0) {
    throw new Error("no events or resources found — the Academy markup has changed and this adapter needs updating");
  }

  const entries = [...found.values()];
  const { seeding, appeared, vanished } = diffCatalog(ctx.state, entries);

  const items = [];
  const limit = ctx.cfg.newItemLimit ?? 8;
  let fetched = 0;

  for (const entry of appeared) {
    const kind = entry.url.includes("/resources/") ? "resource" : "session";
    let detail = { missing: false, title: null, description: "" };
    if (fetched < limit) {
      try {
        detail = await describe(ctx, entry.url);
        fetched += 1;
      } catch (err) {
        ctx.log(`could not read ${entry.url} (${err.kind || "error"})`);
      }
    }
    if (detail.missing) {
      notes.push(`${entry.url} is listed but does not resolve`);
      continue;
    }
    items.push({
      key: `academy:openai:${entry.url}`,
      title: `New OpenAI Academy ${kind} — ${detail.title || readableSlug(entry.url)}`,
      url: entry.url,
      published: null,
      text: [detail.description, entry.text].filter(Boolean).join("\n\n"),
    });
  }

  // Events roll off the listings once they have happened, which is normal and
  // not worth a fact. Only a resource disappearing is reported.
  for (const url of vanished) {
    if (!url.includes("/resources/")) continue;
    items.push({
      key: `academy:openai:gone:${url}`,
      title: "OpenAI Academy resource removed",
      url,
      published: null,
      text: `${url} is no longer listed on the OpenAI Academy public pages.`,
    });
  }

  if (seeding) notes.push(`first look — recorded ${entries.length} item(s) without reporting them`);

  return { items, seenCount: entries.length, notes };
}
