import test from "node:test";
import assert from "node:assert/strict";
import { tagBlocks, firstText, decodeEntities, textOf } from "../collector/lib/xml.mjs";

test("tagBlocks finds every block and its attributes", () => {
  const blocks = tagBlocks(`<a x="1">one</a><a x="2">two</a>`, "a");
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].attrs.x, "1");
  assert.equal(blocks[0].inner, "one");
  assert.equal(blocks[1].inner, "two");
});

test("tagBlocks is nesting-aware for the same tag name", () => {
  const blocks = tagBlocks(`<div>outer <div>inner</div> tail</div>`, "div");
  assert.equal(blocks.length, 1, "the inner div must not be reported as a sibling");
  assert.equal(blocks[0].inner, "outer <div>inner</div> tail");
});

test("tagBlocks handles self-closing tags", () => {
  const blocks = tagBlocks(`<link href="a"/><link href="b" rel="self"/>`, "link");
  assert.equal(blocks.length, 2);
  assert.equal(blocks[1].attrs.rel, "self");
  assert.equal(blocks[0].inner, "");
});

test("tagBlocks does not match a tag whose name merely starts the same", () => {
  const blocks = tagBlocks(`<content:encoded>x</content:encoded><content>y</content>`, "content");
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].inner, "y");
});

test("tagBlocks survives an unclosed tag instead of dropping the item", () => {
  const blocks = tagBlocks(`<p>text that never closes`, "p");
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].inner, "text that never closes");
});

test("decodeEntities handles named, numeric and hex forms", () => {
  assert.equal(decodeEntities("a &amp; b"), "a & b");
  assert.equal(decodeEntities("Vercel&#39;s CDN"), "Vercel's CDN");
  assert.equal(decodeEntities("&#x27;quoted&#x27;"), "'quoted'");
  assert.equal(decodeEntities("&unknownentity;"), "&unknownentity;");
});

test("decodeEntities unwraps double-encoded feed text", () => {
  assert.equal(decodeEntities("&amp;lt;b&amp;gt;"), "<b>");
});

test("textOf leaves CDATA content untouched", () => {
  assert.equal(textOf("<![CDATA[a & b <tag>]]>"), "a & b <tag>");
});

test("firstText reads the first matching tag only", () => {
  assert.equal(firstText("<t>one</t><t>two</t>", "t"), "one");
  assert.equal(firstText("<x>one</x>", "t"), null);
});
