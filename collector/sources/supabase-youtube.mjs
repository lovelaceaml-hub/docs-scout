/**
 * Supabase on YouTube — the channel's Atom feed.
 *
 * Supabase teaches on video more than it writes courses, so this is their
 * academy in practice. The feed is unauthenticated, stable, and — unusually for
 * a video feed — carries the FULL description in `<media:description>`, which
 * is where their "what's covered" bullet lists live. That is real text, not a
 * title, so a brief written from it can say something worth reading.
 *
 * `media:description` sits inside `<media:group>`, which the generic feed
 * parser does not reach into, so this adapter reads the entries directly.
 *
 * Every item's URL is the plain watch link, which is what Section 10's archive
 * hands to yt-dlp — the video id is in the URL, so nothing extra is stored.
 *
 * Weekly only — a channel posts a couple of times a week at most.
 */
import { tagBlocks, firstText } from "../lib/xml.mjs";
import { toIso } from "../lib/feeds.mjs";

export const id = "supabase-youtube";
export const title = "Supabase on YouTube";
export const area = "supabase";
export const brief = "web-stack";
export const tier = "official";
export const modes = ["weekly"];

const FEED = "https://www.youtube.com/feeds/videos.xml?channel_id=UCNTVzV1InxHV-YR0fSajqPQ";

export async function collect(ctx) {
  const url = ctx.cfg.url || FEED;
  const res = await ctx.fetchText(url, {
    expect: "xml",
    conditional: ctx.state,
    accept: "application/atom+xml, application/xml;q=0.9",
  });

  if (res.notModified) return { items: [], seenCount: 0, notes: ["not modified since last run"] };

  const entries = tagBlocks(res.body, "entry");
  if (entries.length === 0) {
    throw new Error(`${url} returned a feed with no entries — the channel feed has changed or the channel id is wrong`);
  }

  const max = ctx.cfg.maxItems ?? 15;
  const maxChars = ctx.cfg.maxTextChars ?? 3000;
  const items = [];
  let skipped = 0;

  for (const { inner } of entries.slice(0, max)) {
    const videoId = firstText(inner, "yt:videoId");
    const videoTitle = firstText(inner, "title") || firstText(inner, "media:title");
    if (!videoId || !videoTitle) {
      skipped += 1;
      continue;
    }

    const description = (firstText(inner, "media:description") || "").trim();
    const published = toIso(firstText(inner, "published")) || toIso(firstText(inner, "updated"));

    items.push({
      key: `yt:${videoId}`,
      title: `Supabase video — ${videoTitle}`,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      published,
      text: description.length > maxChars ? `${description.slice(0, maxChars)}…` : description,
    });
  }

  return {
    items,
    seenCount: entries.length,
    notes: skipped > 0 ? [`${skipped} entr(ies) had no video id or title and were skipped`] : [],
  };
}
