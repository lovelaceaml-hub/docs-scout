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
 * Stage the given paths, commit if anything changed, push.
 *
 * @param {object} input
 * @param {string} input.cwd
 * @param {string[]} input.paths     repo-relative, staged individually and committed alone
 * @param {string} input.message
 * @param {boolean} [input.push]
 * @returns {Promise<{committed:boolean, pushed:boolean, nothingToCommit:boolean, error:string|null}>}
 */
export async function commitAndPush({
  cwd,
  paths,
  message,
  push = true,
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
