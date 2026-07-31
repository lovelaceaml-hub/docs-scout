import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFeed, toIso } from "../collector/lib/feeds.mjs";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const read = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");

test("Atom with xhtml content: full body, link, id and date", () => {
  const { feedTitle, items } = parseFeed(read("atom-xhtml.xml"));
  assert.equal(feedTitle, "Vercel News");
  assert.equal(items.length, 2);

  const first = items[0];
  assert.equal(first.key, "https://vercel.com/changelog/server-timing-header");
  assert.equal(first.title, "Server-Timing response headers will pass through to the client");
  assert.equal(first.url, "https://vercel.com/changelog/server-timing-header");
  assert.equal(first.published, "2026-07-30T12:00:00.000Z");
  assert.match(first.text, /On August 10, 2026, Vercel's CDN will stop stripping/);
  assert.match(first.text, /- First point/, "list structure must survive");
  assert.doesNotMatch(first.text, /<p>|<div/, "no tags may reach the fact sheet");
});

test("the feed title is never mistaken for the first item's title", () => {
  const { feedTitle, items } = parseFeed(read("atom-xhtml.xml"));
  assert.notEqual(feedTitle, items[0].title);
});

test("RSS with content:encoded keeps raw markdown", () => {
  const xml = `<rss><channel><title>Changelog</title>
    <item>
      <title>A release</title>
      <link>https://example.com/a</link>
      <guid>https://example.com/a</guid>
      <pubDate>Thu, 30 Jul 2026 00:00:00 GMT</pubDate>
      <description>A one-line blurb.</description>
      <content:encoded># A release

Body with a &apos;quote&apos; and a **bold** word.</content:encoded>
    </item>
  </channel></rss>`;
  const { items } = parseFeed(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0].bodyFormat, "markdown");
  assert.match(items[0].text, /^# A release/);
  assert.match(items[0].text, /a 'quote'/);
  assert.match(items[0].text, /\*\*bold\*\*/, "markdown must not be stripped as if it were html");
  assert.equal(items[0].published, "2026-07-30T00:00:00.000Z");
});

test("RSS with only a title and link yields empty text, not a fabricated one", () => {
  const xml = `<rss><channel><title>C</title>
    <item>
      <guid isPermaLink="true">https://supabase.com/changelog/x</guid>
      <title>Fixed a thing</title>
      <link>https://supabase.com/changelog/x</link>
      <pubDate>Wed, 29 Jul 2026 00:00:00 +0000</pubDate>
    </item>
  </channel></rss>`;
  const { items } = parseFeed(xml);
  assert.equal(items[0].text, "");
  assert.equal(items[0].url, "https://supabase.com/changelog/x");
});

test("Atom link picking prefers rel=alternate over rel=self", () => {
  const xml = `<feed><entry>
    <title>t</title>
    <link rel="self" href="https://example.com/self"/>
    <link rel="alternate" href="https://example.com/real"/>
  </entry></feed>`;
  assert.equal(parseFeed(xml).items[0].url, "https://example.com/real");
});

test("toIso normalises both feed date styles and refuses nonsense", () => {
  assert.equal(toIso("Thu, 30 Jul 2026 00:00:00 GMT"), "2026-07-30T00:00:00.000Z");
  assert.equal(toIso("2026-07-30T12:00:00.000Z"), "2026-07-30T12:00:00.000Z");
  assert.equal(toIso("July 24, 2026"), new Date("July 24, 2026").toISOString());
  assert.equal(toIso("not a date"), null);
  assert.equal(toIso(null), null);
});
