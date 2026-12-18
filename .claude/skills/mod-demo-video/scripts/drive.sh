#!/bin/bash
# Helpers for a take script. Source it after setting TAKE to the take folder:
#
#   TAKE=$1; source "$SKILL/scripts/drive.sh"
#   mark open; chord C-x c; sleep 7
#
# mark NAME      record a scene start in $TAKE/scenes.tsv (build.rb prints where it lands)
# key K...       send keys to the demo pane (tmux key names: Enter, Escape, PageDown, Home, q)
# chord A B      a two-key chord such as ctrl+x c: sent as ONE write, Claude Code
#                does not see the chord and every key after it goes astray
# typeit TEXT    type like a person, a character at a time

_drive_here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
tm() { "$_drive_here/tm" "$@"; }
mark() { ruby -e 'puts format("%.3f\t%s", Time.now.to_f, ARGV[0])' "$1" >> "$TAKE/scenes.tsv"; }
key() { tm send-keys -t demo "$@"; }
chord() { tm send-keys -t demo "$1"; sleep 0.4; tm send-keys -t demo "$2"; }
typeit() {
  local s=$1 i
  for ((i = 0; i < ${#s}; i++)); do
    tm send-keys -t demo -l "${s:i:1}"
    sleep 0.07
  done
}
