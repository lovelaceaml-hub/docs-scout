/** Collapse all whitespace runs to single spaces and trim the ends. Never throws. */
export function clean(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}
