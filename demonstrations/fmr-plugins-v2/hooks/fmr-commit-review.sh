#!/usr/bin/env bash
#
# fmr-commit-review.sh — PostToolUse hook for `git commit`, and the SessionStart probe.
#
# After a commit: reads the payload written by fmr-capture-diff.sh, stamps the new
# commit sha onto it, and prints a review request. Printing is what triggers the
# asyncRewake configured in hooks.json — silence means no rewake.
#
# With --probe: one cheap reachability check against the ticket server at session
# start, plus a nudge if an unreviewed commit is waiting from outside Claude Code.
#
# Always exits 0. The review is advisory; a failure here must never surface as a
# blocked or broken commit.

set -u

exit_clean() { exit 0; }
trap exit_clean ERR

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$PWD}"
cd "$PROJECT_DIR" 2>/dev/null || exit 0

STATE_DIR="$PROJECT_DIR/.fmr"
PAYLOAD="$STATE_DIR/pending-review.json"
MCP_URL="${FMR_MCP_URL:-http://localhost:8005/mcp}"

# ---------------------------------------------------------------- probe mode --

if [ "${1:-}" = "--probe" ]; then
  MSG=""

  if command -v curl >/dev/null 2>&1; then
    if ! curl -sS -o /dev/null -m 3 \
         -X POST "$MCP_URL" \
         -H 'Content-Type: application/json' \
         -H 'Accept: application/json, text/event-stream' \
         -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' 2>/dev/null; then
      MSG="FMR ticket server not reachable at ${MCP_URL} — reviews will still run, but findings cannot be filed until it is up."
    fi
  fi

  if [ -f "$PAYLOAD" ]; then
    PENDING="An FMR commit review is pending from a commit made outside this session. Run /fmr-review-all to process it."
    MSG="${MSG:+$MSG }$PENDING"
  fi

  [ -n "$MSG" ] && printf '%s\n' "$MSG"
  exit 0
fi

# --------------------------------------------------------------- review mode --

[ -f "$PAYLOAD" ] || exit 0

git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { rm -f "$PAYLOAD"; exit 0; }

# Confirm a commit actually landed. If the commit failed, the payload is stale and
# the working tree still holds the staged changes — say nothing and clean up.
HEAD_SHA=$(git rev-parse --short HEAD 2>/dev/null || echo "")
if [ -z "$HEAD_SHA" ]; then
  rm -f "$PAYLOAD" 2>/dev/null || true
  exit 0
fi

# A commit that changed nothing we care about leaves no payload, so reaching here
# means there is something to review.
FILES=$(sed -n '/"files": \[/,/\]/p' "$PAYLOAD" 2>/dev/null \
  | grep -oE '"[^"]+\.(js|mjs|cjs|jsx|ts|tsx)"|"[^"]*package\.json"|"[^"]*\.env[^"]*"' \
  | tr -d '"' || true)

if [ -z "$FILES" ]; then
  rm -f "$PAYLOAD" 2>/dev/null || true
  exit 0
fi

AUTHOR=$(grep -oE '"author": "[^"]*"' "$PAYLOAD" 2>/dev/null | head -1 | sed 's/.*: "//; s/"$//')
BRANCH=$(grep -oE '"branch": "[^"]*"' "$PAYLOAD" 2>/dev/null | head -1 | sed 's/.*: "//; s/"$//')
TRUNCATED=$(grep -oE '"truncated": (true|false)' "$PAYLOAD" 2>/dev/null | head -1 | sed 's/.*: //')

COUNT=$(printf '%s\n' "$FILES" | awk 'NF' | wc -l | tr -d ' ')

printf 'Commit %s on %s by %s touched %s reviewable file(s):\n\n' \
  "$HEAD_SHA" "${BRANCH:-unknown}" "${AUTHOR:-unknown}" "$COUNT"
printf '%s\n' "$FILES" | awk 'NF { printf "  - %s\n", $0 }'
printf '\n'
printf 'Review scope: exactly these files, at commit %s.\n' "$HEAD_SHA"
printf 'Read the diff with: git show %s   (captured copy: .fmr/last-review.json)\n' "$HEAD_SHA"

if [ "${TRUNCATED:-false}" = "true" ]; then
  printf '\nNote: the captured diff was truncated at 200KB. Read the files directly rather than relying on it.\n'
fi

# Hand the payload over as the record of the last review request. Keeping it means a
# session that never processed it can still pick it up at the next SessionStart probe.
mv "$PAYLOAD" "$STATE_DIR/last-review.json" 2>/dev/null || rm -f "$PAYLOAD" 2>/dev/null || true

exit 0
