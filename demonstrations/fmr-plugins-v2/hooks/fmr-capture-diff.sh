#!/usr/bin/env bash
#
# fmr-capture-diff.sh — PreToolUse hook for `git commit`.
#
# Runs while the staging area still exists and records what is about to be committed.
# The PostToolUse companion reads this back after the commit succeeds.
#
# This hook is a sensor. It emits nothing to stdout, returns no permission decision,
# and always exits 0 — a failure here must never stop a commit.

set -u

exit_clean() { exit 0; }
trap exit_clean ERR

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$PWD}"
cd "$PROJECT_DIR" 2>/dev/null || exit 0

git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0

STATE_DIR="$PROJECT_DIR/.fmr"
PAYLOAD="$STATE_DIR/pending-review.json"

# Extensions worth reviewing. A commit touching none of these is skipped entirely.
FILES=$(git diff --cached --name-only --diff-filter=ACMR 2>/dev/null \
  | tr -d '\r' \
  | grep -E '\.(js|mjs|cjs|jsx|ts|tsx)$|(^|/)package\.json$|(^|/)\.env' || true)

if [ -z "$FILES" ]; then
  rm -f "$PAYLOAD" 2>/dev/null || true
  exit 0
fi

mkdir -p "$STATE_DIR" 2>/dev/null || exit 0

# Git on Windows can hand back CRLF, and a stray CR inside a JSON string literal makes
# the payload unparseable. Scrub every captured scalar.
scrub() { tr -d '\r\n' | tr -d '\000-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

AUTHOR=$(git config user.name 2>/dev/null | scrub)
[ -z "$AUTHOR" ] && AUTHOR=$(printf '%s' "${FMR_REVIEW_AUTHOR:-fmr-plugin-v2}" | scrub)

BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null | scrub)
[ -z "$BRANCH" ] && BRANCH="unknown"

CAPTURED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null | scrub)
[ -z "$CAPTURED_AT" ] && CAPTURED_AT="unknown"

# Cap the diff so a large commit cannot blow up the rewake payload.
MAX_BYTES=200000
FULL_SIZE=$(git diff --cached 2>/dev/null | wc -c | tr -d ' \r\n')
TRUNCATED="false"
[ "${FULL_SIZE:-0}" -gt "$MAX_BYTES" ] && TRUNCATED="true"

# JSON-escape the diff without a jq dependency: escape backslashes and quotes, turn
# tabs into \t, drop every other control character, then join lines with \n.
DIFF=$(git diff --cached --unified=3 2>/dev/null \
  | head -c "$MAX_BYTES" \
  | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/\\t/g' \
  | tr -d '\r' \
  | tr -d '\000-\010\013\014\016-\037' \
  | awk 'BEGIN{ORS=""} {print (NR==1 ? "" : "\\n") $0}')

FILE_COUNT=$(printf '%s\n' "$FILES" | awk 'NF' | wc -l | tr -d ' \r\n')

{
  printf '{\n'
  printf '  "capturedAt": "%s",\n' "$CAPTURED_AT"
  printf '  "source": "claude-code-hook",\n'
  printf '  "branch": "%s",\n' "$BRANCH"
  printf '  "author": "%s",\n' "$AUTHOR"
  printf '  "truncated": %s,\n' "$TRUNCATED"
  printf '  "files": [\n'
  printf '%s\n' "$FILES" | awk 'NF' \
    | awk -v n="$FILE_COUNT" '{gsub(/\\/,"\\\\"); gsub(/"/,"\\\""); printf "    \"%s\"%s\n", $0, (NR==n ? "" : ",")}'
  printf '  ],\n'
  printf '  "diff": "%s"\n' "$DIFF"
  printf '}\n'
} > "$PAYLOAD" 2>/dev/null || true

exit 0
