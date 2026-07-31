/**
 * The AI-news feeds — one adapter, many feeds.
 *
 * Brief C watches a dozen publishers who all happen to speak the same protocol:
 * an RSS or Atom feed. Thirteen near-identical files would be thirteen places to
 * fix the next bug, so they live in `config.sources.ai-news-feeds.feeds` the way
 * github-releases keeps its repos and reddit keeps its subs. Everything that
 * actually differs between them is configuration:
 *
 *   modes     — which run a feed belongs to. Official publishers are polled
 *               daily so a flagship launch can raise a same-day alert; the
 *               commentary feeds (Ars, 9to5Mac, Simon Willison) are weekly, and
 *               that is a volume decision, not a taste one — see CAPS below.
 *   follow    — most of these feeds publish a headline and two sentences. A
 *               brief written from that is exactly the bullet this project
 *               exists to avoid, so the article is fetched and read.
 *   keywords  — 9to5Mac publishes ~100 posts a week about iPhone cases. Only the
 *               AI ones are wanted, and a word-boundary match on the title and
 *               summary is enough to find them.
 *
 * CAPS ARE THE WHOLE GAME HERE. The plan's target is about 25 AI-news facts a
 * week across all of Brief C. A daily feed capped at 5 can produce 35 a week on
 * its own, so the busy feeds are weekly with small caps and the quiet official
 * ones are daily. Tuning those numbers is a config change, never a code change.
 *
 * TRAPS PINNED BY TESTS, EACH VERIFIED LIVE 2026-07-31:
 *   · `lmstudio.ai/feed.xml` answers 200 with HTML. The root `rss.xml` is the
 *     real feed. The content-type assert is what tells those apart.
 *   · `stability.ai/news/rss.xml` answers 200 with HTML too; the query-string
 *     form `news-updates?format=rss` is the real one.
 *   · openai.com ARTICLE pages answer 403 to every non-browser client, a Mozilla
 *     user agent included. The feed is open, the articles are not, so that feed
 *     is configured `follow: false` and its facts say plainly that the full text
 *     could not be read. We do not pretend to be a browser to get around it.
 */
import { parseFeed } from "../lib/feeds.mjs";
import { readableText } from "../lib/scrape.mjs";
import { capPerGroup } from "../lib/traction.mjs";

export const id = "ai-news-feeds";
export const title = "AI news feeds";
export const area = "ai-news";
export const brief = "ai-news";
export const tier = "official";
export const modes = ["daily", "weekly"];

/**
 * The dedupe key for an item.
 *
 * Normally the feed's own guid, namespaced by feed id. But two of these feeds
 * publish the same post: blog.google's Gemini feed and its AI-technology feed
 * shared 2 of 20 links when this was measured. Feeds that name the same
 * `dedupeGroup` therefore key on the article URL instead, so the runner's
 * ledger sees one item and Anthony is told once.
 *
 * (Cross-SITE duplicates — the same launch written up on both blog.google and
 * deepmind.google under different URLs — cannot be caught here. Those are two
 * genuinely different articles, and the brief writer is where they merge.)
 */
