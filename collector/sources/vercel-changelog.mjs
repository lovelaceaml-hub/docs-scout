/**
 * Vercel news + changelog — https://vercel.com/atom
 *
 * The friendliest source in the whole project: a real Atom feed with full
 * xhtml bodies inline, correct content-type, and working ETags. Nothing needs
 * following up.
 */
import { parseFeed } from "../lib/feeds.mjs";

export const id = "vercel-changelog";
export const title = "Vercel changelog";
export const area = "vercel";
export const brief = "web-stack";
export const tier = "official";
export const modes = ["daily", "weekly"];

export async function collect(ctx) {
  const res = await ctx.fetchText(ctx.cfg.url, {
    expect: "xml",
    conditional: ctx.state,
    accept: "application/atom+xml, application/xml;q=0.9, */*;q=0.5",
  });

  if (res.notModified) return { items: [], seenCount: 0, notes: ["not modified since last run"] };

  const { items } = parseFeed(res.body);
  const max = ctx.cfg.maxItems ?? 15;

  const out = items.slice(0, max).map((item) => ({
    key: item.key || item.url,
    title: item.title,
    url: item.url,
    published: item.published,
    text: item.text,
  }));

  return { items: out, seenCount: items.length };
}
