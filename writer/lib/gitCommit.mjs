/**
 * Committing Sunday's briefs, from a job nobody is watching.
 *
 * The briefs and (from Section 8) the guides are the committed deliverable —
 * git history is what makes "the guide was rewritten in place" recoverable and
 * what lets Anthony see what last month's brief said. So the weekly job has to
 * commit and push on its own.
 *
 * Three rules make that safe to run unattended:
 *   - only named paths are staged, NEVER `git add -A`. A scheduled job must not
 *     hoover up whatever else happens to be in the working tree.
 *   - GIT_TERMINAL_PROMPT=0 and a timeout, so a credential problem fails in
 *     seconds with a readable message instead of hanging until launchd gives up.
 *   - nothing here throws. A failed push means the files are still on disk and
 *     still in Drive; the run reports it and carries on.
 *   - a push rejected because the remote moved is rebased once and retried;
 *     a conflict aborts the rebase and is reported, never forced.
 */
import { execFile as execFileCb } from "node:child_process";

const GIT = process.env.DOCS_SCOUT_GIT || "/usr/bin/git";

function execFileP(execImpl, cmd, args, opts) {
  return new Promise((resolve) => {
    try {
      execImpl(cmd, args, opts, (error, stdout, stderr) => {
        resolve({ error, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      });
    } catch (error) {
      resolve({ error, stdout: "", stderr: String(error?.message || error) });
    }
  });
}

/**
 * "owner/repo" for a GitHub remote, or null if it is not one. Accepts https
 * (with or without .git, with or without credentials in the URL) and ssh
 * (git@github.com:owner/repo.git) forms. The result is lower case, so compare
 * case-insensitively. Credentials are never part of the result.
 */
export function githubSlug(remote) {
  const text = String(remote ?? "").trim();
  // URL forms name the real host (github.com or ssh.github.com, optional port).
  // Only the scp-like ssh form (user@host:owner/repo) may use an ssh config
  // alias such as github.com-work, because that name never reaches DNS.
  const patterns = [
    /^(?:https?|git|ssh):\/\/(?:[^/]*@)?(?:ssh\.)?github\.com(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i,
    /^(?:[\w.-]+@)?(?:ssh\.)?github\.com(?:-[\w.-]+)?:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i,
  ];
  const m = patterns.map((re) => text.match(re)).find(Boolean);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/**
 * Stage the given paths, commit if anything changed, push.
 *
 * @param {object} input
 * @param {string} input.cwd
 * @param {string[]} input.paths     repo-relative, staged individually and committed alone
 * @param {string} input.message
 * @param {boolean} [input.push]
 * @param {string|null} [input.expectRemote]  "owner/repo"; when set, origin must match it before anything is added
 * @returns {Promise<{committed:boolean, pushed:boolean, nothingToCommit:boolean, error:string|null}>}
 */
export async function commitAndPush({
  cwd,
  paths,
  message,
  push = true,
  expectRemote = null,
  git = GIT,
  execImpl = execFileCb,
  log = () => {},
}) {
  const opts = {
    cwd,
    timeout: 120000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "/usr/bin/true" },
  };
  const result = { committed: false, pushed: false, nothingToCommit: false, error: null };

  // Check the folder really is the expected checkout before touching its index.
  // Messages never include the remote URL, since it may carry credentials.
  if (expectRemote !== null && expectRemote !== undefined) {
    const wanted = String(expectRemote).trim().toLowerCase();
    const origin = await execFileP(execImpl, git, ["remote", "get-url", "origin"], opts);
    if (origin.error) {
      result.error = "archive remote check failed: could not read the origin remote, nothing was added or committed";
      log(`commit: ${result.error}`);
      return result;
    }
    if (!wanted || githubSlug(origin.stdout) !== wanted) {
      result.error = `archive remote check failed: the remote does not match the expected repo ${wanted || "(none given)"}, nothing was added or committed`;
      log(`commit: ${result.error}`);
      return result;
    }
  }

  const add = await execFileP(execImpl, git, ["add", "--", ...paths], opts);
  if (add.error) {
    result.error = `git add failed: ${String(add.stderr || add.error.message).trim().slice(0, 300)}`;
    log(`commit: ${result.error}`);
    return result;
  }

  // Limit both the check and the commit to the named paths. A bare `git commit`
  // would also commit anything another process had already staged.
  const staged = await execFileP(execImpl, git, ["diff", "--cached", "--name-only", "--", ...paths], opts);
  if (!staged.stdout.trim()) {
    result.nothingToCommit = true;
    log("commit: nothing changed — no commit made");
    return result;
  }

  const commit = await execFileP(execImpl, git, ["commit", "-m", message, "--", ...paths], opts);
  if (commit.error) {
    result.error = `git commit failed: ${String(commit.stderr || commit.stdout || commit.error.message).trim().slice(0, 300)}`;
    log(`commit: ${result.error}`);
    return result;
  }
  result.committed = true;
  log(`commit: ${staged.stdout.trim().split("\n").length} file(s) committed`);

  if (!push) return result;

  let pushed = await execFileP(execImpl, git, ["push"], opts);
  if (pushed.error && /rejected|fetch first|non-fast-forward/i.test(pushed.stderr)) {
    // Someone else pushed first (during the cloud parallel week the Mac and
    // GitHub Actions both push to main, to different folders). Rebase onto
    // theirs once and try again; a conflict is aborted, never forced.
    log("commit: push was rejected: rebasing onto the remote once and retrying");
    const pulled = await execFileP(execImpl, git, ["pull", "--rebase", "--autostash"], opts);
    if (pulled.error) {
      await execFileP(execImpl, git, ["rebase", "--abort"], opts);
      result.error = `git pull --rebase failed: ${String(pulled.stderr || pulled.error.message).trim().slice(0, 300)}`;
      log(`commit: ${result.error} (rebase aborted; the briefs are committed locally and still on disk)`);
      return result;
    }
    pushed = await execFileP(execImpl, git, ["push"], opts);
  }
  if (pushed.error) {
    result.error = `git push failed: ${String(pushed.stderr || pushed.error.message).trim().slice(0, 300)}`;
    log(`commit: ${result.error} — the briefs are committed locally and still on disk`);
    return result;
  }
  result.pushed = true;
  log("commit: pushed");
  return result;
}
