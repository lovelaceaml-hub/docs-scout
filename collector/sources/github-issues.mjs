/**
 * GitHub issues that a lot of people care about.
 *
 * anthropics/claude-code takes roughly 290 issues a day and has 14,000 open.
 * Fetching that and filtering locally is not an option, so THE THRESHOLDS GO IN
 * THE QUERY: `reactions:>=20` and `comments:>=15` are qualifiers GitHub itself
 * applies, and a week of claude-code comes back as two or three issues.
 *
 * GitHub search has no OR between qualifiers, so "20 reactions OR 15 comments"
 * is two searches per repo, merged on issue number. That is deliberate: the
 * two halves catch different things — a one-line bug report everyone thumbs up,
 * and a design argument nobody reacts to but forty people join.
 *
 * `gh api` rather than fetch, so Anthony's keyring token does the talking and
 * we get 5,000 requests an hour instead of 60. See lib/gh.mjs.
 *
 * These are community items even though they live on an official repo — an
 * issue is what users are saying, not what the vendor has announced. Nothing
 * here can ever become a MAJOR alert, which is correct: a popular bug report is
 * not a breaking change until the vendor says it is.
 */
import { ghApi, GhError } from "../lib/gh.mjs";
import { capPerGroup, describeTraction, sinceDate } from "../lib/traction.mjs";
import { clip as clipText } from "../lib/text.mjs";

export const id = "github-issues";
export const title = "GitHub issues";
export const area = "community";
export const brief = "ai-tools";
export const tier = "community";
export const modes = ["weekly"];

/** One search string. `state` is left unconstrained — a closed hot issue still matters. */
export function buildQuery(repo, since, qualifier) {
  return `repo:${repo} is:issue created:>=${since} ${qualifier}`;
}

const TRUNCATED = "\n…(truncated)";

function clip(text, max) {
  return clipText(String(text ?? "").replace(/\r\n/g, "\n").trim(), max, TRUNCATED);
}

export async function collect(ctx) {
  // The one seam: the test suite hands in a fake `ctx.gh` so the whole adapter
  // can be exercised without gh, a token or a network. The runner never sets it.
  const api = ctx.gh?.ghApi || ghApi;

  const repos = (ctx.cfg.repos || []).filter((r) => r.enabled !== false);
  if (repos.length === 0) throw new Error("github-issues has no `repos` configured");

  const days = ctx.cfg.windowDays ?? 8;
  const since = sinceDate(ctx.now, days);
  const cap = ctx.cfg.maxPerRepo ?? 5;
  const perPage = ctx.cfg.perPage ?? 30;
  const maxBodyChars = ctx.cfg.maxBodyChars ?? 2000;
  const t = ctx.cfg.thresholds || {};

  const qualifiers = [
    t.minReactions ? `reactions:>=${t.minReactions}` : null,
    t.minComments ? `comments:>=${t.minComments}` : null,
  ].filter(Boolean);
  if (qualifiers.length === 0) throw new Error("github-issues needs at least one threshold configured");

  const collected = [];
  const notes = [];
  const failures = [];
  let seenCount = 0;

  for (const entry of repos) {
    const repo = entry.repo;
    const byNumber = new Map();
    let repoFailed = 0;

    for (const qualifier of qualifiers) {
      try {
        const res = await api("search/issues", {
          params: {
            q: buildQuery(repo, since, qualifier),
            sort: "reactions",
            order: "desc",
            per_page: String(perPage),
          },
          timeoutMs: ctx.cfg.timeoutMs ?? 60000,
        });
        for (const it of res.items || []) {
          // A pull request is an issue as far as this endpoint is concerned.
          if (it.pull_request) continue;
          byNumber.set(it.number, it);
        }
      } catch (err) {
        repoFailed += 1;
        failures.push(`${repo} ${qualifier} (${err instanceof GhError ? err.kind : "error"}: ${err.message})`);
      }
    }

    if (repoFailed === qualifiers.length) continue;

    const merged = [...byNumber.values()]
      .map((it) => ({ it, metrics: { reactions: it.reactions?.total_count ?? 0, comments: it.comments ?? 0 } }))
      .sort((a, b) => b.metrics.reactions - a.metrics.reactions || b.metrics.comments - a.metrics.comments);

    seenCount += merged.length;

    const { kept, dropped } = capPerGroup(merged, () => repo, cap);
    if (dropped > 0) notes.push(`${repo}: ${dropped} over the cap of ${cap}`);

    for (const { it, metrics } of kept) {
      collected.push({
        key: `gh-issue:${repo}#${it.number}`,
        title: `${repo}#${it.number}: ${it.title}`,
        url: it.html_url,
        published: it.created_at || null,
        text: [
          describeTraction(metrics),
          `State: ${it.state}${it.state === "closed" && it.closed_at ? ` (closed ${it.closed_at.slice(0, 10)})` : ""}`,
          (it.labels || []).length ? `Labels: ${it.labels.map((l) => l.name).join(", ")}` : null,
          clip(it.body, maxBodyChars) || "(no description)",
        ]
          .filter(Boolean)
          .join("\n"),
        area: entry.area || area,
        brief: entry.brief || brief,
      });
    }
  }

  // Every repo dead usually means gh itself is broken (no token, rate limited),
  // which is a source failure, not a quiet week.
  if (failures.length >= repos.length * qualifiers.length) {
    throw new Error(`every issue search failed — ${failures.slice(0, 3).join(" | ")}`);
  }
  for (const f of failures) notes.push(`FAILED ${f}`);

  return { items: collected, seenCount, notes };
}
