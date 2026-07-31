/**
 * Anthropic Academy — https://anthropic.skilljar.com/
 *
 * Skilljar has no feed, no API and no sitemap worth the name. What it does have
 * is a catalogue page whose course links are plain `<a href="/claude-code-101">`
 * elements in the served HTML. That is enough to answer the question Anthony
 * actually has: is there a course here I have not seen?
 *
 * THE SOFT-404. A bad slug used to answer HTTP 200 with the catalogue shell and
 * `<title>Anthropic</title>` — a page that looks fine to every check except
 * reading the title. As of 2026-07-31 it answers a real 404, but the title
 * check stays: it costs one string comparison and it is the only thing standing
 * between us and reporting a course that does not exist.
 *
 * THE OTHER `<title>`. This page contains 40-odd `<title>` elements, because
 * every inline SVG icon has one. `headTitle()` reads `<head>` and nowhere else.
 *
 * Weekly only. Courses do not launch daily, and each course page is 1.2MB.
 */
import { catalogLinks, headTitle, metaContent, pageSummary } from "../lib/catalog.mjs";

export const id = "anthropic-academy";
export const title = "Anthropic Academy";
export const area = "claude-code";
export const brief = "ai-tools";
export const tier = "official";
export const modes = ["weekly"];

const BASE = "https://anthropic.skilljar.com/";

/** Slug-shaped course paths. Excludes the site furniture and the login flow. */
const INCLUDE = /^https:\/\/anthropic\.skilljar\.com\/(?:path\/)?[a-z0-9][a-z0-9-]{4,}$/i;
const EXCLUDE = /\/(auth|domain|search|certification-faq|privacy|terms)\b/i;

/**
 * Is this page really a course, or the catalogue shell wearing a course URL?
 * @returns {{missing: boolean, why?: string}}
 */
export function judgeCoursePage(html, { shellTitle, shellOgTitle }) {
  const title = headTitle(html);
  const ogTitle = metaContent(html, "og:title");
  if (!title) return { missing: true, why: "no <title> in <head>" };
  if (shellTitle && title === shellTitle) return { missing: true, why: `soft-404: title is the shell "${title}"` };
  if (shellOgTitle && ogTitle && ogTitle === shellOgTitle) {
    return { missing: true, why: `soft-404: og:title is the catalogue's "${ogTitle}"` };
  }
  return { missing: false };
}

async function readCourse(ctx, url, shell) {
  const res = await ctx.fetchText(url, { expect: "html", allow404: true });
  if (res.missing) return { missing: true, why: "404" };
  const verdict = judgeCoursePage(res.body, shell);
  if (verdict.missing) return verdict;
  const summary = pageSummary(res.body);
  return { missing: false, title: summary.title, description: summary.description };
}

export async function collect(ctx) {
  const catalogUrl = ctx.cfg.url || BASE;
  const res = await ctx.fetchText(catalogUrl, { expect: "html" });

  // The shell's own titles are the fingerprint a soft-404 wears.
  const shell = {
    shellTitle: "Anthropic",
    shellOgTitle: metaContent(res.body, "og:title") || "Anthropic Courses",
  };

  const courses = catalogLinks(res.body, { base: catalogUrl, include: INCLUDE, exclude: EXCLUDE });
  if (courses.length === 0) {
    throw new Error(`${catalogUrl} listed no courses — the catalogue markup has changed and this adapter needs updating`);
  }

  ctx.state.courses = ctx.state.courses || {};
  const known = ctx.state.courses;
  const seeding = !ctx.state.seeded;

  const items = [];
  const notes = [];
  const present = new Set(courses.map((c) => c.url));

  // --- courses that were not here before ------------------------------------
  const appeared = courses.filter((c) => !(c.url in known));
  const fetchLimit = ctx.cfg.newCourseLimit ?? 6;
  let fetched = 0;

  for (const course of appeared) {
    if (seeding) {
      known[course.url] = { title: null, at: ctx.now };
      continue;
    }
    let detail = { missing: false, title: null, description: "" };
    if (fetched < fetchLimit) {
      try {
        detail = await readCourse(ctx, course.url, shell);
        fetched += 1;
      } catch (err) {
        ctx.log(`could not read ${course.url} (${err.kind || "error"})`);
      }
    }
    if (detail.missing) {
      notes.push(`${course.url} is linked from the catalogue but does not resolve (${detail.why})`);
      continue;
    }
    known[course.url] = { title: detail.title || course.text || null, at: ctx.now };
    items.push({
      key: `academy:anthropic:${course.url}`,
      title: `New Anthropic Academy course — ${detail.title || course.text || course.url}`,
      url: course.url,
      published: null,
      text: detail.description || "A new course appeared in the Anthropic Academy catalogue.",
    });
  }

  // --- courses that are gone -------------------------------------------------
  if (!seeding) {
    for (const url of Object.keys(known)) {
      if (present.has(url)) continue;
      items.push({
        key: `academy:anthropic:gone:${url}`,
        title: `Anthropic Academy course removed — ${known[url]?.title || url}`,
        url,
        published: null,
        text: `${url} is no longer listed in the Anthropic Academy catalogue.`,
      });
      delete known[url];
    }
  }

  // --- a rotating re-check of courses we already know ------------------------
  // This is what catches a course being renamed, rewritten or quietly retired
  // behind a URL that still resolves.
  const recheck = ctx.cfg.recheckPerRun ?? 6;
  // Includes courses seeded with no title yet — the first re-check learns it,
  // and only the one after that can report a rename.
  const ordered = courses.map((c) => c.url).filter((u) => u in known).sort();
  if (!seeding && ordered.length > 0 && recheck > 0) {
    const start = (Number.isFinite(ctx.state.cursor) ? ctx.state.cursor : 0) % ordered.length;
    let checked = 0;
    for (let i = 0; i < Math.min(recheck, ordered.length); i += 1) {
      const url = ordered[(start + i) % ordered.length];
      let detail;
      try {
        detail = await readCourse(ctx, url, shell);
        checked += 1;
      } catch (err) {
        notes.push(`re-check of ${url} failed (${err.kind || "error"})`);
        continue;
      }
      if (detail.missing) {
        notes.push(`${url} is still linked but no longer resolves (${detail.why})`);
        continue;
      }
      if (detail.title && known[url].title && detail.title !== known[url].title) {
        items.push({
          key: `academy:anthropic:renamed:${url}#${detail.title}`,
          title: `Anthropic Academy course renamed — "${known[url].title}" is now "${detail.title}"`,
          url,
          published: null,
          text: detail.description || "",
        });
      }
      known[url] = { title: detail.title || known[url].title, at: ctx.now };
    }
    ctx.state.cursor = (start + Math.min(recheck, ordered.length)) % ordered.length;
    if (checked) notes.push(`re-checked ${checked} known course(s)`);
  }

  if (seeding) {
    ctx.state.seeded = true;
    notes.push(`first look — recorded ${courses.length} course(s) without reporting them`);
  }

  return { items, seenCount: courses.length, notes };
}
