#!/bin/sh
# launchd wrapper for the daily job. launchd starts jobs with a near-empty
# PATH and Node is installed via nvm (not on launchd's PATH at all), so both
# must be resolved here — same pattern as church-data-backup's plist. The
# project root is derived from this script's own location so the job runs
# correctly regardless of what cwd launchd happens to start it in.
set -e
SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
NVM_BIN="$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1)"
export PATH="$HOME/.local/bin:$NVM_BIN:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
exec node "$SCRIPT_DIR/writer/daily.mjs" "$@"
