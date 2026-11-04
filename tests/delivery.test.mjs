import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copyBriefsToDrive, defaultDriveFolder, driveAvailable, findPython, markdownToDocx } from "../writer/lib/driveCopy.mjs";
import { commitAndPush } from "../writer/lib/gitCommit.mjs";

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
