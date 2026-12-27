#!/bin/bash
# Runs parts of the full app-check one after another, each into its own log; a part whose log already ends in "exit" is skipped,
# so the same command carries on after a container restart. Start 3 of these side by side on a 4-core machine (about 75 min in all).
# usage: tools/check-lane.sh <checkout dir> <log dir> name:from:to ...      e.g. tools/check-lane.sh . /tmp/logs a1:1:30 a2:31:45
cd "$1" || exit 1; O=$2; shift 2; mkdir -p "$O"
for x in "$@"; do
  IFS=: read -r n a b <<< "$x"; grep -q "^exit" "$O/$n.log" 2>/dev/null && continue
  node tools/app-check.mjs --only "$(seq -s, "$a" "$b")" > "$O/$n.log" 2>&1; echo "exit $?" >> "$O/$n.log"
done
