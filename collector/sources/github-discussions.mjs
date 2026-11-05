/**
 * GitHub Discussions — where feature requests and design arguments live once a
 * project turns them off in the issue tracker.
 *
 * THE TRAP THIS FILE EXISTS TO AVOID: GraphQL `search(type: DISCUSSION)` accepts
 * `created:>…` and `comments:>…` without complaint and returns
 * `discussionCount: 0`. Not an error — zero. Verified 2026-07-31: the same
 * search with no qualifiers returns 660 discussions for openai/codex, and with
 * either qualifier returns nothing. A watcher built on that would report "quiet
 * week" forever and nobody would ever find out.
 *
 * So this does not search. It lists `repository.discussions` newest-updated
 * first and applies the date window and the traction thresholds in code. That
 * costs one GraphQL call per repo and returns `bodyText` — the full post — in
 * the same response, so there is no follow-up fetch either.
 *
 * A repo with Discussions switched off (anthropics/claude-code has them off)
 * simply returns none. That is a quiet repo, not a failure.
 */
import { ghGraphQL, gqlString, GhError } from "../lib/gh.mjs";
import { passesTraction, capPerGroup, describeTraction, sinceUnix } from "../lib/traction.mjs";
import { clip as clipText } from "../lib/text.mjs";

export const id = "github-discussions";
export const title = "GitHub discussions";
export const area = "community";
export const brief = "ai-tools";
export const tier = "community";
export const modes = ["weekly"];

export function buildQuery(owner, name, first) {
  return `{
  repository(owner: ${gqlString(owner)}, name: ${gqlString(name)}) {
    hasDiscussionsEnabled
    discussions(first: ${first}, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number
        title
        url
        bodyText
        createdAt
        updatedAt
        upvoteCount
        isAnswered
        category { name }
        comments { totalCount }
      }
    }
  }
}`;
}

const TRUNCATED = "\n…(truncated)";

function clip(text, max) {
  return clipText(String(text ?? "").trim(), max, TRUNCATED);
}

export async function collect(ctx) {
  // Test seam — see github-issues.mjs. The runner never supplies ctx.gh.
  const gql = ctx.gh?.ghGraphQL || ghGraphQL;

  const repos = (ctx.cfg.repos || []).filter((r) => r.enabled !== false);
  if (repos.length === 0) throw new Error("github-discussions has no `repos` configured");

  const days = ctx.cfg.windowDays ?? 8;
  const sinceMs = sinceUnix(ctx.now, days) * 1000;
  const first = ctx.cfg.listSize ?? 40;
  const cap = ctx.cfg.maxPerRepo ?? 5;
  const maxBodyChars = ctx.cfg.maxBodyChars ?? 2000;
  const thresholds = ctx.cfg.thresholds || {};

  const collected = [];
  const notes = [];
  const failures = [];
  let seenCount = 0;

  for (const entry of repos) {
    const [owner, name] = String(entry.repo).split("/");
    if (!owner || !name) {
      failures.push(`${entry.repo} (not owner/name)`);
      continue;
    }

    let data;
    try {
      data = await gql(buildQuery(owner, name, first), { timeoutMs: ctx.cfg.timeoutMs ?? 60000 });
    } catch (err) {
      failures.push(`${entry.repo} (${err instanceof GhError ? err.kind : "error"}: ${err.message})`);
      continue;
    }

    const repo = data.repository;
    if (!repo) {
      failures.push(`${entry.repo} (no such repository)`);
      continue;
    }
    if (repo.hasDiscussionsEnabled === false) {
      notes.push(`${entry.repo}: Discussions are switched off for this repo`);
      continue;
    }

    const nodes = repo.discussions?.nodes || [];
    seenCount += nodes.length;

    const recent = nodes.filter((d) => {
      // Updated inside the window — an old thread that flared up this week is
      // exactly the kind of thing a weekly brief should carry.
      const when = Date.parse(d.updatedAt || d.createdAt || "");
      return Number.isFinite(when) && when >= sinceMs;
    });

    const passed = recent
      .map((d) => ({ d, metrics: { upvotes: d.upvoteCount ?? 0, comments: d.comments?.totalCount ?? 0 } }))
      .filter(({ metrics }) => passesTraction(metrics, thresholds))
      .sort((a, b) => b.metrics.upvotes - a.metrics.upvotes || b.metrics.comments - a.metrics.comments);

    const { kept, dropped } = capPerGroup(passed, () => entry.repo, cap);
    if (dropped > 0) notes.push(`${entry.repo}: ${dropped} over the cap of ${cap}`);

    for (const { d, metrics } of kept) {
      collected.push({
        // The discussion number is stable; the updatedAt is not part of the key
        // on purpose, or every new comment would re-report the same thread.
        key: `gh-discussion:${entry.repo}#${d.number}`,
        title: `${entry.repo} discussion #${d.number}: ${d.title}`,
        url: d.url,
        published: d.createdAt || null,
        text: [
          describeTraction(metrics),
          d.category?.name ? `Category: ${d.category.name}${d.isAnswered ? " (answered)" : ""}` : null,
          // The window is on updatedAt, so most of these are older threads that
          // came back to life. Saying so stops a brief calling a 2025 thread new.
          d.updatedAt && d.updatedAt.slice(0, 10) !== (d.createdAt || "").slice(0, 10)
            ? `Opened ${String(d.createdAt).slice(0, 10)}, last active ${d.updatedAt.slice(0, 10)}`
            : null,
          clip(d.bodyText, maxBodyChars) || "(no body)",
        ]
          .filter(Boolean)
          .join("\n"),
        area: entry.area || area,
        brief: entry.brief || brief,
      });
    }
  }

  if (failures.length === repos.length) {
    throw new Error(`every discussion listing failed — ${failures.slice(0, 3).join(" | ")}`);
  }
  for (const f of failures) notes.push(`FAILED ${f}`);

  return { items: collected, seenCount, notes };
}
