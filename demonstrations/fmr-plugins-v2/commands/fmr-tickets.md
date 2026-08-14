---
description: "List and summarise the tickets raised by FMR reviews"
argument-hint: "[open | stats | mine | <search text>]"
allowed-tools: ["Bash", "Read", "Skill"]
---

# FMR tickets

Query the FMR Developer Ticket Management server for tickets this plugin raised.

**Arguments:** `$ARGUMENTS`

## Modes

| Argument | Action |
|---|---|
| *(none)* or `open` | `search_tickets(query="[FMR-", status="OPEN", limit=50)` |
| `stats` | `get_ticket_statistics()`, then note how many of the returned tickets carry the `[FMR-` title prefix |
| `mine` | As `open`, plus `registered_by` = `git config user.name` |
| anything else | Treat as free text: `search_tickets(query="<text>", limit=50)` |

## Filtering

`search_tickets` matches `query` against title **and** description, and has no prefix
operator. `query="[FMR-"` is therefore a substring match that can return tickets which
merely mention the string. **Filter the results to those whose title actually starts
with `[FMR-`** before displaying anything.

## Output

One table, newest first:

| Ticket | Priority | Status | Rule | File | Raised by | Title |
|---|---|---|---|---|---|---|
| FMR-TKT-0000042 | HIGH | OPEN | SEC-AUTHZ-001 | src/routes/orders.js | iomegak12 | Order fetched by id with no ownership predicate |

Parse `Rule` and `File` out of the title's fingerprint. Follow with a one-line count by
priority.

For `stats`, show the server's totals by status, priority, and assignee, then state how
many are plugin-raised versus human-raised.

## If the server is unreachable

Say so in one line with the URL, note that `FMR_MCP_URL` can point elsewhere, and stop.
Do not retry in a loop.

## Rules

- Read-only. Never close, reassign, or edit a ticket from this command — closing is a
  human decision, and this command is for looking.
- If the user asks to close one, confirm the ticket id and the resolution first, then
  call `close_ticket` explicitly.
