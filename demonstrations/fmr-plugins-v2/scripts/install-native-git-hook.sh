#!/usr/bin/env bash
#
# install-native-git-hook.sh — opt-in installer.
#
# Claude Code's plugin hooks only see commits Claude Code itself runs. This installs a
# native git post-commit hook so commits made from a terminal or an editor's Git panel
# also queue an FMR review, picked up at the next Claude Code SessionStart.
#
# Never run automatically. Writing into someone's .git/hooks uninvited is not something
# a plugin should do.
#
# Usage:
#   bash install-native-git-hook.sh [repo-path]      # install (default: cwd)
#   bash install-native-git-hook.sh --uninstall [repo-path]

set -eu

MARKER="# >>> fmr-plugin-v2 post-commit >>>"

UNINSTALL=0
if [ "${1:-}" = "--uninstall" ]; then
  UNINSTALL=1
  shift
fi

REPO="${1:-$PWD}"
cd "$REPO"

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "Not a git repository: $REPO" >&2
  exit 1
fi

HOOK_DIR="$(git rev-parse --git-path hooks)"
HOOK="$HOOK_DIR/post-commit"

# ------------------------------------------------------------------ uninstall --

if [ "$UNINSTALL" = "1" ]; then
  if [ ! -f "$HOOK" ]; then
    echo "No post-commit hook present — nothing to remove."
    exit 0
  fi
  if ! grep -qF "$MARKER" "$HOOK"; then
    echo "post-commit exists but was not installed by fmr-plugin-v2 — leaving it alone." >&2
    exit 1
  fi
  rm -f "$HOOK"
  echo "Removed the fmr-plugin-v2 post-commit hook from $HOOK"
  exit 0
fi

# -------------------------------------------------------------------- install --

# Refuse to clobber a hook somebody else wrote. Overwriting a build or lint hook
# silently would be worse than not installing at all.
if [ -f "$HOOK" ] && ! grep -qF "$MARKER" "$HOOK"; then
  echo "A post-commit hook already exists at:" >&2
  echo "  $HOOK" >&2
  echo "It was not written by fmr-plugin-v2, so it has been left untouched." >&2
  echo "Merge this snippet into it manually, or move it aside and re-run:" >&2
  echo >&2
  echo "  git show --name-only --format= HEAD | grep -E '\\.(js|mjs|cjs|jsx|ts|tsx)\$' > .fmr/pending-native.txt" >&2
  exit 1
fi

mkdir -p "$HOOK_DIR"

cat > "$HOOK" <<'HOOKEOF'
#!/usr/bin/env bash
# >>> fmr-plugin-v2 post-commit >>>
# Queues an FMR code and security review for the commit just made. Advisory only:
# this hook records and exits, it never rejects or amends anything.
set -u
exit_clean() { exit 0; }
trap exit_clean ERR

ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
STATE_DIR="$ROOT/.fmr"
PAYLOAD="$STATE_DIR/pending-review.json"

FILES=$(git show --name-only --format= HEAD 2>/dev/null \
  | tr -d '\r' \
  | grep -E '\.(js|mjs|cjs|jsx|ts|tsx)$|(^|/)package\.json$|(^|/)\.env' || true)
[ -z "$FILES" ] && exit 0

mkdir -p "$STATE_DIR" 2>/dev/null || exit 0

# Git on Windows can hand back CRLF, and a name containing a quote or backslash would
# break the JSON. Scrub every captured scalar.
scrub() { tr -d '\r\n' | tr -d '\000-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

SHA=$(git rev-parse --short HEAD 2>/dev/null | scrub); [ -z "$SHA" ] && SHA=unknown
BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null | scrub); [ -z "$BRANCH" ] && BRANCH=unknown
AUTHOR=$(git config user.name 2>/dev/null | scrub)
[ -z "$AUTHOR" ] && AUTHOR=$(printf '%s' "${FMR_REVIEW_AUTHOR:-fmr-plugin-v2}" | scrub)
AT=$(date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null | scrub); [ -z "$AT" ] && AT=unknown
N=$(printf '%s\n' "$FILES" | awk 'NF' | wc -l | tr -d ' \r\n')

{
  printf '{\n'
  printf '  "capturedAt": "%s",\n' "$AT"
  printf '  "source": "native-git-hook",\n'
  printf '  "commit": "%s",\n' "$SHA"
  printf '  "branch": "%s",\n' "$BRANCH"
  printf '  "author": "%s",\n' "$AUTHOR"
  printf '  "truncated": false,\n'
  printf '  "files": [\n'
  printf '%s\n' "$FILES" | awk 'NF' \
    | awk -v n="$N" '{gsub(/\\/,"\\\\"); gsub(/"/,"\\\""); printf "    \"%s\"%s\n", $0, (NR==n ? "" : ",")}'
  printf '  ],\n'
  printf '  "diff": ""\n'
  printf '}\n'
} > "$PAYLOAD" 2>/dev/null || true

exit 0
# <<< fmr-plugin-v2 post-commit <<<
HOOKEOF

chmod +x "$HOOK" 2>/dev/null || true

echo "Installed the fmr-plugin-v2 post-commit hook at:"
echo "  $HOOK"
echo
echo "Commits made outside Claude Code now queue a review in .fmr/pending-review.json,"
echo "picked up at the start of your next Claude Code session."
echo
echo "Add this to .gitignore if it is not there already:"
echo "  .fmr/"
echo
echo "Remove it with: bash install-native-git-hook.sh --uninstall"
