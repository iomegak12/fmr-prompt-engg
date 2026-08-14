# Severity model and finding schema

The single source of truth for severity across `fmr-code-review`,
`fmr-security-review`, and all three review agents. Cite rule ids from here; do not
invent parallel severity vocabulary.

## The finding schema

Every finding — from a skill or an agent — is a record with exactly these fields:

| Field | Required | Notes |
|---|---|---|
| `severity` | yes | `CRITICAL` \| `HIGH` \| `MEDIUM` \| `LOW` |
| `ruleId` | yes | e.g. `SEC-INJ-002`, `CQ-018` |
| `source` | yes | `security` or `quality` — decides the fingerprint prefix |
| `file` | yes | Repo-relative, forward slashes |
| `line` | yes | First offending line; a range is fine (`42-51`) |
| `claim` | yes | One sentence. What is wrong, not why it matters |
| `scenario` | yes | Concrete: inputs or state → the bad outcome |
| `fix` | yes | What to change. A code snippet when it is short |
| `snippet` | no | Up to ~8 lines of the offending code |

**A finding with no concrete `scenario` is discarded, not downgraded.** This is the
main defence against ticket spam. "This looks risky" is not a scenario;
"`GET /orders/:id` with another user's id returns their order because no ownership
check runs between the route and the query" is.

## Levels

| Severity | Files a ticket? | Definition | Examples |
|---|---|---|---|
| `CRITICAL` | yes | Remotely exploitable with no authentication, or direct exposure of secrets or user data | Hardcoded secret in source; SQL/NoSQL injection on an unauthenticated route; `jwt.verify` accepting `alg: none`; RCE via `child_process` on user input |
| `HIGH` | yes | Exploitable with low privilege or one realistic precondition | IDOR; missing role check on an admin route; SSRF; prototype pollution via deep merge; CORS reflecting origin with credentials |
| `MEDIUM` | yes | Needs chaining to exploit, or a defence-in-depth control is absent, or a performance defect that degrades production | No rate limiting; no Helmet; stack traces in responses; unbounded request body; missing query/HTTP timeouts; N+1 queries; unindexed hot-path query |
| `LOW` | **no** | Style and maintainability | `var` over `let`/`const`; inconsistent formatting; missing JSDoc; helper not extracted to `utils/` |

LOW findings are printed in the review output but never filed. Reporting them is
useful; ticketing them is noise.

## Mapping to MCP priority

The ticket server exposes only `LOW | MEDIUM | HIGH` — there is no `CRITICAL`.

| Internal severity | MCP `priority` |
|---|---|
| `CRITICAL` | `HIGH` |
| `HIGH` | `HIGH` |
| `MEDIUM` | `MEDIUM` |
| `LOW` | not filed |

Because `CRITICAL` and `HIGH` collapse into the same priority, the ticket body must
always carry the true severity on its first line (`Severity: CRITICAL`) so triage
can still tell them apart.

## Ticket fingerprint

The fingerprint is the ticket title. It exists so `search_tickets(query=...)` can
find a prior report of the same defect.

```
[FMR-<SEC|CQ>-<ruleId>] <repo-relative-path> — <claim>
```

Examples:

```
[FMR-SEC-AUTH-003] src/routes/auth.js — JWT verified without an algorithm allowlist
[FMR-CQ-018] src/services/order.js — sequential awaits on independent DB calls
```

Rules:

- Prefix is `FMR-SEC-` when `source` is `security`, `FMR-CQ-` when `quality`.
- The bracketed segment plus the path is the **search key**. It must be stable
  across runs — never include line numbers, commit shas, or timestamps in it, since
  those change on every edit and would defeat dedup.
- Title is capped at 200 characters by the server. Truncate the `claim` (not the
  bracketed id and not the path) with a trailing `…` to fit.

## Severity escalation on recurrence

If a finding recurs and the new severity is higher than the open ticket's priority,
raise the ticket's `priority`. Never lower it automatically — a human may have
raised it deliberately.
