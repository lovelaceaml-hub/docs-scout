import test from "node:test";
import assert from "node:assert/strict";
import { renderFactSheet, renderFactSheetHtml } from "../collector/lib/factsheet.mjs";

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

// ---------------------------------------------------- the readable html view

test("the html view shows every fact the text sheet does", () => {
  const facts = [fact(), fact({ title: "Second" }), fact({ title: "Third" })];
  const html = renderFactSheetHtml({ facts });
  assert.equal((html.match(/class="fact"/g) || []).length, 3);
  assert.match(html, /Third/);
  assert.match(html, /<strong>3<\/strong> new items/);
});

test("the html view is self-contained — nothing loads from the network", () => {
  const html = renderFactSheetHtml({ facts: [fact()] });
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<link/i);
  assert.doesNotMatch(html, /<img/i);
  assert.doesNotMatch(html, /@import|url\(/i);
});

test("feed content cannot inject markup into the page", () => {
  const html = renderFactSheetHtml({
    facts: [fact({ title: `<script>alert(1)</script>`, text: `<img src=x onerror=alert(2)>` })],
  });
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test("only http and https links become clickable", () => {
  const bad = renderFactSheetHtml({ facts: [fact({ url: "javascript:alert(1)" })] });
  assert.doesNotMatch(bad, /href="javascript:/);
  assert.doesNotMatch(bad, /<a href=/);

  const good = renderFactSheetHtml({ facts: [fact({ url: "https://vercel.com/x" })] });
  assert.match(good, /<a href="https:\/\/vercel\.com\/x">/);
});

test("an empty html view says so rather than looking broken", () => {
  const html = renderFactSheetHtml({ facts: [], sources: [] });
  assert.match(html, /Nothing new since the last check/);
});

test("the html view names failed sources", () => {
  const html = renderFactSheetHtml({
    facts: [],
    sources: [{ id: "supabase-changelog", status: "failed", newCount: 0, seenCount: 0 }],
    failures: [{ id: "supabase-changelog", kind: "format", message: "200 with text/html" }],
  });
  assert.match(html, /Sources that failed/);
  assert.match(html, /supabase-changelog/);
  assert.match(html, /200 with text\/html/);
});
