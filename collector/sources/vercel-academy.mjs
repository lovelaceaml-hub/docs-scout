/**
 * Vercel Academy — https://vercel.com/academy
 *
 * The one Vercel page with NO markdown twin. `vercel.com/academy.md` answers
 * HTTP 200 with 480KB of text/html; parsing that as markdown would produce a
 * "course list" made of minified React. Hence `expect: "html"` here and a
 * content-type assertion that fails loudly if that ever flips.
 *
 * The course links are ordinary `<a href="/academy/nextjs-foundations">`
 * elements with the course name as the anchor text, so the listing alone
 * carries both halves of a useful fact. New courses get one follow-up fetch for
 * the blurb.
 *
 * Weekly only — a course catalogue is not a daily-news source.
 */
import { catalogLinks, diffCatalog, pageSummary } from "../lib/catalog.mjs";

export const id = "vercel-academy";
export const title = "Vercel Academy";
export const area = "vercel";
export const brief = "web-stack";
export const tier = "official";
export const modes = ["weekly"];

const INCLUDE = /^https:\/\/vercel\.com\/academy\/[a-z0-9][a-z0-9-]+$/i;

export async function collect(ctx) {
  const url = ctx.cfg.url || "https://vercel.com/academy";
  const res = await ctx.fetchText(url, { expect: "html" });

  const courses = catalogLinks(res.body, { base: url, include: INCLUDE });
  if (courses.length === 0) {
    throw new Error(`${url} listed no courses — the Academy markup has changed and this adapter needs updating`);
  }

  const { seeding, appeared, renamed, vanished } = diffCatalog(ctx.state, courses);

  const items = [];
  const notes = [];
  const limit = ctx.cfg.newCourseLimit ?? 6;
  let fetched = 0;

  for (const course of appeared) {
    let blurb = "";
    if (fetched < limit) {
      try {
        const page = await ctx.fetchText(course.url, { expect: "html", allow404: true });
        fetched += 1;
        if (!page.missing) blurb = pageSummary(page.body).description;
      } catch (err) {
        ctx.log(`could not read ${course.url} (${err.kind || "error"})`);
      }
    }
    items.push({
      key: `academy:vercel:${course.url}`,
      title: `New Vercel Academy course — ${course.text || course.url}`,
      url: course.url,
      published: null,
      text: blurb || "A new course appeared in the Vercel Academy catalogue.",
    });
  }

  for (const course of renamed) {
    items.push({
      key: `academy:vercel:renamed:${course.url}#${course.text}`,
      title: `Vercel Academy course renamed — "${course.was}" is now "${course.text}"`,
      url: course.url,
      published: null,
      text: "",
    });
  }

  for (const url of vanished) {
    items.push({
      key: `academy:vercel:gone:${url}`,
      title: "Vercel Academy course removed",
      url,
      published: null,
      text: `${url} is no longer listed at ${ctx.cfg.url || "https://vercel.com/academy"}.`,
    });
  }

  if (seeding) notes.push(`first look — recorded ${courses.length} course(s) without reporting them`);

  return { items, seenCount: courses.length, notes };
}
