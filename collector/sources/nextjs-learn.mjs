/**
 * Next.js Learn — https://nextjs.org/learn
 *
 * The official Next.js course, and the closest thing Vercel has to a
 * curriculum for the stack Anthony's budget app actually runs on. Every course
 * and every chapter is a plain link on one page, with the chapter title as the
 * anchor text, so one fetch a week sees the whole thing.
 *
 * Courses and chapters are told apart by path depth: `/learn/dashboard-app` is
 * a course, `/learn/dashboard-app/fetching-data` is a chapter inside it. A new
 * chapter appearing inside an existing course is the interesting case — that is
 * how they ship a rewrite — and it is worth saying which course it belongs to.
 *
 * Weekly only.
 */
import { catalogLinks, diffCatalog } from "../lib/catalog.mjs";

export const id = "nextjs-learn";
export const title = "Next.js Learn";
export const area = "vercel";
export const brief = "web-stack";
export const tier = "official";
export const modes = ["weekly"];

const INCLUDE = /^https:\/\/nextjs\.org\/learn\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)?$/i;

/** `/learn/dashboard-app/fetching-data` → `{ course: "dashboard-app", chapter: "fetching-data" }` */
export function partsOf(url) {
  const path = new URL(url).pathname.replace(/^\/learn\/?/, "").replace(/\/$/, "");
  const [course, chapter = null] = path.split("/");
  return { course, chapter };
}

const humanise = (slug) =>
  String(slug || "")
    .split("-")
    .join(" ")
    .replace(/^./, (c) => c.toUpperCase());

export async function collect(ctx) {
  const url = ctx.cfg.url || "https://nextjs.org/learn";
  const res = await ctx.fetchText(url, { expect: "html" });

  const entries = catalogLinks(res.body, { base: url, include: INCLUDE });
  if (entries.length === 0) {
    throw new Error(`${url} listed no courses — the Learn page markup has changed and this adapter needs updating`);
  }

  const { seeding, appeared, renamed, vanished } = diffCatalog(ctx.state, entries);

  const items = [];
  const notes = [];

  for (const entry of appeared) {
    const { course, chapter } = partsOf(entry.url);
    // The course-level links say "Start", not the course name. The slug is the
    // better label whenever the anchor text is that thin.
    const label = entry.text && entry.text.length >= 12 ? entry.text : humanise(chapter || course);
    const what = chapter
      ? `New Next.js Learn chapter in "${humanise(course)}" — ${label}`
      : `New Next.js Learn course — ${label}`;
    items.push({
      key: `learn:nextjs:${entry.url}`,
      title: what,
      url: entry.url,
      published: null,
      text: entry.text || `${entry.url} was added to the Next.js Learn index.`,
    });
  }

  for (const entry of renamed) {
    items.push({
      key: `learn:nextjs:renamed:${entry.url}#${entry.text}`,
      title: `Next.js Learn chapter renamed — "${entry.was}" is now "${entry.text}"`,
      url: entry.url,
      published: null,
      text: "",
    });
  }

  for (const gone of vanished) {
    items.push({
      key: `learn:nextjs:gone:${gone}`,
      title: "Next.js Learn page removed",
      url: gone,
      published: null,
      text: `${gone} is no longer listed at ${url}.`,
    });
  }

  if (seeding) notes.push(`first look — recorded ${entries.length} course(s) and chapter(s) without reporting them`);

  return { items, seenCount: entries.length, notes };
}
