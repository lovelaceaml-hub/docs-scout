import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copyBriefsToDrive, defaultDriveFolder, driveAvailable, findPython, markdownToDocx } from "../writer/lib/driveCopy.mjs";
import { commitAndPush, githubSlug } from "../writer/lib/gitCommit.mjs";

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-delivery-test-"));
}

/** Stand-in for child_process.execFile: records the call, answers however the test says. */
function fakeExec(answers = []) {
  const calls = [];
  let i = 0;
  const impl = (cmd, args, opts, cb) => {
    calls.push({ cmd, args, opts });
    const answer = answers[i] || {};
    i += 1;
    setImmediate(() => cb(answer.error || null, answer.stdout || "", answer.stderr || ""));
  };
  impl.calls = calls;
  return impl;
}

// --- Word copies into Drive ---------------------------------------------------

test("an unmounted Drive folder skips the Word copies instead of writing to the internal disk", async () => {
  const notes = [];
  const result = await copyBriefsToDrive({
    briefs: [{ id: "ai-tools", title: "AI Tools Brief", markdownFile: "/tmp/x.md" }],
    folder: "/nowhere/at/all/Docs Scout",
    datePrefix: "2026-08-02",
    log: (m) => notes.push(m),
  });
  assert.equal(result.available, false);
  assert.equal(result.results.length, 0);
  assert.match(notes.join(" "), /the markdown still shipped/);
});

test("driveAvailable checks the PARENT, because an unmounted path just looks empty", () => {
  const dir = tmpDir();
  assert.equal(driveAvailable(path.join(dir, "Docs Scout")), true, "the parent exists, so the folder may be created");
  assert.equal(driveAvailable(path.join(dir, "not-mounted", "Docs Scout")), false);
});

test("fallback Drive folder points to Automation/Docs Scout", () => {
  const savedHome = process.env.HOME;
  const home = tmpDir();
  try {
    process.env.HOME = home;
    fs.mkdirSync(path.join(home, "Library", "CloudStorage", "GoogleDrive-someone@example.com"), { recursive: true });
    assert.match(defaultDriveFolder(), /My Drive[\\/]Automation[\\/]Docs Scout$/);
  } finally {
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
  }
});

test("each brief becomes one dated Word file named after the brief", async () => {
  const dir = tmpDir();
  const folder = path.join(dir, "Docs Scout");
  const md = path.join(dir, "brief.md");
  fs.writeFileSync(md, "# x", "utf8");
  const exec = fakeExec([{}, {}]);

  const result = await copyBriefsToDrive({
    briefs: [
      { id: "ai-tools", title: "AI Tools Brief", markdownFile: md },
      { id: "ai-news", title: "AI News Brief", markdownFile: md },
    ],
    folder,
    datePrefix: "2026-08-02",
    pythonBin: "/usr/bin/true",
    execImpl: exec,
  });

  assert.equal(result.available, true);
  assert.deepEqual(result.results.map((r) => r.ok), [true, true]);
  assert.match(exec.calls[0].args[2], /2026-08-02 AI Tools Brief\.docx$/);
  assert.match(exec.calls[1].args[2], /2026-08-02 AI News Brief\.docx$/);
});

test("a python that fails is reported per brief, and the run carries on", async () => {
  const dir = tmpDir();
  const md = path.join(dir, "brief.md");
  fs.writeFileSync(md, "# x", "utf8");
  const exec = fakeExec([{ error: new Error("exit 1"), stderr: "ModuleNotFoundError: No module named 'docx'" }, {}]);

  const result = await copyBriefsToDrive({
    briefs: [
      { id: "ai-tools", title: "AI Tools Brief", markdownFile: md },
      { id: "ai-news", title: "AI News Brief", markdownFile: md },
    ],
    folder: path.join(dir, "Docs Scout"),
    datePrefix: "2026-08-02",
    pythonBin: "/usr/bin/true",
    execImpl: exec,
  });

  assert.equal(result.results[0].ok, false);
  assert.match(result.results[0].error, /No module named 'docx'/);
  assert.equal(result.results[1].ok, true);
});

test("no python at all is a plain answer, not a thrown error", async () => {
  const res = await markdownToDocx({ markdownFile: "/tmp/x.md", docxFile: "/tmp/x.docx", pythonBin: null, converter: "/tmp/c.py" });
  // findPython() may legitimately succeed on this Mac; either way it must not throw.
  assert.equal(typeof res.ok, "boolean");
  assert.equal(findPython(["/definitely/not/here"]), null);
});

