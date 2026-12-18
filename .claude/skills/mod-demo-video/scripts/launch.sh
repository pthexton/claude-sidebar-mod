#!/bin/bash
# Start Claude Code in a detached 200x54 tmux session `demo`, in DIR, and wait
# until READY (a fixed string, grep -F) is on screen.
#
#   bash launch.sh DIR READY [TIMEOUT_S]
#
# Kills any earlier demo session first. Exits 1 with the screen printed if READY
# never shows (a trust prompt in a fresh clone is the usual reason).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tm() { "$here/tm" "$@"; }
dir=$1 ready=$2 wait=${3:-30}

tm kill-server 2>/dev/null || true
# `sleep 1` lets the server apply the settings below before Claude draws.
tm new-session -d -s demo -x 200 -y 54 -c "$dir" -e COLORTERM=truecolor "sleep 1; exec claude"
tm set -g default-terminal tmux-256color
tm set -g focus-events on
tm set -as terminal-overrides ',*:RGB'

for ((i = 1; i <= wait; i++)); do
  if tm capture-pane -t demo -p | grep -qF -- "$ready"; then
    echo "ready after ${i}s"
    exit 0
  fi
  sleep 1
done
echo "\"$ready\" not on screen after ${wait}s; the screen is:" >&2
tm capture-pane -t demo -p | grep -v '^[[:space:]]*$' >&2
exit 1
