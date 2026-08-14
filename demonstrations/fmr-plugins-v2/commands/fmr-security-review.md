---
description: "Express/Node security audit against the 68-item FMR vulnerability catalogue"
argument-hint: "[path | --staged | --all] [--no-file]"
allowed-tools: ["Bash", "Glob", "Grep", "Read", "Task", "Skill"]
---

# FMR security review

Run the `fmr-security-review` skill.

**Arguments:** `$ARGUMENTS`

## Steps

1. Invoke the `fmr-security-review` skill, passing `$ARGUMENTS` through as the scope.
2. Let it build the middleware and route context before judging any handler — a
   finding reported without knowing what runs upstream is usually wrong.
3. Let it delegate to `fmr-injection-hunter` when the scope reads request input.
4. Every MEDIUM+ candidate must survive the skill's verification pass against the full
   file. Candidates that fail are discarded, not downgraded.
5. Unless `--no-file` was passed, hand the findings to the `fmr-ticketing` skill.

This command covers **vulnerabilities only**. For quality as well, `/fmr-review-all`
runs both in one pass.
