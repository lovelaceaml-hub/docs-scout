/**
 * Codex + ChatGPT changelog — https://developers.openai.com/codex/changelog/rss.xml
 *
 * Two things to know about this one:
 *
 *   1. The URL 308-redirects to learn.chatgpt.com/docs/changelog/rss.xml (checked
 *      2026-07-31). We follow it rather than hard-coding the destination, because
 *      the developers.openai.com address is the one OpenAI publishes and the
 *      redirect target has already moved once. `finalUrl` is logged so a future
 *      move is visible instead of silent.
 *   2. `<content:encoded>` carries the WHOLE entry as markdown, entity-escaped —
 *      not a blurb. This is one of the few sources that needs no follow-up fetch.
 *
 * It covers the ChatGPT app as well as the Codex CLI. That is not a bug: Anthony
 * pays for ChatGPT, so app-side changes belong in a brief too. Triage sorts them.
 */
import { parseFeed } from "../lib/feeds.mjs";

export const id = "codex-changelog";
export const title = "Codex + ChatGPT changelog";
export const area = "codex";
export const brief = "ai-tools";
export const tier = "official";
export const modes = ["daily", "weekly"];

export async function collect(ctx) {
  const res = await ctx.fetchText(ctx.cfg.url, {
    expect: "xml",
    conditional: ctx.state,
    accept: "application/rss+xml, application/xml;q=0.9, */*;q=0.5",
  });

  if (res.notModified) return { items: [], seenCount: 0, notes: ["not modified since last run"] };

  const notes = [];
  if (res.finalUrl && res.finalUrl !== ctx.cfg.url) {
    notes.push(`redirected to ${res.finalUrl}`);
    if (ctx.state.lastRedirect !== res.finalUrl) {
      ctx.state.lastRedirect = res.finalUrl;
      ctx.log(`now redirecting to ${res.finalUrl}`);
    }
  }

  const { items } = parseFeed(res.body);
  const max = ctx.cfg.maxItems ?? 15;

  const out = items.slice(0, max).map((item) => ({
    key: item.key || item.url,
    title: item.title,
    url: item.url,
    published: item.published,
    // content:encoded is already markdown; the summary is the one-line blurb above it.
    text: item.text || item.summary,
  }));

  return { items: out, seenCount: items.length, notes };
}
