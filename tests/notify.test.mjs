import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readNtfyConfig, desktopBanner, ntfyPush, notify, appendHeartbeat } from "../notify.mjs";

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "docs-scout-notify-test-"));
}

function writeRoomConfig(dir, ntfy) {
  const file = path.join(dir, "config.json");
  fs.writeFileSync(file, JSON.stringify({ ntfy }), "utf8");
  return file;
}

function fakeExec({ ok = true, stdout = "200", errorMessage = "boom" } = {}) {
  const calls = [];
  const exec = (cmd, args, options, cb) => {
    calls.push({ cmd, args });
    if (ok) cb(null, stdout, "");
    else cb(new Error(errorMessage), "", errorMessage);
  };
  exec.calls = calls;
  return exec;
}

test("readNtfyConfig reads the ntfy block from The Room's config", () => {
  const dir = tmpdir();
  const file = writeRoomConfig(dir, { enabled: true, topic: "secret-topic", server: "https://ntfy.sh" });
  assert.deepEqual(readNtfyConfig(file), { enabled: true, topic: "secret-topic", server: "https://ntfy.sh" });
});

test("readNtfyConfig degrades to {} when the file is missing, corrupt, or has no ntfy block", () => {
  const dir = tmpdir();
  assert.deepEqual(readNtfyConfig(path.join(dir, "does-not-exist.json")), {});
  const corrupt = path.join(dir, "bad.json");
  fs.writeFileSync(corrupt, "{ not json", "utf8");
  assert.deepEqual(readNtfyConfig(corrupt), {});
  const noNtfy = path.join(dir, "no-ntfy.json");
  fs.writeFileSync(noNtfy, JSON.stringify({ other: 1 }), "utf8");
  assert.deepEqual(readNtfyConfig(noNtfy), {});
});

test("desktopBanner shells out to osascript with the title and a body clipped to 200 chars, and returns true", async () => {
  const exec = fakeExec({ ok: true });
  const ok = await desktopBanner("A Title", "x".repeat(500), { execImpl: exec });
  assert.equal(ok, true);
  assert.equal(exec.calls.length, 1);
  assert.equal(exec.calls[0].cmd, "/usr/bin/osascript");
  const script = exec.calls[0].args[1];
  assert.match(script, /display notification/);
  assert.match(script, /A Title/);
  assert.ok(!script.includes("x".repeat(201)), "body must be clipped to 200 characters");
});

test("desktopBanner returns false, never throws, when osascript fails", async () => {
  const exec = fakeExec({ ok: false });
  const ok = await desktopBanner("T", "b", { execImpl: exec });
  assert.equal(ok, false);
});

test("ntfyPush does nothing and returns false when ntfy is disabled or has no topic", async () => {
  const dir = tmpdir();
  const disabled = writeRoomConfig(dir, { enabled: false, topic: "t" });
  const exec = fakeExec({ ok: true });
  assert.equal(await ntfyPush("T", "b", { roomConfigPath: disabled, execImpl: exec }), false);
  assert.equal(exec.calls.length, 0, "must not shell out to curl when ntfy is off");

  const noTopic = writeRoomConfig(dir, { enabled: true });
  assert.equal(await ntfyPush("T", "b", { roomConfigPath: noTopic, execImpl: exec }), false);
});

test("ntfyPush posts to the configured server/topic via curl --data-raw and reports a 2xx as success", async () => {
  const dir = tmpdir();
  const cfg = writeRoomConfig(dir, { enabled: true, topic: "my-topic", server: "https://ntfy.sh/" });
  const exec = fakeExec({ ok: true, stdout: "200" });
  const result = await ntfyPush("The Title", "The body", { roomConfigPath: cfg, execImpl: exec, priority: "high", tags: "rotating_light" });
  assert.equal(result, true);
  assert.equal(exec.calls.length, 1);
  const { cmd, args } = exec.calls[0];
  assert.equal(cmd, "/usr/bin/curl");
  assert.ok(args.includes("https://ntfy.sh/my-topic"), "trailing slash on server must not become a double slash");
  assert.ok(args.includes("Title: The Title"));
  assert.ok(args.includes("Priority: high"));
  assert.ok(args.includes("Tags: rotating_light"));
  assert.ok(args.includes("--data-raw"));
  assert.ok(args.includes("The body"));
});

test("ntfyPush reports false on a non-2xx status code or a curl error", async () => {
  const dir = tmpdir();
  const cfg = writeRoomConfig(dir, { enabled: true, topic: "t" });
  assert.equal(await ntfyPush("T", "b", { roomConfigPath: cfg, execImpl: fakeExec({ ok: true, stdout: "429" }) }), false);
  assert.equal(await ntfyPush("T", "b", { roomConfigPath: cfg, execImpl: fakeExec({ ok: false }) }), false);
});

test("notify() runs the banner and ntfy legs independently and reports both outcomes", async () => {
  const dir = tmpdir();
  const cfg = writeRoomConfig(dir, { enabled: true, topic: "t" });
  const exec = fakeExec({ ok: true, stdout: "200" });
  const result = await notify({ title: "T\nwith a newline", body: "b", roomConfigPath: cfg, execImpl: exec });
  assert.deepEqual(result, { banner: true, ntfy: true });
  assert.equal(exec.calls.length, 2, "one osascript call and one curl call");
});

test("notify() still reports the banner result when ntfy is disabled", async () => {
  const dir = tmpdir();
  const cfg = writeRoomConfig(dir, { enabled: false });
  const exec = fakeExec({ ok: true });
  const result = await notify({ title: "T", body: "b", roomConfigPath: cfg, execImpl: exec });
  assert.deepEqual(result, { banner: true, ntfy: false });
});

test("appendHeartbeat writes one JSONL line in the shape every other job on this Mac uses", () => {
  const dir = tmpdir();
  const file = path.join(dir, "heartbeats.jsonl");
  const ok = appendHeartbeat({ job: "docs-scout-daily", ok: true, detail: "2 new facts", file, now: new Date(2026, 6, 31, 8, 20, 5) });
  assert.equal(ok, true);
  const line = JSON.parse(fs.readFileSync(file, "utf8").trim());
  assert.equal(line.job, "docs-scout-daily");
  assert.equal(line.ok, true);
  assert.equal(line.detail, "2 new facts");
  assert.equal(line.ts, "2026-07-31 08:20:05");
});

test("appendHeartbeat appends rather than overwriting", () => {
  const dir = tmpdir();
  const file = path.join(dir, "heartbeats.jsonl");
  appendHeartbeat({ job: "j", ok: true, detail: "first", file, now: new Date(2026, 0, 1) });
  appendHeartbeat({ job: "j", ok: false, detail: "second", file, now: new Date(2026, 0, 1) });
  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[1]).detail, "second");
});

test("appendHeartbeat never throws, even when the path cannot be written", () => {
  assert.doesNotThrow(() => {
    const ok = appendHeartbeat({ job: "j", ok: true, detail: "x", file: "/", now: new Date() });
    assert.equal(ok, false);
  });
});
