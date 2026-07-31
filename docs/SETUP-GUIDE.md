# Docs Scout — setup guide

## What is needed

Only Node. Verified on Node v24.18.0 on this Mac.

There are **no npm packages** to install — no `npm install` step, no `node_modules`. That is
deliberate: this job runs unattended for years, and a dependency tree is a thing that rots.
Everything uses Node's own `fetch`, and the fact sheet, feed parsing and HTML handling are
written in this repo.

## Running it by hand

```bash
cd ~/Projects/docs-scout
node collector/main.mjs --mode daily --dry-run
```

| Flag | What it does |
|---|---|
| `--mode daily` / `--mode weekly` | which run this is |
| `--dry-run` | print the fact sheet on screen instead of saving one |
| `--source <id>` | run one source only, for testing an adapter |
| `--reset <id>` \| `--reset all` | make a source forget everything it has reported, then stop |
| `--quiet` | no per-source progress lines |
| `--html [path]` | also write a readable web-page version of the same facts |
| `--read` | write that page and open it in the browser |

**`--dry-run` still remembers what it saw.** It does not save a fact sheet file and will not
notify, but it does record the items, because the point of a dry run here is to prove the
second run is silent. Use `--reset` when you want to genuinely start over.

## Where things live

| Path | What |
|---|---|
| `config/config.json` | which sources run, and their settings. **No secrets, ever.** |
| `data/state/` | ETags and page hashes — how a source knows nothing changed |
| `data/ledger/` | what has already been reported — how the second run stays silent |
| `data/state/churn.json` | docs pages that change on every poll, and are muted for a fortnight |
| `data/facts/` | saved fact sheets from real (non-dry) runs |
| `digests/`, `guides/` | the things you actually read. Committed to git. |

Everything under `data/` is gitignored and safe to delete; deleting it only causes one
noisy run.

## Scheduling (not built yet)

The two launchd jobs come in later sections:

| Job | When |
|---|---|
| `com.anthony.docs-scout-daily` | daily 08:20 — official sources, alert or silence |
| `com.anthony.docs-scout-weekly` | Sunday 08:40 — everything, three briefs, one ping |

Nothing is installed yet, so nothing runs on its own.

## Adding a source

One file in `collector/sources/`, one entry in `config/config.json`. The contract is
`collector/sources/INTERFACE.md`. Add them **one at a time**, and dry-run each one on its
own before moving to the next:

```bash
node collector/main.mjs --mode daily --source my-new-source --dry-run
```

A source with a config entry but no file is reported as a failure rather than skipped, so a
typo cannot quietly turn a source off.

## Running the tests

```bash
cd ~/Projects/docs-scout && npm test
```

55 tests, no network — the HTTP tests run against a throwaway local server.
