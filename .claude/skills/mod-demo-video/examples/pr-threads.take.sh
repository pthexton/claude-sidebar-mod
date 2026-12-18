#!/bin/bash
# The take behind the sidebar 0.7.2 announcement (PR conversation view, shown
# on a fresh clone of pathfinder-agent checked out at PR 7081). Copy it to
# CLAUDE.tmp/<demo>/take.sh and rewrite the scenes for the new feature.
#
#   bash record.sh CLAUDE.tmp/<demo>/take CLAUDE.tmp/<demo>/take.sh
#
# Sleeps are reading time for the viewer: 3-4 s per screen that changes,
# 5-7 s where the narration has a lot to say. build.rb caps still stretches
# at --hold anyway, so err long.
set -euo pipefail
TAKE=$1
# The take script lives in the repo's CLAUDE.tmp, so the repo root finds the skill.
source "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)/.claude/skills/mod-demo-video/scripts/drive.sh"

mark sidebar;    sleep 5
mark open;       chord C-x c; sleep 7
mark summary;    sleep 4
mark expand;     key e; sleep 4
                 key PageDown; sleep 3.5
                 key PageDown; sleep 3.5
mark collapse;   key e; sleep 1; key Home; sleep 2.5
mark comments;   key PageDown; sleep 4
                 key PageDown; sleep 4
mark close;      key q; sleep 3
mark other;      typeit '/pr-threads 8548'; sleep 1; key Enter; sleep 7
                 key PageDown; sleep 4
mark end;        key q; sleep 3
