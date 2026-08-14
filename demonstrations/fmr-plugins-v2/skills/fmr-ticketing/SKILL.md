---
name: fmr-ticketing
description: File Node.js/Express code-review and security-review findings as developer tickets on the FMR Developer Ticket Management MCP server. Use after fmr-code-review or fmr-security-review has produced findings, or when the user asks to raise, file, log, or dedupe tickets for review findings, or asks what tickets the reviews have created. Handles severity mapping, duplicate detection, and graceful degradation when the ticket server is unreachable.
version: 0.1.0
---

# FMR ticketing

The only component in this plugin that talks to the ticket server. Reviews produce
findings; this skill decides which become tickets and files them without creating
duplicates.

Read `references/severity-model.md` before doing anything else — it defines the
finding schema, the severity levels, and the fingerprint grammar this skill depends
on.

## MCP surface

Server: `fmr-ticketing` (streamable HTTP, `${FMR_MCP_URL:-http://localhost:8005/mcp}`).
Tools appear as `mcp__fmr-ticketing__<name>`.

| Tool | Signature |
|---|---|
| `register_ticket` | `(title, description, registered_by, priority?, handled_by?, remarks?)` |
| `get_ticket` | `(ticket_id)` |
| `search_tickets` | `(query?, registered_by?, handled_by?, status?, priority?, from_date?, to_date?, limit=20, offset=0)` |
| `get_ticket_statistics` | `()` |
| `update_ticket` | `(ticket_id, title?, description?, priority?, status?, handled_by?, remarks?)` |
| `close_ticket` | `(ticket_id, closed_by, remarks)` |

Constraints that will bite if ignored:

- `priority` is `LOW | MEDIUM | HIGH` only. `CRITICAL` maps to `HIGH`.
- `status` is `OPEN | IN_PROGRESS | CLOSED`. Ticket ids look like `FMR-TKT-0000001`.
- `title` is 3–200 characters; `description` and `remarks` are at least 3.
- A `CLOSED` ticket cannot be edited. Reopen it with
  `update_ticket(id, status="OPEN")` first, or leave it closed and file fresh.
- `search_tickets` matches `query` case-insensitively against title **and**
  description, so a fingerprint search can produce false hits from the body — always
  confirm the match on the title.

## Procedure

### 1. Filter

Drop every finding below `MEDIUM`. Drop any finding without a concrete `scenario`.
If nothing survives, report "no ticketable findings" and stop — do not call the MCP
server at all.

### 2. Resolve the reporter

In order, first that yields a non-empty value:

1. `git config user.name`
2. `$FMR_REVIEW_AUTHOR`
3. the literal `fmr-plugin-v2`

Resolve this **once** per run, not per finding.

### 3. Check the server

Make one cheap call — `get_ticket_statistics()`. If it fails, go to
**Degraded mode** below and do not attempt any further MCP calls this run.

### 4. Per finding: search, then file or update

Compute the fingerprint per `references/severity-model.md`.

Search for a prior report using the stable part of the fingerprint — the bracketed
rule id plus the file path, **not** the claim text:

```
search_tickets(query="[FMR-SEC-AUTH-003] src/routes/auth.js", status="OPEN", limit=5)
search_tickets(query="[FMR-SEC-AUTH-003] src/routes/auth.js", status="IN_PROGRESS", limit=5)
```

Confirm a hit by checking the returned ticket's **title** starts with the same
bracketed id and path. A body-only match is not a duplicate.

**Match found** — do not create a second ticket:

```
update_ticket(
  ticket_id = <id>,
  remarks   = "Recurred on <commit sha or 'working tree'> at <file>:<line>. Severity <SEVERITY>. <one-line scenario>",
  priority  = <higher of existing and new; omit if unchanged>
)
```

Never lower an existing priority. Never rewrite `title` or `description` on a
recurrence — the remarks trail is the history.

**No match** — create it:

```
register_ticket(
  title         = <fingerprint, truncated to 200 chars>,
  description   = <body, format below>,
  registered_by = <reporter from step 2>,
  priority      = <mapped MCP priority>
)
```

Leave `handled_by` unset. Auto-filed tickets are unassigned; assignment is a human
decision.

### 5. Report

Print one table, always, whether or not filing succeeded:

| Finding | Severity | File:line | Ticket | Action |
|---|---|---|---|---|
| JWT algorithm not pinned | CRITICAL | src/routes/auth.js:31 | FMR-TKT-0000042 | created |
| No rate limiting on /login | MEDIUM | src/app.js:18 | FMR-TKT-0000019 | updated |
| `var` in helper | LOW | src/utils/fmt.js:4 | — | not filed (LOW) |

## Ticket body format

```
Severity: CRITICAL
Rule: SEC-AUTH-003 (OWASP API2:2023 Broken Authentication)
Location: src/routes/auth.js:31

WHAT
<claim — one sentence>

FAILURE SCENARIO
<concrete inputs or state, then the bad outcome>

CODE
<up to ~8 lines of the offending snippet>

SUGGESTED FIX
<what to change; short snippet if it helps>

--
Raised automatically by fmr-plugin-v2 from a <security|quality> review.
```

`Severity:` must be the true internal severity, since `CRITICAL` and `HIGH` share
one MCP priority and would otherwise be indistinguishable.

## Degraded mode

When the server is unreachable, the review still succeeded — only filing failed.

1. Say so in one line: `Ticket server unreachable at <url> — findings not filed.`
2. Print the full findings table with `Action = would file (server down)`.
3. Print each would-be ticket's title and priority so nothing is lost.
4. Tell the user: start the server, then re-run with `/fmr-review-all --file-only`.

Never fail the review, never retry in a loop, never partially file. If the server
dies mid-run, stop filing, keep the tickets already created, and report exactly
which findings were filed and which were not.

## Listing tickets

For `/fmr-tickets`, filter to this plugin's tickets by the title prefix:

- open — `search_tickets(query="[FMR-", status="OPEN", limit=50)`
- mine — same, plus `registered_by=<resolved reporter>`
- stats — `get_ticket_statistics()`, then note how many titles carry the `[FMR-` prefix

`search_tickets` has no prefix operator, so `query="[FMR-"` is a substring match and
may return tickets that merely mention the string. Filter the results by actual
title prefix before displaying.

## Rules

- Never call `close_ticket` automatically. A finding disappearing from a diff does
  not mean it was fixed — it may just be outside the reviewed scope. Closing is a
  human decision.
- Never file LOW findings, even if asked to "file everything" — say they were
  reported inline instead and offer to raise a single rollup ticket if the user
  genuinely wants them tracked.
- One ticket per distinct finding. Do not batch unrelated findings into one ticket.
