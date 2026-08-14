---
name: fmr-security-review
description: Audit Node.js and Express REST APIs against a 68-item vulnerability catalogue covering authentication and JWT handling, broken object and function level authorization, IDOR, SQL and NoSQL injection, command injection, prototype pollution, path traversal, SSRF, CORS, hardcoded secrets, rate limiting, file upload, dependency CVEs, sensitive data in logs, race conditions, and container hardening. Use when the user asks for a security review, vulnerability check, penetration or OWASP audit of backend code, or asks whether an API is safe to deploy to production. Produces severity-tagged findings and files MEDIUM and HIGH ones as tickets.
version: 0.1.0
---

# FMR Node.js security review

Audits Express REST APIs against a fixed 68-rule catalogue mapped to the OWASP API
Security Top 10 and OWASP Top 10.

This skill covers **vulnerabilities**. Maintainability and performance belong to
`fmr-code-review`; run `/fmr-review-all` when both matter.

## Step 1 — Determine scope

Use the first that applies:

1. An explicit path or glob in the request or `$ARGUMENTS`.
2. `--staged` → `git diff --cached --name-only`.
3. `--all` → all `.js`/`.mjs`/`.cjs`/`.ts` under `src/` (or repo root), plus
   `package.json`, `Dockerfile`, `docker-compose.yml`, and CI workflows. Exclude
   `node_modules`, `dist`, `build`, `coverage`.
4. No argument → staged, then unstaged, then `--all`.

A hook-supplied diff at `.fmr/pending-review.json` overrides all of the above.

State the resolved scope in one line. If empty, say so and stop.

## Step 2 — Build the security context

Do this before judging any handler. Most false positives come from reviewing a route
without knowing what runs upstream of it.

Read and note:

- **Middleware chain** — every `app.use` in the bootstrap, in order. Which are global?
  Is `helmet` there? A rate limiter? A body parser with a `limit`? A `cors()` config?
- **Auth middleware** — where is it defined, and which routers apply it with
  `router.use` versus per route?
- **Route inventory** — for each route: method, path, middleware chain, whether it
  mutates state, and whether it reads request-controlled input.
- **Data access layer** — driver or ORM, and whether queries are parameterised by construction.
- **`package.json`** — presence or absence of `helmet`, `bcrypt`/`argon2`,
  `express-rate-limit`, a validator, `cors`, `multer`, `jsonwebtoken`.
- **Deployment config** — `Dockerfile`, `docker-compose.yml`, `engines.node`.

## Step 3 — Apply the catalogue

Load `references/vulnerability-catalogue.md` and work groups A–J against the scoped
files.

Give priority to the groups that produce real findings most often in Express codebases:

1. **B — Authorization.** Trace every resource route from `req.params.id` to the query
   and check for an ownership or tenant predicate. IDOR is the most common genuine finding.
2. **C — Injection.** Every path from `req.*` to a sink.
3. **D — Configuration and secrets.** A hardcoded credential is CRITICAL and unambiguous.
4. **A — Authentication.** JWT verification options, password hashing, token lifetime.

Produce findings in the schema from
`../fmr-ticketing/references/severity-model.md`, with `source: "security"`.

## Step 4 — Delegate the injection pass

When the scope contains any handler reading `req.body`, `req.params`, `req.query`,
`req.headers`, or an uploaded file, run the `fmr-injection-hunter` agent on those
files in parallel with your own pass. Give it the file list and the data-access
context from step 2.

Merge its findings with yours. On a same-`file:line` collision, keep the agent's
version and the catalogue's `ruleId`.

## Step 5 — Verify. This step is mandatory.

Every candidate at MEDIUM or above is re-checked against the **full file and its
middleware chain** before it can be filed. A finding that fails verification is
**discarded, not downgraded**.

Check specifically:

- **Is the vulnerable path reachable?** A missing authz check is not a finding if
  `router.use(requireAuth, requireOwner)` covers it. A missing `helmet()` in a route
  file is not a finding if it is registered globally.
- **Is the input actually attacker-controlled?** Trace the value to its origin. A
  concatenated query built from an internal enum is not injection.
- **Does a framework default already mitigate it?** Parameterised-by-construction ORM
  calls are not SQL injection. Express's default 100kb JSON limit exists even when
  `limit` is unset — that changes SEC-RES-002's severity and scenario.
- **Is it dead or test code?** A vulnerable pattern in a test fixture is not a
  production finding — but a real credential in a test file still is.

Then write the scenario. If you cannot state concrete inputs or state producing a
concrete bad outcome, there is no finding. "Could be exploited" is not a scenario.

## Step 6 — Report and file

Print all findings grouped by severity, highest first:

    [SEC-AUTHZ-001] HIGH  src/routes/orders.js:24
    Order fetched by id with no ownership predicate.
    Scenario: an authenticated user calling GET /orders/1041 receives another
              customer's order — id is used directly and req.user is never
              referenced in the query.
    Fix: repo.findOne({ id, customerId: req.user.id }) and 404 on no match.

Then invoke the `fmr-ticketing` skill with the full finding list. It filters to
MEDIUM+, dedupes, and files. Never call the MCP tools directly from this skill.

Skip filing when the user passed `--no-file` or asked to just review.

## Output discipline

- Lead with the counts by severity.
- No finding without a `file:line` and a scenario.
- A clean review is stated plainly, naming what was checked and which groups were
  skipped as inapplicable.
- List what you could not verify — routes outside scope, runtime-only behaviour,
  infrastructure not represented in the repo — separately from findings.
- Never inflate severity to make a review look productive. The value of this skill is
  that a HIGH means something.
