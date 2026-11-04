/**
 * Which surface a page is about (CLI, desktop app, IDE, cloud, admin console,
 * SDK). Pages on surfaces Anthony does not use are left out of a guide.
 */

/**
 * Which thing a page is actually about: the terminal CLI, the desktop app, the
 * IDE extension, the cloud, or an admin console.
 *
 * THE PROBLEM THIS SOLVES, found by the independent reviewer on the first real
 * build: roughly half the Codex guide described the ChatGPT desktop app, and
 * Anthony drives Codex from a terminal. The docs say so plainly — "Worktrees
 * are available only in Codex in the ChatGPT desktop app", "Codex CLI doesn't
 * provide the Scheduled management interface" — but a model summarising a page
 * drops that clause, and he was left trying features to find out whether they
 * exist for him.
 *
 * Worked out from the page's own URL and its own sentences rather than asked of
 * a model, so it cannot be forgotten on the pages where it matters most.
 * `null` means "no claim" — silence is honest here, a guessed badge is not.
 */
const SURFACE_PATTERNS = [
  [/available only in .{0,30}the ChatGPT desktop app/i, "desktop app"],
  [/\b(are|is) available in the ChatGPT desktop app/i, "desktop app"],
  [/Codex CLI (doesn'?t|does not) provide/i, "desktop app"],
  [/only available in the (Codex )?IDE extension/i, "IDE extension"],
  [/created in the ChatGPT admin console|workspace owner must|admin console/i, "admin only"],
];

export function detectSurface(page) {
  let segs = [];
  try {
    segs = new URL(page.url || page.mdUrl || "").pathname.split("/").filter(Boolean);
  } catch {
    /* an academy page or a malformed url — fall through to the text scan */
  }
  if (segs.includes("enterprise") || segs.some((s) => s.startsWith("administration"))) return "admin only";
  if (segs.includes("agent-sdk") || segs.includes("sdk")) return "SDK";
  if (segs.includes("cloud")) return "cloud";
  if (segs.includes("app")) return "desktop app";
  if (segs.includes("ide")) return "IDE extension";
  if (segs.includes("cli")) return "CLI";

  const head = String(page.text || "").slice(0, 6000);
  for (const [re, surface] of SURFACE_PATTERNS) {
    if (re.test(head)) return surface;
  }
  return null;
}

/**
 * Surfaces Anthony does not work on, whose pages are left out of a guide.
 *
 * "admin only" — he has no workspace and no admin console, so those pages
 * describe buttons he cannot press.
 *
 * "SDK" — he does not write code by hand and does not build applications on the
 * Agent SDK. This one was found by the independent reviewer and it was not a
 * matter of taste: the Claude Code corpus carries both `docs/en/agent-sdk/*`
 * and `docs/en/*` for the same subjects, the map pass drew from whichever it
 * met first, and **four of the guide's five worst factual errors traced to an
 * SDK page being read where a CLI page existed** — including one that would
 * have left him in the most permissive edit mode believing he was in plan mode.
 * The CLI page always exists for anything he can act on, so dropping the SDK
 * set costs nothing and removes the whole class of error.
 */
export const SURFACES_HE_DOES_NOT_USE = ["admin only", "SDK"];