export function itemKey(feed, item) {
  if (feed.dedupeGroup && item.url) {
    const norm = String(item.url)
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/[?#].*$/, "")
      .replace(/\/+$/, "")
      .toLowerCase();
    return `${feed.dedupeGroup}:${norm}`;
  }
  return `${feed.id}:${item.key || item.url || item.title}`;
}

/** Compile a keyword list into one word-boundary regex. Null when there is none. */
export function keywordFilter(keywords) {
  const list = (keywords || []).filter(Boolean);
  if (list.length === 0) return null;
  const escaped = list.map((k) => String(k).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`\\b(${escaped.join("|")})\\b`, "i");
}

/** Does this item mention any of the keywords, in its title or its summary? */
export function matchesKeywords(item, re) {
  if (!re) return true;
  return re.test(`${item.title || ""}\n${item.summary || ""}\n${item.text || ""}`.slice(0, 4000));
}

/**
 * The article behind a link, as readable text. Returns "" on any failure —
 * a feed item with a thin summary is still worth reporting, and a publisher
 * that blocks us is a note, not a dead source.
 */
async function articleText(ctx, url, maxChars) {
  const res = await ctx.fetchText(url, { expect: "html", allow404: true });
  if (res.missing) return "";
  const text = readableText(res.body, { preferClass: "prose", preferTags: ["article", "main"] });
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}

export async function collect(ctx) {
  const all = ctx.cfg.feeds || [];
  if (all.length === 0) throw new Error("ai-news-feeds has no `feeds` configured");

  const feeds = all.filter(
    (f) => f.enabled !== false && (f.modes || ["daily", "weekly"]).includes(ctx.mode),
  );
  if (feeds.length === 0) {
    return { items: [], seenCount: 0, notes: [`no feed is configured for the ${ctx.mode} run`] };
  }

  const maxTextChars = ctx.cfg.maxTextChars ?? 6000;
  const minBodyChars = ctx.cfg.minBodyChars ?? 400;
  ctx.state.feeds = ctx.state.feeds || {};

  const collected = [];
  const notes = [];
  const failures = [];
  let seenCount = 0;

  for (const feed of feeds) {
    const feedState = (ctx.state.feeds[feed.id] = ctx.state.feeds[feed.id] || {});

    let res;
    try {
      res = await ctx.fetchText(feed.url, {
        expect: "xml",
        conditional: feedState,
        accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9",
      });
    } catch (err) {
      failures.push(`${feed.id} (${err.kind || "error"}: ${err.message})`);
      continue;
    }

    if (res.notModified) {
      notes.push(`${feed.id}: unchanged`);
      continue;
    }

    let parsed;
    try {
      parsed = parseFeed(res.body);
    } catch (err) {
      failures.push(`${feed.id} (unparseable feed: ${err.message})`);
      continue;
    }
    seenCount += parsed.items.length;

    if (parsed.items.length === 0) {
      // A feed that suddenly parses to nothing has changed shape. Say so rather
      // than recording a quiet week that never happened.
      failures.push(`${feed.id} (parsed 0 items from ${res.body.length} bytes)`);
      continue;
    }

    const re = keywordFilter(feed.keywords);
    const matched = parsed.items.filter((item) => matchesKeywords(item, re));
    if (re && matched.length < parsed.items.length) {
      notes.push(`${feed.id}: ${matched.length} of ${parsed.items.length} matched the AI keywords`);
    }

    const { kept, dropped } = capPerGroup(matched, () => feed.id, feed.maxItems ?? 5);
    if (dropped > 0) notes.push(`${feed.id}: kept the newest ${kept.length}, ${dropped} over the cap`);

    let followed = 0;
    let blocked = 0;
    // The budget exists to stop a backlog costing one fetch per item, so it is
    // the cap itself — a feed can never offer more items than that in one run.
    const followLimit = feed.followLimit ?? feed.maxItems ?? 5;
    const thinBelow = feed.minBodyChars ?? minBodyChars;

    for (const item of kept) {
      const key = itemKey(feed, item);
      let text = item.text || "";

      // Follow only when the feed itself was thin, only for items the ledger has
      // not already reported, and only up to the per-feed budget. A quiet week
      // should cost this source almost nothing.
      const wantsFollow =
        feed.follow === true && item.url && text.length < thinBelow && followed < followLimit;
      if (wantsFollow && ctx.isNew(key)) {
        followed += 1;
        try {
          const full = await articleText(ctx, item.url, maxTextChars);
          if (full.length > text.length) text = full;
        } catch (err) {
          blocked += 1;
          ctx.log(`${feed.id}: could not read ${item.url} (${err.kind || "error"})`);
        }
      }

      collected.push({
        key,
        title: item.title || "(untitled)",
        url: item.url,
        published: item.published,
        text: [
          text || item.summary || "",
          feed.textNote || null,
          feed.label ? `Source: ${feed.label}` : null,
        ]
          .filter(Boolean)
          .join("\n\n")
          .slice(0, maxTextChars + 400),
        area: feed.area || area,
        brief: feed.brief || brief,
        tier: feed.tier || tier,
      });
    }

    if (followed > 0) notes.push(`${feed.id}: followed ${followed} link(s) for the full text`);
    if (blocked > 0) notes.push(`${feed.id}: ${blocked} article(s) could not be read — headline only`);
  }

  if (failures.length === feeds.length) {
    throw new Error(`every AI-news feed failed — ${failures.join(" | ")}`);
  }
  for (const f of failures) notes.push(`FAILED ${f}`);

  return { items: collected, seenCount, notes };
}
