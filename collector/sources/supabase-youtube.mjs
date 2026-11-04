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
 *
 * Fallback: since early October 2026 YouTube's videos.xml answers 404 (and
 * sometimes 500) for every channel, from every network, on and off. When the
 * feed fails, the channel's /videos tab is listed with the yt-dlp the archive
 * already uses (`--flat-playlist`, about a second), and only videos the ledger
 * has never reported get a second call for their description and date. Keys
 * and URLs are the same as the feed's, so nothing is reported twice. With no
 * yt-dlp (the CI profile), the feed's own error is thrown as before.
 */
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { tagBlocks, firstText } from "../lib/xml.mjs";
import { toIso } from "../lib/feeds.mjs";
import { clip as clipText } from "../lib/text.mjs";

export const id = "supabase-youtube";
export const title = "Supabase on YouTube";
export const area = "supabase";
export const brief = "web-stack";
export const tier = "official";
export const modes = ["weekly"];

const FEED = "https://www.youtube.com/feeds/videos.xml?channel_id=UCNTVzV1InxHV-YR0fSajqPQ";

const DEFAULT_YTDLP = "/Library/Frameworks/Python.framework/Versions/3.13/bin/yt-dlp";
const DENO = "/opt/homebrew/bin/deno";

// The Mac paths above win whenever they exist, so the Mac runs exactly as
// before. Off the Mac (a Linux GitHub Actions runner) the same tool is looked
// up on PATH instead, so the feed fallback can work there once yt-dlp is
// installed. Returns null when the tool is nowhere to be found.
function resolveTool(preferred, name, env = process.env, exists = fs.existsSync) {
  if (preferred && exists(preferred)) return preferred;
  for (const dir of String(env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    if (exists(candidate)) return candidate;
  }
  return null;
}

function runYtDlp(bin, args) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 120000, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`yt-dlp failed: ${(stderr || error.message).trim().slice(-500)}`));
      else resolve(stdout);
    });
  });
}

function channelIdOf(url) {
  try {
    return new URL(url).searchParams.get("channel_id") || "";
  } catch {
    return "";
  }
}

function clip(text, maxChars) {
  return clipText(text, maxChars, "…");
}

// The /videos tab via yt-dlp, newest first. `ctx.ytDlp` (tests only) stands in
// for the real binary: (args) => stdout.
async function collectViaYtDlp(ctx, feedUrl, feedError) {
  const channelId = channelIdOf(feedUrl);
  const media = ctx.config?.archive?.media || {};
  const bin = resolveTool(media.ytDlp || DEFAULT_YTDLP, "yt-dlp");
  const run = ctx.ytDlp || ((args) => runYtDlp(bin, args));
  if (!channelId || (!ctx.ytDlp && !bin)) throw feedError;

  const max = ctx.cfg.maxItems ?? 15;
  const maxChars = ctx.cfg.maxTextChars ?? 3000;
  const deno = ctx.ytDlp ? null : resolveTool(DENO, "deno");
  const jsRuntime = media.jsRuntimes || (deno ? `deno:${deno}` : "");
  const runtime = jsRuntime ? ["--js-runtimes", jsRuntime] : [];
  const listing = JSON.parse(
    await run(["--flat-playlist", "-J", "--playlist-end", String(max), ...runtime, `https://www.youtube.com/channel/${channelId}/videos`]),
  );
  const entries = (listing.entries || []).filter((e) => e && e.id && e.title);
  if (entries.length === 0) {
    throw new Error(`${feedError.message}; the yt-dlp fallback listed no videos for channel ${channelId}`);
  }

  const items = [];
  let detailFailures = 0;
  for (const entry of entries.slice(0, max)) {
    const key = `yt:${entry.id}`;
    const watch = `https://www.youtube.com/watch?v=${entry.id}`;
    let text = "";
    let published = null;
    if (ctx.isNew(key)) {
      try {
        const info = JSON.parse(await run(["-J", "--skip-download", "--no-playlist", ...runtime, watch]));
        text = clip((info.description || "").trim(), maxChars);
        if (info.timestamp) published = new Date(info.timestamp * 1000).toISOString();
      } catch {
        detailFailures += 1;
      }
    }
    items.push({ key, title: `Supabase video — ${entry.title}`, url: watch, published, text });
  }

  const notes = [`feed failed (${feedError.message}); listed the channel with yt-dlp instead`];
  if (detailFailures) notes.push(`${detailFailures} new video(s) kept with title only, their details did not load`);
  return { items, seenCount: entries.length, notes };
}

export async function collect(ctx) {
  const url = ctx.cfg.url || FEED;
  let res;
  try {
    res = await ctx.fetchText(url, {
      expect: "xml",
      conditional: ctx.state,
      accept: "application/atom+xml, application/xml;q=0.9",
    });
  } catch (error) {
    // Only an HTTP status or network failure means "YouTube's feed is down".
    // A wrong-type 200 or an empty body stays a loud failure, as everywhere.
    if (!["status", "network", "timeout"].includes(error.kind)) throw error;
    return collectViaYtDlp(ctx, url, error);
  }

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
      text: clip(description, maxChars),
    });
  }

  return {
    items,
    seenCount: entries.length,
    notes: skipped > 0 ? [`${skipped} entr(ies) had no video id or title and were skipped`] : [],
  };
}

export const _internal = { resolveTool };
