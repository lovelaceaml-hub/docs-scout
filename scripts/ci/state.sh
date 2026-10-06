#!/usr/bin/env bash
# The scout-state branch: docs-scout's run state, kept in git for GitHub Actions.
#
#   scripts/ci/state.sh restore     check the branch out at data/ (a git worktree)
#   scripts/ci/state.sh save "msg"  commit what changed under data/ and push it
#
# One writer: only the cloud workflows touch scout-state, and they share one
# concurrency group, so a save never races another save. On the Mac, data/ is
# plain local files and this script is never used.
#
# Kept on the branch: state/ (per-source cursors, alerts ledger, churn),
# ledger/, facts/ (pruned to 30 days by the Sunday run), guide-inbox/.
# Never kept: corpus/ (re-pulled weekly, cached by actions/cache), previews,
# guide-build/, video-queue/ (the media leg stays on the Mac).
#
# restore refuses to start from an empty state unless BOOTSTRAP=true: an empty
# state makes every source look brand new. Seed the branch from the Mac first.
set -euo pipefail

BRANCH="${SCOUT_STATE_BRANCH:-scout-state}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DATA="$ROOT/data"

ignore_file() {
  cat > "$DATA/.gitignore" <<'IGN'
# scout-state keeps run state only. Large or regenerable folders stay out.
corpus/
digests-preview/
guide-build/
guide-preview/
video-queue/
state/drive-sync.json
*.html
IGN
}

case "${1:-}" in
  restore)
    cd "$ROOT"
    if git ls-remote --exit-code --heads origin "$BRANCH" >/dev/null 2>&1; then
      echo "state: fetching $BRANCH into data/"
      git fetch --quiet --depth 1 origin "$BRANCH:refs/remotes/origin/$BRANCH"
      git worktree add --quiet -B "$BRANCH" "$DATA" "origin/$BRANCH"
    elif [ "${BOOTSTRAP:-false}" = "true" ]; then
      echo "state: $BRANCH does not exist; BOOTSTRAP=true, starting an empty orphan branch"
      git worktree add --quiet --detach "$DATA"
      git -C "$DATA" checkout --quiet --orphan "$BRANCH"
      git -C "$DATA" rm -rq --cached . >/dev/null 2>&1 || true
      find "$DATA" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
    else
      echo "state: the $BRANCH branch does not exist. Seed it from the Mac (see docs/SETUP-GUIDE.md, Cloud) or run the workflow with bootstrap." >&2
      exit 2
    fi
    ignore_file
    echo "state: data/ ready ($(find "$DATA" -type f ! -path '*/.git*' | wc -l | tr -d ' ') files)"
    ;;
  save)
    msg="${2:-State update}"
    cd "$DATA"
    ignore_file
    git add -A .
    if git diff --cached --quiet; then
      echo "state: nothing changed"
      exit 0
    fi
    git -c user.name="docs-scout bot" -c user.email="docs-scout-bot@users.noreply.github.com" \
      commit --quiet -m "$msg"
    git push --quiet origin "HEAD:refs/heads/$BRANCH"
    echo "state: pushed $(git rev-parse --short HEAD) to $BRANCH"
    ;;
  *)
    echo "usage: scripts/ci/state.sh restore | save \"message\"" >&2
    exit 64
    ;;
esac
