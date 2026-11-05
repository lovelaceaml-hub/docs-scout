/**
 * The `docs/` folder inside the openai/codex repository.
 *
 * Fifteen markdown files that get edited in the repo days or weeks before
 * anything shows up on developers.openai.com. Watching the folder is how a
 * change to how `codex exec` sandboxes things reaches Anthony before it reaches
 * the published docs.
 *
 * The whole diff runs on git blob shas from the contents API — one call lists
 * every file with its sha, and only a file whose sha moved is downloaded. An
 * unchanged folder therefore costs exactly one request and produces nothing.
 *
 * A blob sha is content-addressed, so it changes when and only when the bytes
 * change: no ETag guessing, no last-modified lies, no churn.
 *
 * This is OpenAI's own writing, so `tier` is official — but the source is
 * weekly-only, and MAJOR alerts are decided on the daily run, so nothing here
 * can page Anthony about an unreleased doc edit.
 */
import { ghApi, GhError } from "../lib/gh.mjs";
import { clip as clipText } from "../lib/text.mjs";

export const id = "codex-docs-dir";
export const title = "openai/codex docs/";
export const area = "codex";
export const brief = "ai-tools";
export const tier = "official";
export const modes = ["weekly"];

const TRUNCATED = "\n…(truncated)";

function clip(text, max) {
  return clipText(String(text ?? "").trim(), max, TRUNCATED);
}

export async function collect(ctx) {
  // Test seam — see github-issues.mjs. The runner never supplies ctx.gh.
  const api = ctx.gh?.ghApi || ghApi;

  const repo = ctx.cfg.repo || "openai/codex";
  const dir = ctx.cfg.path || "docs";
  const maxFiles = ctx.cfg.maxFilesPerRun ?? 8;
  const maxBodyChars = ctx.cfg.maxBodyChars ?? 6000;

  let listing;
  try {
    listing = await api(`repos/${repo}/contents/${dir}`, { timeoutMs: ctx.cfg.timeoutMs ?? 60000 });
  } catch (err) {
    throw new GhError(`could not list ${repo}/${dir}: ${err.message}`, err.kind || "exec");
  }
  if (!Array.isArray(listing)) {
    throw new Error(`${repo}/${dir} is not a directory`);
  }

  const files = listing.filter((f) => f.type === "file" && /\.mdx?$/i.test(f.name));
  const seenCount = files.length;

  const known = ctx.state.shas || {};
  const nextShas = {};
  const seeded = Boolean(ctx.state.seeded);

  const changed = [];
  for (const f of files) {
    nextShas[f.path] = f.sha;
    if (known[f.path] !== f.sha) changed.push({ file: f, isNew: !(f.path in known) });
  }

  const removed = Object.keys(known).filter((p) => !(p in nextShas));

  const notes = [];
  const items = [];

  if (!seeded) {
    ctx.state.shas = nextShas;
    ctx.state.seeded = true;
    return { items: [], seenCount, notes: [`first look — ${files.length} file(s) recorded silently`] };
  }

  if (removed.length > 0) notes.push(`removed: ${removed.map((p) => p.split("/").pop()).join(", ")}`);

  // A file that is not read this run keeps the sha it had before (or stays
  // unknown if it is new), so the next run still sees it as changed.
  const keepOld = (file) => {
    if (file.path in known) nextShas[file.path] = known[file.path];
    else delete nextShas[file.path];
  };

  const budget = changed.slice(0, maxFiles);
  if (changed.length > budget.length) notes.push(`${changed.length - budget.length} more changed file(s) next run`);
  for (const { file } of changed.slice(maxFiles)) keepOld(file);

  for (const { file, isNew } of budget) {
    let body = "";
    try {
      const blob = await api(`repos/${repo}/contents/${file.path}`, { timeoutMs: ctx.cfg.timeoutMs ?? 60000 });
      if (blob.encoding === "base64" && typeof blob.content === "string") {
        body = Buffer.from(blob.content, "base64").toString("utf8");
      }
    } catch (err) {
      // One unreadable file must not cost the others, and its new sha is NOT
      // recorded, so the next run tries again instead of losing the change.
      notes.push(`FAILED ${file.name} (${err instanceof GhError ? err.kind : "error"})`);
      keepOld(file);
      continue;
    }

    items.push({
      // The sha is in the key on purpose: a second edit to the same file is a
      // second fact, which is what a docs watcher is for.
      key: `codex-docs:${file.path}@${file.sha.slice(0, 12)}`,
      title: `${repo} ${file.path} — ${isNew ? "new file" : "changed"}`,
      url: file.html_url || `https://github.com/${repo}/blob/main/${file.path}`,
      published: null,
      text: clip(body, maxBodyChars) || "(empty file)",
    });
  }

  ctx.state.shas = nextShas;
  return { items, seenCount, notes };
}
