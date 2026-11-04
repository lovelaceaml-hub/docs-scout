# Proposal: a media-only Sunday run on the Mac

Written 2026-11-04 as a follow-up to the [2026-11-03 review](2026-11-03-review.md). Not built:
it needs Anthony's decision first.

## Why

When the daily and weekly runs move to GitHub Actions, one part has to stay on the Mac: the
media leg (yt-dlp downloads, mlx-whisper transcripts, Apple Vision OCR, and the Google Drive
media folder). Today that leg only runs inside the full Sunday job (`writer/weekly.mjs`, via
`archive/refresh.mjs`). After cutover, the Mac must not also write briefs, guides or the text
archive, because two writers pushing to the same repositories caused the Oct 11 rejection.

## The decision Anthony needs to make

Both the Mac media leg and a cloud text archive write to **docs-scout-archive**: transcripts and
OCR text land in the archive repository and its `archive-manifest.json`, and the table of
contents (`ARCHIVE-TOC.md`) in this repository lists them. Pick one:

1. **Mac keeps the whole archive (recommended to start).** The cloud weekly writes briefs and
   guides only (`archive.repository` empty in the cloud profile, which `writer/weekly.mjs`
   already treats as "skip the archive"). The Mac's Sunday job becomes "archive only": text
   refresh, media, TOC, Drive mirror, archive commit. One writer per repository, smallest
   change. The Mac still does the heaviest work (Whisper), so the memory saving is limited.
2. **Cloud does the text archive, Mac does media only.** Bigger saving for the Mac, but the two
   sides share `archive-manifest.json` and `ARCHIVE-TOC.md`. Needs a merge rule (for example,
   the Mac writes media rows to a separate manifest file that the cloud TOC build reads) and a
   pull before every Mac commit.
3. **Move transcription off the Mac too.** CPU Whisper on a runner (slow, about real time for
   large-v3) or a paid transcription service (costs money: needs Anthony's OK). Removes the Mac
   from the schedule entirely. A separate project.

## What option 1 would change (small)

- `writer/weekly.mjs`: a `--archive-only` flag that skips collect, briefs, guide updates, Word
  copies, the ping and the briefs commit, and runs `refreshTextArchive` with its own heartbeat
  job name (for example `docs-scout-archive-weekly`) so Watchman can tell the two apart.
- `bin/run-weekly.sh` and the weekly LaunchAgent: pass `--archive-only` (Anthony reloads the
  LaunchAgent on the Mac; a session cannot do that from the cloud).
- `config/profiles/ci.json`: `archive.repository` set to `""` so the cloud never writes the
  archive. Drop the docs-scout-archive checkout step from `weekly.yml`.
- Watchman: register the new heartbeat name.
- Tests: the flag skips every brief step and still writes exactly one heartbeat.

## Archive deletions (on the list for Anthony, not changed)

`archive/export-text.mjs:173-184` removes archived files of any product dropped from
`config.archive.products`, but `archive/refresh.mjs` commits only the products still selected.
So if a product is ever removed from that list, its deleted files stay uncommitted in the
docs-scout-archive checkout, and the repository and Drive mirror disagree. Nothing triggers this
today (all four products are selected). Options: stage the whole archive root in that commit,
or stage the removed product folders explicitly. Either changes what gets pushed to
docs-scout-archive, so it waits for Anthony.
