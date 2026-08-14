---
description: "Node.js/Express code-quality review against the 26-item FMR checklist"
argument-hint: "[path | --staged | --all] [--no-file]"
allowed-tools: ["Bash", "Glob", "Grep", "Read", "Task", "Skill"]
---

# FMR code review

Run the `fmr-code-review` skill.

**Arguments:** `$ARGUMENTS`

## Steps

1. Invoke the `fmr-code-review` skill, passing `$ARGUMENTS` through as the scope.
   The skill resolves scope itself: an explicit path wins, then `--staged`, then
   `--all`, then staged → unstaged → whole repo when nothing was given.
2. Let the skill delegate to `fmr-perf-query-reviewer` and
   `fmr-api-contract-reviewer` where the scope warrants it.
3. Unless `--no-file` was passed, hand the findings to the `fmr-ticketing` skill so
   MEDIUM and HIGH findings become tickets.

This command covers **quality only**. If the user also wants vulnerabilities checked,
tell them `/fmr-review-all` runs both in one pass rather than running the security
review yourself.