// --- committing the briefs ----------------------------------------------------

test("only the named paths are staged — never the whole working tree", async () => {
  const exec = fakeExec([{}, { stdout: "digests/2026-08-02-ai-tools.md\n" }, {}, {}]);
  const result = await commitAndPush({ cwd: "/repo", paths: ["digests"], message: "Weekly briefs", execImpl: exec });
  assert.deepEqual(exec.calls[0].args, ["add", "--", "digests"]);
  assert.equal(exec.calls.some((c) => c.args.includes("-A")), false);
  assert.equal(result.committed, true);
  assert.equal(result.pushed, true);
});

test("nothing changed means no commit at all", async () => {
  const exec = fakeExec([{}, { stdout: "  \n" }]);
  const result = await commitAndPush({ cwd: "/repo", paths: ["digests"], message: "m", execImpl: exec });
  assert.equal(result.nothingToCommit, true);
  assert.equal(result.committed, false);
  assert.equal(exec.calls.length, 2, "it never reached commit or push");
});

test("a failed push leaves the commit in place and says so", async () => {
  const exec = fakeExec([{}, { stdout: "digests/x.md\n" }, {}, { error: new Error("exit 128"), stderr: "could not read Username" }]);
  const result = await commitAndPush({ cwd: "/repo", paths: ["digests"], message: "m", execImpl: exec });
  assert.equal(result.committed, true);
  assert.equal(result.pushed, false);
  assert.match(result.error, /could not read Username/);
});

test("git is never allowed to sit waiting for a password", async () => {
  const exec = fakeExec([{}, { stdout: "" }]);
  await commitAndPush({ cwd: "/repo", paths: ["digests"], message: "m", execImpl: exec });
  assert.equal(exec.calls[0].opts.env.GIT_TERMINAL_PROMPT, "0");
  assert.ok(exec.calls[0].opts.timeout > 0);
});

test("the commit is limited to the named paths, so anything else staged is left out", async () => {
  const exec = fakeExec([{}, { stdout: "digests/2026-08-02-ai-tools.md\n" }, {}, {}]);
  await commitAndPush({ cwd: "/repo", paths: ["digests"], message: "m", execImpl: exec });
  assert.deepEqual(exec.calls[1].args, ["diff", "--cached", "--name-only", "--", "digests"]);
  assert.deepEqual(exec.calls[2].args, ["commit", "-m", "m", "--", "digests"]);
});

test("the default Drive folder is found from the one GoogleDrive mount, never hard-coded", () => {
  const savedHome = process.env.HOME;
  const home = tmpDir();
  try {
    process.env.HOME = home;
    const cloud = path.join(home, "Library", "CloudStorage");
    assert.equal(defaultDriveFolder(), null, "no CloudStorage folder at all");
    fs.mkdirSync(path.join(cloud, "GoogleDrive-someone@example.com", "My Drive"), { recursive: true });
    assert.equal(defaultDriveFolder(), path.join(cloud, "GoogleDrive-someone@example.com", "My Drive", "Automation", "Docs Scout"));
    fs.mkdirSync(path.join(cloud, "GoogleDrive-other@example.com"), { recursive: true });
    assert.equal(defaultDriveFolder(), null, "two mounts is ambiguous, so no guess");
    assert.equal(driveAvailable(null), false);
  } finally {
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
  }
});

test("with no Drive folder known, the Word copies are skipped without throwing", async () => {
  const notes = [];
  const result = await copyBriefsToDrive({
    briefs: [{ id: "ai-tools", title: "AI Tools Brief", markdownFile: "/tmp/x.md" }],
    folder: null,
    datePrefix: "2026-08-02",
    log: (m) => notes.push(m),
  });
  assert.equal(result.available, false);
  assert.match(notes.join(" "), /the markdown still shipped/);
});

// --- the archive remote check before committing ----------------------------------

test("githubSlug reads https, credentialed https and ssh remotes to owner/repo", () => {
  assert.equal(githubSlug("https://github.com/Owner/Repo.git\n"), "owner/repo");
  assert.equal(githubSlug("https://github.com/owner/repo/"), "owner/repo");
  assert.equal(githubSlug("https://x-access-token:s3cret@github.com/owner/repo.git"), "owner/repo");
  assert.equal(githubSlug("git@github.com:owner/repo.git"), "owner/repo");
  assert.equal(githubSlug("https://github.com.evil.example/owner/repo"), null);
  assert.equal(githubSlug("https://example.com/github.com/owner/repo"), null);
  assert.equal(githubSlug(""), null);
});

