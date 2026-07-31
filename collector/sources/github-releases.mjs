/**
 * GitHub release feeds — one Atom feed per repo, e.g.
 * https://github.com/anthropics/claude-code/releases.atom
 *
 * THE PRERELEASE FILTER IS THE POINT OF THIS FILE.
 *
 * openai/codex publishes far more prereleases than releases — a single day's
 * feed reads `0.147.0-alpha.2`, `0.147.0-alpha.1`, `0.146.0`,
 * `0.146.0-alpha.9.2`, `rust-v0.146.0-alpha.16`, `rusty-v8-v150.4.0`. Telling
 * Anthony that Codex "released 0.147.0-alpha.2" would be both noise and wrong:
 * he is never running an alpha. Two filters, in order:
 *
 *   1. The prerelease pattern, applied to every repo unconditionally. A repo
 *      added later with no configuration still cannot leak an alpha.
 *   2. An optional per-repo `tagPattern`, which keeps stable semver only and so
 *      also drops sibling-project tags like `rusty-v8-v150.4.0` that share the
 *      monorepo's release feed.
 *
 * One repo failing does not fail the source. All of them failing does.
 *
 * PER-REPO `modes` AND `maxItems` EXIST FOR ggml-org/llama.cpp. It publishes a
 * build release roughly ten times a DAY (b10206…b10211 all landed on one
 * afternoon), so on this source's default settings it would file seventy items a
 * week into the AI-news brief on its own. Configured weekly with a cap of one,
 * it reports the newest build once a week — which is the only thing anyone
 * needed from it: what version to pull, and that the project is alive.
 */
import { parseFeed } from "../lib/feeds.mjs";

export const id = "github-releases";
export const title = "GitHub releases";
export const area = "tooling";
export const brief = "ai-tools";
export const tier = "official";
export const modes = ["daily", "weekly"];

/** Anything a human would call "not the real release". Case-insensitive. */
export const PRERELEASE = /-(alpha|beta|rc|pre|preview|dev|canary|next|nightly|snapshot)\b|-rc\d|\brc\d+\b/i;

export function isPrerelease(tag) {
  return PRERELEASE.test(String(tag ?? ""));
}

/** The tag as GitHub shows it — the Atom title is the tag name for release feeds. */
function tagOf(item) {
  return (item.title || "").trim();
}

export async function collect(ctx) {
  const configured = ctx.cfg.repos || [];
  if (configured.length === 0) throw new Error("github-releases has no `repos` configured");

  const repos = configured.filter(
    (r) => r.enabled !== false && (r.modes || ctx.cfg.modes || ["daily", "weekly"]).includes(ctx.mode),
  );
  if (repos.length === 0) {
    return { items: [], seenCount: 0, notes: [`no repo is configured for the ${ctx.mode} run`] };
  }

  ctx.state.repos = ctx.state.repos || {};
  const items = [];
  const notes = [];
  const failures = [];
  let seenCount = 0;
  let filtered = 0;

  for (const entry of repos) {
    const repo = entry.repo;
    const url = `https://github.com/${repo}/releases.atom`;
    const repoState = (ctx.state.repos[repo] = ctx.state.repos[repo] || {});

    let res;
    try {
      res = await ctx.fetchText(url, {
        expect: "xml",
        conditional: repoState,
        accept: "application/atom+xml, application/xml;q=0.9",
      });
    } catch (err) {
      failures.push(`${repo}: ${err.message}`);
      continue;
    }

    if (res.notModified) {
      notes.push(`${repo}: no new releases`);
      continue;
    }

    const parsed = parseFeed(res.body);
    seenCount += parsed.items.length;

    const tagPattern = entry.tagPattern ? new RegExp(entry.tagPattern) : null;
    const max = entry.maxItems ?? ctx.cfg.maxItems ?? 10;
    let kept = 0;
    let overCap = 0;

    for (const item of parsed.items) {
      const tag = tagOf(item);
      if (!tag) continue;
      if (kept >= max) {
        // Counted, not silently dropped — a repo that is over its cap every
        // single run is telling you the cap is wrong.
        overCap += 1;
        continue;
      }

      if (isPrerelease(tag)) {
        filtered += 1;
        continue;
      }
      if (tagPattern && !tagPattern.test(tag)) {
        filtered += 1;
        continue;
      }

      kept += 1;
      items.push({
        key: item.key || `${repo}@${tag}`,
        version: tag,
        title: `${repo} ${tag}`,
        url: item.url || `https://github.com/${repo}/releases/tag/${tag}`,
        published: item.published,
        text: item.text || "(the release has no notes)",
        area: entry.area || area,
        brief: entry.brief || brief,
      });
    }

    if (overCap > 0) notes.push(`${repo}: kept the newest ${kept}, ${overCap} more in the feed`);
  }

  if (failures.length === repos.length) {
    throw new Error(`every repo feed failed — ${failures.join(" | ")}`);
  }
  for (const f of failures) notes.push(`FAILED ${f}`);
  if (filtered > 0) notes.push(`${filtered} prerelease/non-matching tag(s) filtered out`);

  return { items, seenCount, notes };
}
