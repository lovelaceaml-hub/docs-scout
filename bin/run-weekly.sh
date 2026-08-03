#!/bin/sh
# launchd wrapper for the Sunday job. Same shape as run-daily.sh: launchd starts
# jobs with a near-empty PATH and Node is installed via nvm, so both are resolved
# here. This one needs more on the PATH than the daily job does:
#   - `gh`   in ~/.local/bin — the community sources fetch through it
#   - `git`  in /usr/bin     — the briefs are committed and pushed
#   - python in the python.org framework build — python-docx writes the Word
#            copies; yt-dlp and the Video Transcriber venv are resolved by
#            absolute paths for the Section 10 media queue
set -e
SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
NVM_BIN="$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1)"
export PATH="$HOME/.local/bin:$NVM_BIN:/Library/Frameworks/Python.framework/Versions/3.13/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
exec node "$SCRIPT_DIR/writer/weekly.mjs" "$@"
