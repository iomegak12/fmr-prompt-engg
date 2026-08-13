# FMR Developer Ticket Management — MCP Server

A developer ticket management system exposed over the **Model Context Protocol**, built with
[FastMCP](https://gofastmcp.com) v3. It serves Streamable HTTP on port **8005**, stores tickets in
SQLite, and exposes all three MCP primitives — **6 tools**, **6 resources**, **4 prompts**.

---

## Quick start

```bash
uv sync                     # install dependencies
cp .env.example .env        # optional — sensible defaults are built in
uv run main.py              # start the server on http://127.0.0.1:8005
```

On first run the database is created at `data/fmr_tickets.db` and seeded with 12 demo tickets.

Verify it is alive:

```bash
curl http://127.0.0.1:8005/health
# {"status":"ok","server":"FMR Developer Ticket Management","version":"1.0.0","mcp_endpoint":"/mcp","tickets":12}
```

Run the end-to-end check (server must already be running, use a second terminal):

```bash
uv run python scripts/smoke_test.py
```

---

## Connecting a client

Point any MCP client at the Streamable HTTP endpoint:

```
http://127.0.0.1:8005/mcp
```

Claude Code:

```bash
claude mcp add --transport http fmr-tickets http://127.0.0.1:8005/mcp
```

`.mcp.json` / Claude Desktop style config:

```json
{
  "mcpServers": {
    "fmr-tickets": {
      "type": "http",
      "url": "http://127.0.0.1:8005/mcp"
    }
  }
}
```

No authentication is configured — the server is intended for local use.

---

## The ticket model

| Field | Type | Notes |
| --- | --- | --- |
| `ticket_id` | string | Server-generated, `FMR-TKT-0000001` |
| `registered_date` | string | ISO-8601 UTC |
| `registered_by` | string | Developer name (free text) |
| `title` | string | 3–200 characters |
| `description` | string | Full details |
| `priority` | enum | `LOW` · `MEDIUM` · `HIGH` |
| `status` | enum | `OPEN` · `IN_PROGRESS` · `CLOSED` |
| `handled_by` | string \| null | Assigned developer |
| `remarks` | string \| null | Running notes; closure notes are appended |
| `updated_date` | string \| null | ISO-8601 UTC, set on every update |
| `closed_date` | string \| null | ISO-8601 UTC, set on closure, cleared on reopen |

Statuses and priorities are declared as `Literal` types, so their legal values appear inline in the
JSON Schema published to clients.

---

## Tools

| Tool | Purpose |
| --- | --- |
| `register_ticket` | Raise a new ticket. Server allocates the id; status starts at `OPEN`. |
| `search_tickets` | Filter by developer, status, priority, registration date range and a case-insensitive partial match on title/description. Paginated. |
| `get_ticket` | Fetch one ticket by id. |
| `update_ticket` | Partial update of any field. Closed tickets must be reopened before editing. |
| `close_ticket` | Close with the closing developer's name and a resolution remark. |
| `get_ticket_statistics` | Counts by status, priority and assignee. |

Search behaviour worth knowing:

- `query` matches **title OR description**, case-insensitively, on substrings.
- `%` and `_` in a query are escaped, so searching for `50%` does not match everything.
- `from_date` / `to_date` accept `YYYY-MM-DD` or a full ISO-8601 timestamp; both bounds are
  inclusive of the whole day.
- `limit` above `FMR_MAX_SEARCH_RESULTS` is reduced to that ceiling rather than rejected.

---

## Resources

| URI | Returns |
| --- | --- |
| `tickets://ticket/{ticket_id}` | One ticket |
| `tickets://status/{status}` | All tickets in a status |
| `tickets://developer/{developer}` | Tickets a developer raised **or** is assigned |
| `tickets://list/recent{?limit,status}` | Most recent tickets, e.g. `tickets://list/recent?limit=5&status=OPEN` |
| `tickets://summary/stats` | Aggregate counts |
| `tickets://meta/schema` | Field list, legal statuses/priorities, id format |

URI namespaces are deliberately disjoint. A flat `tickets://all` alongside `tickets://{ticket_id}`
would be ambiguous, since the template also matches the literal segment `all`.

`get_ticket_statistics` intentionally duplicates `tickets://summary/stats`: many MCP clients wire up
tools but not resources, so the data must be reachable both ways.

---

## Prompts

| Prompt | Arguments | What it does |
| --- | --- | --- |
| `triage_ticket` | `ticket_id` | Loads the ticket and asks for a priority call, owner, next steps |
| `draft_bug_report` | `component`, `symptom`, `environment` | Turns rough notes into a well-formed ticket, then registers it |
| `daily_standup_summary` | `developer`, `days` | Pulls that developer's activity and asks for a standup update |
| `ticket_closure_review` | `ticket_id`, `resolution` | Drafts a closure remark, then closes the ticket |

Three of the four read live data, so the prompt arrives pre-filled rather than as an empty template.

---

## Configuration

Every setting is read from the environment or `.env`, prefixed `FMR_`. See `.env.example`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `FMR_SERVER_NAME` | `FMR Developer Ticket Management` | Name advertised to clients |
| `FMR_SERVER_VERSION` | `1.0.0` | Version advertised to clients |
| `FMR_HOST` | `127.0.0.1` | Bind address |
| `FMR_PORT` | `8005` | Bind port |
| `FMR_MCP_PATH` | `/mcp` | MCP endpoint path |
| `FMR_DATABASE_PATH` | `./data/fmr_tickets.db` | SQLite file; relative paths resolve from the project root |
| `FMR_TICKET_ID_PREFIX` | `FMR-TKT-` | Ticket id prefix |
| `FMR_TICKET_ID_WIDTH` | `7` | Zero-padding width |
| `FMR_MAX_SEARCH_RESULTS` | `50` | Ceiling on `limit` |
| `FMR_SEED_DEMO_DATA` | `true` | Seed 12 demo tickets when the store is empty |
| `FMR_MASK_ERROR_DETAILS` | `false` | Hide internal error details from clients |
| `FMR_LOG_LEVEL` | `INFO` | Logging verbosity |

To start from an empty store, set `FMR_SEED_DEMO_DATA=false` and delete `data/fmr_tickets.db`.

---

## Project layout

```
main.py                        # 3-line entrypoint
src/fmr_ticketing/
  constants.py                 # status/priority vocabularies
  config.py                    # pydantic-settings, .env loading
  models.py                    # Pydantic models (schema published to clients)
  database.py                  # connection factory + schema DDL
  repository.py                # every SQL statement lives here
  seed.py                      # idempotent demo data
  tools.py                     # register_tools(mcp)
  resources.py                 # register_resources(mcp)
  prompts.py                   # register_prompts(mcp)
  routes.py                    # register_routes(mcp) — /health
  banner.py                    # rich startup panel
  server.py                    # create_server(), lifespan, run()
scripts/smoke_test.py          # end-to-end verification
```

The MCP layer never touches `sqlite3` directly — it calls the repository and receives validated
Pydantic models back.

### Two implementation details worth knowing

**Thread-safe SQLite.** FastMCP runs synchronous tool functions in a threadpool, and a
`sqlite3.Connection` is thread-affine — a shared module-level connection would eventually raise
`ProgrammingError`. `database.connection()` therefore hands out a short-lived connection per
operation, with WAL mode enabled so readers do not block the writer.

**Atomic id allocation.** Ticket numbers come from a dedicated `ticket_counter` table using
`UPDATE ... RETURNING` inside the same transaction as the insert. Deriving the next id from
`MAX(ticket_id)` would race under concurrent registration. The smoke test verifies this with 20
parallel registrations and asserts the resulting ids are unique, well-formed and gap-free.

---

## Running as an ASGI app

`run()` is only one entry path. For deployment behind an existing ASGI server:

```python
from fmr_ticketing.server import create_server

app = create_server().http_app()
```

Schema creation and seeding run from the server's lifespan, so this path is fully set up too.
