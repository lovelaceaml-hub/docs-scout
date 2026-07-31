import test from "node:test";
import assert from "node:assert/strict";
import { renderFactSheet } from "../collector/lib/factsheet.mjs";

const fact = (over = {}) => ({
  source: "vercel-changelog",
  brief: "web-stack",
  area: "vercel",
  tier: "official",
  title: "A change happened",
  url: "https://vercel.com/changelog/a",
  published: "2026-07-30T12:00:00.000Z",
  text: "The body of the change.",
  ...over,
});

test("facts are numbered from 1 so a brief can cite them", () => {
  const sheet = renderFactSheet({ facts: [fact(), fact({ title: "Another" })] });
  assert.match(sheet, /\[1\] brief=web-stack {2}area=vercel/);
  assert.match(sheet, /\[2\] brief=web-stack/);
  assert.ok(!sheet.includes("[0]"));
  assert.ok(!sheet.includes("[3]"));
});

test("a fact carries its date, url and body", () => {
  const sheet = renderFactSheet({ facts: [fact()] });
  assert.match(sheet, /date=2026-07-30/);
  assert.match(sheet, /url=https:\/\/vercel\.com\/changelog\/a/);
  assert.match(sheet, /The body of the change\./);
});

test("an empty run says so plainly rather than looking broken", () => {
  const sheet = renderFactSheet({ facts: [], mode: "daily" });
  assert.match(sheet, /new facts: 0/);
  assert.match(sheet, /\(none — nothing new since the last run\)/);
});

test("a source with no body is described honestly, never blank", () => {
  const sheet = renderFactSheet({ facts: [fact({ text: "" })] });
  assert.match(sheet, /text: \(none — the source gave a title and link only\)/);
});

test("long bodies are truncated with the url still available", () => {
  const sheet = renderFactSheet({ facts: [fact({ text: "x".repeat(500) })], maxBodyChars: 100 });
  assert.match(sheet, /truncated at 100 characters/);
  assert.ok(sheet.length < 2000);
});

test("failures are listed, not swallowed", () => {
  const sheet = renderFactSheet({
    facts: [],
    sources: [{ id: "supabase-changelog", status: "failed", newCount: 0, seenCount: 0 }],
    failures: [{ id: "supabase-changelog", kind: "format", message: "200 with text/html" }],
  });
  assert.match(sheet, /=== SOURCES THAT FAILED ===/);
  assert.match(sheet, /supabase-changelog\s+format\s+200 with text\/html/);
});

test("no failures reads as (none), so silence is unambiguous", () => {
  const sheet = renderFactSheet({ facts: [fact()], failures: [] });
  assert.match(sheet, /=== SOURCES THAT FAILED ===\n\(none\)/);
});

test("the header counts sources by outcome", () => {
  const sheet = renderFactSheet({
    facts: [fact()],
    sources: [
      { id: "a", status: "ok", newCount: 1, seenCount: 10 },
      { id: "b", status: "unchanged", newCount: 0, seenCount: 0 },
      { id: "c", status: "failed", newCount: 0, seenCount: 0 },
    ],
    failures: [{ id: "c", kind: "network", message: "timeout" }],
  });
  assert.match(sheet, /sources: 3 run — 1 with new items, 1 unchanged, 1 failed/);
});

test("multi-line bodies keep their structure, indented", () => {
  const sheet = renderFactSheet({ facts: [fact({ text: "# Heading\n\n- one\n- two" })] });
  assert.match(sheet, /\n {6}# Heading\n/);
  assert.match(sheet, /\n {6}- one\n {6}- two/);
});
