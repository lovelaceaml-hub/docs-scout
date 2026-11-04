/**
 * Cut `text` to at most `max` characters, appending `marker` only when it was
 * cut. The caller owns normalisation (trimming, line endings) and passes the
 * marker its output already used, so existing output stays byte-identical.
 */
export function clip(text, max, marker) {
  const s = String(text ?? "");
  return s.length > max ? `${s.slice(0, max)}${marker}` : s;
}
