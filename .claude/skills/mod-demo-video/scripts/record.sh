#!/bin/bash
# Record one take: start the recorder, wait for its first frame, run the take
# script, stop the recorder.
#
#   bash record.sh TAKE_DIR TAKE_SCRIPT
#
# TAKE_DIR is wiped first. The take script gets TAKE_DIR as $1.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
take=$1 script=$2

rm -rf "$take"
mkdir -p "$take"
ruby "$here/rec.rb" "$take" > "$take.log" 2>&1 &
rec=$!
# Driving before the recorder's first frame loses the opening scene.
until [ -s "$take/frames.tsv" ]; do sleep 0.2; done
bash "$script" "$take" || echo "take script failed: $?" >&2
touch "$take/STOP"
wait "$rec"
echo "recorded $(wc -l < "$take/frames.tsv" | tr -d ' ') frames into $take"
