# Source contract

Every source is **one file in this directory**. Adding a source means adding one file
here and one entry in `config/config.json`. A file with no config entry never runs; a
config entry with no file is reported as a failure, not ignored.

No source may import another source, or anything from `writer/`. Sources only reach for
`../lib/*`.

```js
export const id     = "vercel-changelog";   // must equal the config key and the filename
export const title  = "Vercel changelog";   // human name, used in logs and the fact sheet
export const area   = "vercel";             // the product this is about
export const brief  = "web-stack";          // "ai-tools" | "web-stack" | "ai-news"
export const tier   = "official";           // "official" | "community"
export const modes  = ["daily", "weekly"];  // which runs this source belongs to

export async function collect(ctx) // -> { items: Item[], seenCount: number, notes?: string[] }
```

## Shapes

```js
Item = {
  key:       string,   // REQUIRED. Stable identity for dedupe — a guid, permalink or version.
                       // If this changes when the content did not, Anthony gets told twice.
  title:     string,
  url:       string|null,
  published: string|null,  // ISO 8601
  text:      string,       // full readable text; "" when the source truly has none
  version?:  string,       // for release-shaped items
  area?:     string,       // overrides the module's area (github-releases covers two products)
  brief?:    string,       // overrides the module's brief
  tier?:     string,       // overrides the module's tier
}
```

`seenCount` is how many items the source offered in total, before dedupe. It is what makes
"5 new / 200 on the source" readable in the fact sheet and how a source that has quietly
started returning nothing gets noticed.

```js
ctx = {
  cfg,            // this source's config.json block
  config,         // the whole config
  http,           // { fetchText, contentHash, HttpError } from ../lib/http.mjs
  fetchText(url, opts),  // fetchText with the http config already applied — prefer this
  state,          // this source's saved state object. MUTATE IT; the runner persists it.
  log(msg),       // one line, prefixed with the source id
  now,            // ISO string, fixed for the whole run
  mode,           // "daily" | "weekly"
  isNew(key),     // ADVISORY. True when the ledger has never reported this key.
                  // Use it only to decide whether a follow-up fetch is worth
                  // spending. Never use it to filter the returned list — see rule 3.
  churn: {
    observe(key, changed),  // -> { muted, justMuted, streak }
    mutedKeys(),
  },
  gh,            // OPTIONAL, AND ONLY EVER SET BY THE TEST SUITE.
                 // { ghApi, ghGraphQL } standing in for ../lib/gh.mjs. A source
                 // that talks to GitHub reads `ctx.gh?.ghApi || ghApi` so the
                 // whole adapter can be exercised with no gh, no token and no
                 // network. The runner never supplies it.
}
```

`churn` is for sources that poll the same page over and over. Tell it whether the
page changed; when it answers `muted: true`, update your stored hash and say
nothing — that page changes on every single poll and is carrying a build id, not
an edit. The poll that first trips the mute comes back `justMuted: true` and is
still reported, with a note, so a page never goes quiet unannounced. One
unchanged poll clears the streak. Shared file, namespaced by source id.

## Hard rules

1. **Declare `expect` on every fetch.** A 200 with the wrong content-type is a failure, not
   a document. Half the traps in this project's source list are exactly that.
2. **Never throw for one bad item.** A malformed entry is skipped and counted; only a dead
   *source* throws. The runner isolates sources — one dead source must not cost the others.
3. **Do not dedupe.** Return everything the source currently offers; the runner's ledger
   decides what is new. A source that filters by its own memory cannot be re-tested.
4. **Push for full text.** A title and a link is a last resort. Follow the link, use the
   `.md` twin, read `content:encoded` — a brief written from titles is worthless.
5. **State is yours, and it is small.** ETags, hashes, cursors. Never content, never secrets.
6. **Ordering:** newest first, if the source makes that knowable.
7. **A source that holds a LIST honours the list's own settings.** Several sources
   watch many targets — `ai-news-feeds` a dozen feeds, `release-notes` three pages,
   `reddit` its subs, `github-releases` its repos. Each entry may carry
   `enabled: false`, its own `modes`, and its own cap, and the adapter must respect
   all three before fetching anything. Otherwise the only way to poll one publisher
   weekly and another daily is to split the file, and thirteen near-identical files
   is thirteen places to fix the next bug. One entry failing is a note; every entry
   failing is what throws.
8. **Community sources filter before they return.** A source with a `tier` of
   `community` must apply its thresholds and its cap inside `collect()` — see
   `../lib/traction.mjs`. Rule 3 forbids deduping against our own memory; it does
   not forbid dropping what the world itself has ignored. A subreddit or an issue
   tracker will happily offer thousands of items and the fact sheet is not the
   place to discover that.