test("a matching https origin (with .git) lets the commit go ahead", async () => {
  const exec = fakeExec([{ stdout: "https://github.com/Lovelace/Docs-Archive.git\n" }, {}, { stdout: "x.md\n" }, {}]);
  const result = await commitAndPush({ cwd: "/repo", paths: ["digests"], message: "m", push: false, expectRemote: "lovelace/docs-archive", execImpl: exec });
  assert.deepEqual(exec.calls[0].args, ["remote", "get-url", "origin"]);
  assert.deepEqual(exec.calls[1].args, ["add", "--", "digests"]);
  assert.equal(result.error, null);
  assert.equal(result.committed, true);
});

test("a matching ssh origin, and a credentialed https origin, both match", async () => {
  const ssh = fakeExec([{ stdout: "git@github.com:lovelace/docs-archive.git\n" }, {}, { stdout: "x.md\n" }, {}]);
  const sshResult = await commitAndPush({ cwd: "/repo", paths: ["digests"], message: "m", push: false, expectRemote: "lovelace/docs-archive", execImpl: ssh });
  assert.equal(sshResult.committed, true);

  const creds = fakeExec([{ stdout: "https://x-access-token:s3cret@github.com/lovelace/docs-archive\n" }, {}, { stdout: "x.md\n" }, {}]);
  const credsResult = await commitAndPush({ cwd: "/repo", paths: ["digests"], message: "m", push: false, expectRemote: "lovelace/docs-archive", execImpl: creds });
  assert.equal(credsResult.error, null);
  assert.equal(credsResult.committed, true);
});

test("a remote for a different repo is refused before anything is added or committed", async () => {
  const exec = fakeExec([{ stdout: "https://x-access-token:s3cret@github.com/someone/other-repo.git\n" }]);
  const result = await commitAndPush({ cwd: "/repo", paths: ["digests"], message: "m", expectRemote: "lovelace/docs-archive", execImpl: exec });
  assert.match(result.error, /^archive remote check failed: /);
  assert.match(result.error, /does not match the expected repo lovelace\/docs-archive/);
  assert.equal(result.committed, false);
  assert.equal(exec.calls.length, 1, "only the remote was read");
  assert.equal(exec.calls.some((c) => c.args.includes("add") || c.args.includes("commit")), false);
  assert.equal(result.error.includes("s3cret"), false);
  assert.equal(result.error.includes("https://"), false);
});

test("an origin that cannot be read is refused without adding anything", async () => {
  const exec = fakeExec([{ error: new Error("exit 2"), stderr: "error: No such remote 'origin'" }]);
  const result = await commitAndPush({ cwd: "/repo", paths: ["digests"], message: "m", expectRemote: "lovelace/docs-archive", execImpl: exec });
  assert.match(result.error, /^archive remote check failed: could not read the origin remote/);
  assert.equal(exec.calls.length, 1);
});

test("with no expectRemote there is no remote check at all", async () => {
  const exec = fakeExec([{}, { stdout: "" }]);
  await commitAndPush({ cwd: "/repo", paths: ["digests"], message: "m", execImpl: exec });
  assert.deepEqual(exec.calls[0].args, ["add", "--", "digests"]);
  assert.equal(exec.calls.some((c) => c.args.includes("get-url")), false);
});

test("githubSlug also reads ssh host aliases, ports, other ssh users and git://", () => {
  assert.equal(githubSlug("git@github.com-work:Owner/Repo.git"), "owner/repo");
  assert.equal(githubSlug("ssh://git@github.com:22/owner/repo.git"), "owner/repo");
  assert.equal(githubSlug("ssh://git@ssh.github.com:443/owner/repo.git"), "owner/repo");
  assert.equal(githubSlug("org-1@github.com:o/r.git"), "o/r");
  assert.equal(githubSlug("git://github.com/o/r.git"), "o/r");
  assert.equal(githubSlug("https://user:p@ss@github.com/o/r.git"), "o/r");
  assert.equal(githubSlug("https://gitlab.com/o/r.git"), null);
  assert.equal(githubSlug("https://github.com.evil.example/o/r.git"), null);
  assert.equal(githubSlug("https://github.com-evil.example/o/r.git"), null);
  assert.equal(githubSlug("ssh://git@github.com-evil.example/o/r.git"), null);
});
