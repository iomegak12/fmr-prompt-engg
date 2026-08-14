---
description: "Full FMR review: quality checklist plus security audit, merged, deduped, and filed in one pass"
argument-hint: "[path | --staged | --all] [--file-only] [--no-file]"
allowed-tools: ["Bash", "Glob", "Grep", "Read", "Task", "Skill"]
---

# FMR full review

Both review disciplines against the same scope, filed once.

**Arguments:** `$ARGUMENTS`

## Flags

| Flag | Effect |
|---|---|
| `--file-only` | Skip reviewing. File the findings from the most recent review in this session, or from `.fmr/last-findings.json` if present. Use after the ticket server was down. |
| `--no-file` | Review and report only. Raise nothing. |

## Steps

1. **Resolve scope once** and pass the same resolved file list to both skills, so they
   cannot disagree about what was reviewed. Announce it in one line.

2. **Run both skills concurrently** — `fmr-code-review` and `fmr-security-review`.
   Each delegates to its own agents. Pass `--no-file` to both: filing happens once, at
   the end, not twice.

3. **Merge.** Combine both finding lists, then drop duplicates:
   - Same `file` and `line` reported by both skills → keep the **security** finding.
     A defect that is both a quality and a security issue is a security issue.
   - Same `ruleId` and `file` at different lines → keep both; they are separate sites.
   - An agent finding colliding with a skill finding at the same `file:line` → keep the
     agent's, which looked deeper, but keep the skill's `ruleId`.

4. **Sort** by severity: CRITICAL, HIGH, MEDIUM, LOW.

5. **Report** the merged list with counts by severity in the first line.

6. **File** by invoking the `fmr-ticketing` skill once with the merged list — unless
   `--no-file` was passed. It filters to MEDIUM+, dedupes against existing tickets,
   and reports what it created and updated.

7. **If the ticket server is unreachable**, the review still succeeded. Write the
   merged findings to `.fmr/last-findings.json` so `--file-only` can pick them up
   later, and tell the user that is what to run once the server is back.

## Note

Do not run the two skills sequentially and report twice. One scope, one merged list,
one filing pass, one report — that is the whole point of this command over running the
two separately.
