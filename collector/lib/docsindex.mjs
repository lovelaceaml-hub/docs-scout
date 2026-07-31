/**
 * Reading an `llms.txt` index.
 *
 * These files are a convention, not a standard, and the four we depend on all
 * bend it slightly:
 *
 *   code.claude.com   flat "## Docs" list, links already end in .md
 *   supabase.com      short flat list, links already end in .md
 *   developers.openai every product gets its own "## Codex — Cli" heading, and
 *                     the first section links to OTHER llms.txt files
 *   vercel.com        1,700+ links, nested with indentation, and the links are
 *                     page URLs with no .md suffix
 *
 * So the parser reads the shape they share — a heading, then `- [Title](url):
 * description` lines — and the caller filters. The one thing done here rather
 * than by the caller is dropping links to `llms.txt` / `llms-full.txt`
 * themselves: following those is how a 25MB download happens by accident.
 */

const ENTRY = /^\s*(?:[-*]\s+)?\[([^\]]+)\]\(\s*([^)\s]+)[^)]*\)\s*(?::\s*(.*))?$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*$/;

/** True for the giant bundle files and the index files themselves. */
export function isIndexUrl(url) {
  return /\/llms(?:-full)?(?:-[a-z0-9]+)?\.txt$/i.test(String(url || ""));
}

/**
 * @param {string} text  the raw llms.txt body
 * @returns {{title: string|null, entries: Array<{url,title,description,section}>}}
 */
export function parseLlmsIndex(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  let docTitle = null;
  let section = null;
  const entries = [];
  const seen = new Set();

  for (const line of lines) {
    const heading = line.match(HEADING);
    if (heading) {
      if (heading[1].length === 1 && !docTitle) docTitle = heading[2];
      else if (heading[1].length >= 2) section = heading[2];
      continue;
    }

    const m = line.match(ENTRY);
    if (!m) continue;

    const url = m[2].trim();
    if (!/^https?:\/\//i.test(url)) continue;
    if (isIndexUrl(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);

    entries.push({
      url,
      title: m[1].trim(),
      description: (m[3] || "").trim(),
      section,
    });
  }

  return { title: docTitle, entries };
}

/**
 * Narrow an index to the pages one adapter cares about, and work out the
 * markdown URL for each.
 *
 * @param {Array} entries
 * @param {object} opts
 * @param {string} [opts.sectionPrefix]  keep only entries under "## <prefix>…"
 * @param {string} [opts.pathPrefix]     keep only URLs whose path starts with this
 * @param {boolean} [opts.appendMd]      the index links to pages; add .md for the twin
 */
export function selectPages(entries, { sectionPrefix, pathPrefix, appendMd = false } = {}) {
  const out = [];
  for (const entry of entries) {
    if (sectionPrefix && !String(entry.section || "").startsWith(sectionPrefix)) continue;
    if (pathPrefix) {
      let p;
      try {
        p = new URL(entry.url).pathname;
      } catch {
        continue;
      }
      if (!p.startsWith(pathPrefix)) continue;
    }
    const mdUrl = appendMd && !/\.md$/i.test(entry.url) ? `${entry.url}.md` : entry.url;
    out.push({ ...entry, mdUrl });
  }
  return out;
}
