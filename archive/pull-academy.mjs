/**
 * Pull an academy's course catalogue, and the readable text of each course page,
 * into the same corpus folder as the product's docs.
 *
 * Anthony asked for the academies to be "mined in" to the guides, not merely
 * listed. The honest limit of what can be mined without logging in is: the
 * catalogue, each course's title and blurb, and whatever the course page renders
 * server-side (a syllabus, a chapter list, a description). The lessons
 * themselves are behind an enrolment wall and the videos are Section 10's
 * problem. So a course lands here as one small markdown file — enough for a
 * guide to say what the course covers and why it is worth an evening, and not a
 * word more than the page actually said.
 *
 * Both academies are read the same way (catalogue links → page → title, blurb,
 * readable text) because underneath the branding they are the same shape. The
 * soft-404 guard from the Section 2 watcher comes along: a bad slug on
 * skilljar used to answer 200 wearing the catalogue's own `<title>`, and
 * academy.openai.com still wears its shell's og:title.
 */
import fs from "node:fs";
import path from "node:path";
import { fetchText } from "../collector/lib/http.mjs";
import { catalogLinks, headTitle, metaContent, pageSummary } from "../collector/lib/catalog.mjs";
import { htmlToText } from "../collector/lib/scrape.mjs";
import { contentHash } from "../collector/lib/http.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Course text, with the site furniture that survives readableText() trimmed off. */
export function courseMarkdown({ title, description, body, url }) {
  const lines = [`# ${title}`, "", `Source: ${url}`, ""];
  if (description) {
    lines.push(description, "");
  }
  const text = String(body || "").trim();
  if (text) {
    lines.push("## Page text", "", text);
  }
  return `${lines.join("\n").trim()}\n`;
}

/**
 * @param {object} input
 * @param {object} input.academy   config.archive.corpora[].academy
 * @param {string} input.outDir    the corpus folder; files land in <outDir>/academy/
 * @returns {Promise<{pages: object[], notes: string[], failedUrls: string[], catalogComplete: boolean}>}
 */
export async function pullAcademy({ academy, outDir, http = {}, log = () => {}, fetchImpl = fetchText, force = false }) {
  const dir = path.join(outDir, "academy");
  fs.mkdirSync(dir, { recursive: true });

  const listings = academy.listings || [academy.url];
  const include = new RegExp(academy.include);
  const exclude = academy.exclude ? new RegExp(academy.exclude) : undefined;
  const notes = [];
  const failedUrls = [];
  const found = new Map();
  let listingFailures = 0;
  let shellOgTitle = null;
  let shellTitle = null;

  for (const listing of listings) {
    let res;
    try {
      res = await fetchImpl(listing, { expect: "html", http });
    } catch (err) {
      listingFailures += 1;
      notes.push(`catalogue ${listing} could not be read (${err.kind || "error"})`);
      continue;
    }
    // The catalogue's own titles are the fingerprint a soft-404 course wears.
    shellTitle = shellTitle || headTitle(res.body);
    shellOgTitle = shellOgTitle || metaContent(res.body, "og:title");
    for (const link of catalogLinks(res.body, { base: listing, include, exclude })) {
      if (!found.has(link.url)) found.set(link.url, link);
    }
    await sleep(200);
  }

  if (found.size === 0) {
    throw new Error(`no courses matched ${academy.include} on ${listings.join(", ")} — the catalogue markup has changed`);
  }

  const wanted = [...found.values()].slice(0, academy.maxItems ?? 40);
  log(`${found.size} course(s) listed, reading ${wanted.length}`);

  const pages = [];
  for (const course of wanted) {
    const slug = courseSlug(course.url);
    const file = path.join(dir, `${slug}.md`);
    if (!force && fs.existsSync(file)) {
      const text = fs.readFileSync(file, "utf8");
      pages.push(await academyPage({ course, slug, file, outDir, text, title: firstTitle(text) || course.text }));
      continue;
    }
    let res;
    try {
      res = await fetchImpl(course.url, { expect: "html", allow404: true, http });
    } catch (err) {
      failedUrls.push(course.url);
      notes.push(`${course.url} could not be read (${err.kind || "error"})`);
      await sleep(300);
      continue;
    }
    if (res.missing) {
      failedUrls.push(course.url);
      notes.push(`${course.url} is linked from the catalogue but 404s`);
      continue;
    }
    const summary = pageSummary(res.body, { maxChars: 1200 });
    const title = summary.title || course.text || course.url;
    if ((shellTitle && title === shellTitle) || (shellOgTitle && title === shellOgTitle)) {
      failedUrls.push(course.url);
      notes.push(`${course.url} answered 200 wearing the catalogue's own title — treated as missing`);
      continue;
    }
    // The WHOLE page, not readableText(). These are learning-management-system
    // pages, not articles: the syllabus, the "what you'll learn" list and the
    // lesson names — the only parts worth having — sit outside any <article> or
    // .prose block, and readableText() returns the data-and-privacy FAQ instead.
    // A 1.2MB Skilljar page is under 7KB of text, so taking all of it is cheap.
    const body = htmlToText(res.body).slice(0, academy.maxTextChars ?? 20000);
    const text = courseMarkdown({ title, description: summary.description, body, url: course.url });
    fs.writeFileSync(file, text);
    pages.push(await academyPage({ course, slug, file, outDir, text, title }));
    await sleep(300);
  }

  if (pages.length === 0) throw new Error("every course page failed to read");
  return { pages, notes, failedUrls, catalogComplete: listingFailures === 0 };
}

async function academyPage({ course, slug, file, outDir, text, title }) {
  return {
    slug: `academy--${slug}`,
    file: path.relative(outDir, file),
    url: course.url,
    mdUrl: course.url,
    finalUrl: course.url,
    title: title || course.url,
    section: "Academy",
    description: "",
    kind: "academy",
    bytes: text.length,
    sha256: await contentHash(text),
    fetchedAt: new Date().toISOString(),
  };
}

function firstTitle(md) {
  const m = String(md || "").match(/^#\s+(.+)$/m);
  return m ? m[1].trim() : null;
}

export function courseSlug(url) {
  try {
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    const tail = parts.slice(-2).join("--") || "course";
    return tail.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(0, 100);
  } catch {
    return String(url).replace(/\W+/g, "-").slice(0, 100);
  }
}
