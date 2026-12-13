#!/bin/sh
# One heavy job at a time on this machine: Playwright, vite build, desktop builds, and live engine tests.
# Usage: scripts/heavy-lock.sh run <name> -- <command...>
#
# The lock is a directory in $TMPDIR. A job waits up to 15 minutes for it.
# A lock older than 20 minutes is treated as left behind and removed.
set -eu

usage() {
  echo "usage: $0 run <name> -- <command...>" >&2
  exit 64
}

[ "${1:-}" = "run" ] || usage
[ $# -ge 4 ] || usage
name="$2"
[ "$3" = "--" ] || usage
shift 3

lock="${TMPDIR:-/tmp}/kivobot-heavy.lock"
waited=0

while ! mkdir "$lock" 2>/dev/null; do
  if [ -d "$lock" ]; then
    modified=$(stat -c %Y "$lock" 2>/dev/null || stat -f %m "$lock" 2>/dev/null || echo 0)
    age=$(( $(date +%s) - modified ))
    if [ "$age" -gt 1200 ]; then
      echo "heavy-lock: removing a lock older than 20 minutes ($(cat "$lock/owner" 2>/dev/null || echo unknown owner))" >&2
      rm -rf "$lock"
      continue
    fi
  fi
  if [ "$waited" -ge 900 ]; then
    echo "heavy-lock: waited 15 minutes for $(cat "$lock/owner" 2>/dev/null || echo another job). Giving up." >&2
    exit 75
  fi
  sleep 5
  waited=$((waited + 5))
done

echo "$name, pid $$, since $(date '+%H:%M:%S')" > "$lock/owner"
trap 'rm -rf "$lock"' EXIT INT TERM

"$@"
