#!/usr/bin/env bash
# Seed (or re-seed) the scout-state branch from the Mac's local run state, so
# the first cloud run does not treat every source as brand new.
#
#   bash scripts/ci/seed-state-from-mac.sh            # dry run: lists what would be pushed
#   bash scripts/ci/seed-state-from-mac.sh --push     # creates/replaces scout-state and pushes
#
# Reads data/ in this checkout and never changes it. Works in a temporary clone,
# so the working tree you use is untouched. Copies state/ (minus the Drive sync
# record), ledger/, guide-inbox/ and the last 30 days of facts/ (no .html).
# --push force-replaces scout-state: only run it before the cloud jobs start
# writing there, or on purpose at cutover.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DATA="$ROOT/data"
BRANCH="${SCOUT_STATE_BRANCH:-scout-state}"
KEEP_DAYS="${KEEP_DAYS:-30}"
PUSH="${1:-}"

[ -d "$DATA/state" ] || { echo "seed: $DATA/state not found; run this in the Mac checkout of docs-scout" >&2; exit 2; }
REMOTE="$(git -C "$ROOT" remote get-url origin)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "seed: building $BRANCH in a temporary folder"
git init --quiet "$TMP/state"
cd "$TMP/state"
git checkout --quiet --orphan "$BRANCH"
mkdir -p state ledger guide-inbox facts
cp -Rp "$DATA/state/." state/
rm -f state/drive-sync.json
if [ -d "$DATA/ledger" ]; then cp -Rp "$DATA/ledger/." ledger/; fi
if [ -d "$DATA/guide-inbox" ]; then cp -Rp "$DATA/guide-inbox/." guide-inbox/; fi
if [ -d "$DATA/facts" ]; then
  find "$DATA/facts" -maxdepth 1 -type f ! -name '*.html' -mtime "-$KEEP_DAYS" -exec cp -p {} facts/ \;
fi
cat > .gitignore <<'IGN'
# scout-state keeps run state only. Large or regenerable folders stay out.
corpus/
digests-preview/
guide-build/
guide-preview/
video-queue/
state/drive-sync.json
*.html
IGN
git add -A .
git -c user.name="docs-scout seed" -c user.email="docs-scout-bot@users.noreply.github.com" \
  commit --quiet -m "Seed scout-state from the Mac ($(date +%F))"
echo "seed: $(git ls-files | wc -l | tr -d ' ') files, $(du -sh . | cut -f1) on disk"
if [ "$PUSH" = "--push" ]; then
  git push --quiet --force "$REMOTE" "HEAD:refs/heads/$BRANCH"
  echo "seed: pushed $BRANCH"
else
  echo "seed: dry run; nothing pushed (add --push to push)"
fi
