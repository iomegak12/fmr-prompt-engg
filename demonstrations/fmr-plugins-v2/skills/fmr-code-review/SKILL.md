---
name: fmr-code-review
description: Review Node.js and Express code against a 26-item quality checklist covering async error handling, centralised error middleware, dependency hygiene, secrets in .env, Helmet, bcrypt, rate limiting, PM2 and monitoring, connection cleanup, Promise.all opportunities, database indexes, and MongoDB aggregation ordering. Use when the user asks for a Node.js or Express code review, a quality check before committing or opening a PR, or asks whether backend code follows the FMR or Axioned checklist. Produces severity-tagged findings and files MEDIUM and HIGH ones as tickets.
version: 0.1.0
---

# FMR Node.js code review

Applies a fixed 26-rule quality checklist to Node.js/Express code, so the same review
happens the same way every time.

This skill covers **code quality**. Vulnerabilities are `fmr-security-review`'s job —
when both matter, run `/fmr-review-all` rather than guessing which one applies.

## Step 1 — Determine scope

Use the first that applies:

1. An explicit path or glob in the user's request or `$ARGUMENTS`.
2. `--staged` → `git diff --cached --name-only`.
3. `--all` → every `.js`/`.mjs`/`.cjs`/`.ts` file under `src/` (or the repo root if
   there is no `src/`), excluding `node_modules`, `dist`, `build`, `coverage`.
4. No argument → staged changes; if the index is empty, unstaged changes
   (`git diff --name-only`); if the tree is clean, fall back to `--all` and say so.

State the resolved scope in one line before reviewing. If it is empty, say so and stop.

A hook-supplied diff at `.fmr/pending-review.json` overrides all of the above — review
exactly the files it names.

## Step 2 — Establish project context

Cheap, and it prevents most false positives. Read:

- `package.json` — dependencies (is `helmet` / `bcrypt` / a rate limiter / a validator
  present at all?), scripts, engines.
- The Express bootstrap (`app.js`, `server.js`, `src/app.js`, `src/bootstrap/*`) —
  what middleware is registered globally, and in what order.
- Any `.prettierrc`, `.eslintrc*`, `.env.example`, `ecosystem.config.js`,
  `docker-compose.yml`, CI workflow files.

This tells you which rules apply. A rule that cannot apply is skipped silently, not
reported as passing.

## Step 3 — Apply the checklist

Load `references/quality-checklist.md` and work through CQ-001 … CQ-026 against the
scoped files.

Produce findings in the schema defined in
`../fmr-ticketing/references/severity-model.md`: `severity`, `ruleId`, `source:
"quality"`, `file`, `line`, `claim`, `scenario`, `fix`, optional `snippet`.

## Step 4 — Delegate the deep passes

Run these concurrently when the scope warrants them. Give each agent the resolved file
list and tell it to return findings in the shared schema.

| Condition in scope | Agent |
|---|---|
| Any query, ORM call, aggregation, stream, or connection pool use | `fmr-perf-query-reviewer` |
| Any route handler, controller, or error middleware | `fmr-api-contract-reviewer` |

Do not run them on a scope they have nothing to say about — an agent with no target is
wasted latency.

Merge their findings with yours. Where an agent and the checklist report the same
defect at the same `file:line`, keep the agent's version — it looked deeper — and keep
the checklist's `ruleId`.

## Step 5 — Verify before filing

For every candidate at MEDIUM or above, open the **full file**, not just the diff hunk,
and confirm the defect is real:

- A missing check in a handler is not a finding if a `router.use(...)` upstream applies it.
- Sequential awaits are not a finding if the second call consumes the first's result.
- A missing `helmet()` in one file is not a finding if it is registered in the bootstrap.
- A hardcoded-looking secret is not a finding if it is an obvious test fixture in a
  test file — though a real credential in a test file still is.

Drop anything you cannot pin to a concrete failure scenario. Do not downgrade it to
LOW to keep it alive — discard it.

## Step 6 — Report and file

Print all findings including LOW, grouped by severity, each as:

    [CQ-018] MEDIUM  src/services/order.js:42
    Sequential awaits on two independent database calls.
    Scenario: every GET /orders/:id pays both round trips serially — roughly 180ms
              instead of 95ms under current pool latency.
    Fix: const [order, items] = await Promise.all([...])

Then invoke the `fmr-ticketing` skill with the full finding list. It filters to
MEDIUM+, dedupes against existing tickets, and files. Do not call the MCP tools from
this skill directly — filing lives in exactly one place.

Skip the filing step when the user passed `--no-file`, or when they asked to "just
review" or "don't raise tickets".

## Output discipline

- Lead with the counts: `4 findings — 1 CRITICAL, 2 MEDIUM, 1 LOW`.
- No finding without a `file:line`.
- If the review was clean, say so plainly and name what you checked. Do not pad with
  observations that are not findings.
- Say what you could not check — an unreadable file, a rule needing runtime evidence,
  a dependency you could not resolve.
