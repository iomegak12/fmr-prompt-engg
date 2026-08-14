# Node.js code-quality checklist (CQ-001 … CQ-026)

Derived from the Axioned Node.js code review checklist
(<https://handbook.axioned.com/learning/node/code-review-checklist/>).

Each rule gives: what to look for, how to find it, the severity band it may produce,
and what good looks like. Severity bands are ceilings — apply the definitions in
`../../fmr-ticketing/references/severity-model.md` and go lower when the concrete
scenario is weaker. A rule with no demonstrable failure scenario produces no finding.

Rules marked **→ agent** are the specialist agents' territory. Note them, but let the
agent own the depth.

---

## Dependencies

### CQ-001 — Insecure or outdated dependencies not audited
**Band:** MEDIUM · **Find:** absence of `npm audit` / `npm-check` / Dependabot config in CI (`.github/workflows/`, `package.json` scripts).
**Good:** an audit script wired into CI so a known CVE fails the build.
**Finding only when** the project has a CI config at all — otherwise report as advice, not a defect.

### CQ-005 — Unused dependencies still declared
**Band:** LOW · **Find:** entries in `package.json` dependencies with no `require`/`import` anywhere in `src/`.
**Why it matters:** every unused package is install-time script execution and audit surface for no benefit.
**Good:** `npx depcheck` clean.

### CQ-021 — Third-party packages unmaintained
**Band:** MEDIUM · **Find:** direct dependencies whose last publish is years old, or that are deprecated. Flag `request`, `node-uuid`, and similar abandonware.
**Good:** actively released alternatives — `axios`/`undici` over `request`, `crypto.randomUUID()` over `uuid` on modern Node.

## Error handling

### CQ-002 — Async errors not handled with async/await or promises
**Band:** MEDIUM · **Find:** callback pyramids, `.then()` without `.catch()`, `await` in a route handler with no surrounding try/catch and no wrapper.
**Good:** `await` inside try/catch, or an `asyncHandler(fn)` wrapper forwarding rejections to `next()`.
**Bad:**

    router.get('/x', async (req, res) => {
      const r = await svc.get()     // rejection is unhandled — process-level warning, request hangs
      res.json(r)
    })

### CQ-003 — Operational and programmer errors not distinguished
**Band:** MEDIUM · **Find:** one catch block treating a validation error and a `TypeError` identically; no `AppError` / `isOperational` concept anywhere.
**Good:** a base error class carrying `isOperational`. Operational errors become 4xx responses; programmer errors are logged and become a generic 500, and may justify a restart.
→ agent: `fmr-api-contract-reviewer`

### CQ-004 — Error handling scattered instead of centralised
**Band:** MEDIUM · **Find:** repeated `res.status(500).json(...)` across multiple controllers; no terminal four-argument error middleware.
**Good:** exactly one error-handling middleware registered last, with all handlers calling `next(err)`.
→ agent: `fmr-api-contract-reviewer`

### CQ-011 — Error messages leak internals
**Band:** MEDIUM · **Find:** `err.stack`, raw `err.message`, `err.sql`, or driver error objects reaching a response body.
**Good:** log the detail server-side against a correlation id; return a generic message plus that id.
→ agent: `fmr-api-contract-reviewer`

## Structure and style

### CQ-006 — Shared helpers not extracted
**Band:** LOW · **Find:** the same function body duplicated across modules while a `utils/` or `helpers/` directory already exists.
**Good:** one implementation in `src/utils/`, imported by callers.

### CQ-007 — `var` used instead of `let`/`const`
**Band:** LOW · **Find:** `\bvar\s+` under `src/`.
**Good:** `const` by default, `let` only when reassigned.

### CQ-016 — Non-modular, non-functional code
**Band:** LOW · **Find:** functions past roughly 80 lines mixing routing, validation, business logic and persistence; controllers containing raw SQL.
**Good:** route → controller → service → repository, each layer with one responsibility.

### CQ-022 — Inconsistent formatting
**Band:** LOW · **Find:** no `.prettierrc` or `.editorconfig`, or files visibly deviating from one that exists.
**Good:** Prettier in a pre-commit hook, so formatting never becomes a review topic.

### CQ-019 — APIs undocumented
**Band:** LOW · **Find:** exported route handlers and service functions with no JSDoc; no OpenAPI document.
**Good:** JSDoc on public functions, and an OpenAPI spec for the HTTP surface.
→ agent: `fmr-api-contract-reviewer`

## Configuration and secrets

### CQ-008 — Sensitive data hardcoded instead of read from `.env`
**Band:** CRITICAL · **Find:** string literals assigned to names matching `secret|token|password|apikey|api_key|private_key|connection_string`; connection URIs with inline credentials; a committed `.env`.
**Good:** `process.env.X` read through a validated config module. `.env` gitignored, `.env.example` committed with empty values.

This is the highest-value rule in the quality list. Any real secret in source is CRITICAL and gets filed.

## Security controls

Surface-level here; depth belongs to `fmr-security-review`.

### CQ-009 — Input not validated
**Band:** HIGH · **Find:** `req.body` / `req.params` / `req.query` consumed with no schema validation (zod, joi, express-validator, celebrate).
**Good:** a validation middleware per route that rejects unknown keys.
→ agent: `fmr-injection-hunter`

### CQ-010 — Helmet not applied
**Band:** MEDIUM · **Find:** `helmet` missing from `package.json`, or present but never registered with `app.use`.
**Good:** `app.use(helmet())` registered before routes.

### CQ-012 — Passwords not hashed with bcrypt
**Band:** CRITICAL · **Find:** password fields persisted after md5/sha1/sha256, or not hashed at all; bcrypt with fewer than 10 rounds.
**Good:** bcrypt at cost 12 or above, or argon2id. Comparison via `bcrypt.compare`, never `===`.

### CQ-015 — Endpoints not rate limited
**Band:** MEDIUM · **Find:** no `express-rate-limit` or `rate-limiter-flexible`; or a global limiter with no stricter limit on `/login`, `/register`, `/forgot-password`.
**Good:** a global limiter plus a tight per-IP limiter on authentication routes.

## Runtime and operations

### CQ-013 — No process manager or auto-restart
**Band:** MEDIUM · **Find:** no PM2 ecosystem file, no restart policy in `docker-compose.yml`, no systemd unit — the app dies permanently on an uncaught exception.
**Good:** PM2 in cluster mode, or an orchestrator restart policy.

### CQ-014 — No monitoring or structured logging
**Band:** MEDIUM · **Find:** `console.log` as the only logging; no request ids; no health endpoint; no metrics.
**Good:** pino or winston emitting JSON with a correlation id per request, plus a health endpoint.

### CQ-017 — Connections and streams not closed
**Band:** MEDIUM · **Find:** `createReadStream` / `createWriteStream` with no close or finally; pool clients checked out without `release()` in a finally; no graceful shutdown on SIGTERM.
**Good:** `finally { client.release() }`; `pipeline()` over manual `.pipe()`; a shutdown handler draining the pool.
→ agent: `fmr-perf-query-reviewer`

### CQ-023 — No production database backup strategy
**Band:** MEDIUM · **Find:** no backup job, dump script, or documented restore procedure for a project that clearly runs a production database.
**Good:** scheduled dumps with a tested restore path, documented in the runbook.
**Only report when** the repository plausibly owns its deployment. Do not file this against a library.

## Performance and queries

### CQ-018 — Independent async calls awaited sequentially
**Band:** MEDIUM · **Find:** consecutive `await` statements whose results do not feed each other.
**Bad:**

    const user  = await db.getUser(id)
    const prefs = await db.getPrefs(id)    // independent — should run concurrently

**Good:** `const [user, prefs] = await Promise.all([db.getUser(id), db.getPrefs(id)])`
→ agent: `fmr-perf-query-reviewer`

### CQ-020 — Queries not backed by indexes
**Band:** MEDIUM · **Find:** filters or sorts on columns/fields with no index in migrations or schema definitions; a query inside a loop (N+1).
**Good:** an index for every hot-path predicate and sort key; joins or a batched `IN (...)` instead of per-row queries.
→ agent: `fmr-perf-query-reviewer`

## MongoDB aggregation

### CQ-024 — `$unwind` without `preserveNullAndEmptyArrays`
**Band:** MEDIUM · **Find:** `$unwind` on a field that may be missing or empty with no options object — those documents are silently dropped.
**Good:** `{ $unwind: { path: "$items", preserveNullAndEmptyArrays: true } }`
**Scenario to state:** which documents disappear from the result, and what the user sees as a consequence.
→ agent: `fmr-perf-query-reviewer`

### CQ-025 — Aggregations never profiled with `explain`
**Band:** LOW · **Find:** complex pipelines with no evidence of `explain()` analysis and no supporting index.
**Good:** a `COLLSCAN` on a large collection is understood and indexed away.
→ agent: `fmr-perf-query-reviewer`

### CQ-026 — `$match`, `$limit`, `$skip` applied late in the pipeline
**Band:** MEDIUM · **Find:** `$lookup`, `$unwind` or `$group` preceding the `$match` that narrows the document set.
**Good:** `$match` first, so an index can serve it and later stages process fewer documents.
**Bad:**

    [ { $lookup: {...} }, { $unwind: "$o" }, { $match: { status: "ACTIVE" } } ]
    // joins the whole collection, then throws most of it away

→ agent: `fmr-perf-query-reviewer`

---

## Applicability

Skip rules that do not apply rather than reporting them as passing:

- No MongoDB → CQ-024, CQ-025, CQ-026 do not apply.
- No SQL database → the index half of CQ-020 does not apply.
- A library rather than a service → CQ-013, CQ-014, CQ-023 do not apply.
- No authentication → CQ-012 does not apply.

Never report a rule as a finding on the grounds that you could not verify it. Absence
of evidence in a partial diff is not a defect — say what you could not check instead.
