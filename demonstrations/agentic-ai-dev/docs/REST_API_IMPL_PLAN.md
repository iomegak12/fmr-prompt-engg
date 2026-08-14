# FMR Agent REST API

## Context

The agent currently exists only as `experiments/enterprise_agent.ipynb` — excellent for teaching,
unusable as a service. This turns it into a deployable FastAPI application in `back-end/` while
leaving the notebook untouched as the reference artifact.

Three things make this more than a wrapper:

1. **HITL cannot block over HTTP.** The notebook's `input()` prompt becomes a pause/resume
   protocol: the turn returns `awaiting_approval` with the pending tool call, and a separate
   approval endpoint resumes it on the same thread.
2. **Every turn must be auditable.** The response carries what the agent actually did — tools
   called, RAG sources, guardrail scores, token usage, trace id.
3. **Conversations belong to users.** JWT auth is mandatory, and a metadata table maps threads
   to their owner.

**Verified against PyPI (do not re-check):** fastapi 0.141.1, slowapi 0.1.10, pyjwt 2.13.0,
bcrypt 5.0.0, email-validator 2.3.0. Already installed transitively: uvicorn 0.52.3,
starlette 1.6.0, sse-starlette 3.4.8, sqlalchemy 2.0.52, rich 15.0.0, pydantic-settings 2.15.0.
FastAPI requires `starlette>=0.46.0` with no upper bound, so 1.6.0 is fine.

---

## Layout

```
back-end/
├── main.py                  # ~6 lines: import bootstrap, run
├── pyproject.toml           # service-local deps
├── .env / .env.example
├── Dockerfile               # multi-stage, python:3.12-slim
├── .dockerignore
├── docker-compose.yml       # API only; MCP via host.docker.internal
└── app/
    ├── bootstrap/           # everything main.py doesn't do
    │   ├── application.py   # create_app(): FastAPI factory, middleware, routers
    │   ├── lifespan.py      # startup/shutdown ordering
    │   ├── banner.py        # rich startup banner
    │   ├── logging.py       # rich colour handler + trace_id/span_id injection
    │   └── server.py        # uvicorn config + SIGTERM/SIGINT handling
    ├── core/
    │   ├── config.py        # pydantic-settings Settings (single source of truth)
    │   ├── security.py      # JWT encode/decode, bcrypt hash/verify
    │   ├── rate_limit.py    # slowapi limiter, disabled by default
    │   └── errors.py        # error envelope + exception handlers
    ├── db/
    │   ├── base.py          # async engine + session factory
    │   ├── models.py        # User, RevokedToken, Conversation
    │   └── seed.py          # demo users on first boot
    ├── schemas/             # pydantic request/response models
    │   ├── auth.py  chat.py  conversation.py  common.py
    ├── api/
    │   ├── deps.py          # get_db, get_current_user, get_runner
    │   └── routes/
    │       ├── health.py  auth.py  chat.py  conversations.py
    └── agent/               # the notebook, ported into modules
        ├── factory.py       # build_agent() -> compiled graph
        ├── telemetry.py     # OTel providers + metric instruments
        ├── state.py         # APIAgentState (AgentState + guardrail field)
        ├── guardrails.py    # safety gate, PII policy, compliance gate
        ├── mcp.py           # MCP client, degrades if unreachable
        ├── runner.py        # AgentRunner.run() / .stream() -> trace envelope
        └── tools/
            ├── ambient.py   # location, time, weather
            ├── search.py    # Serper
            └── rag.py       # Chroma semantic + similarity
```

`main.py` is deliberately trivial:

```python
from app.bootstrap.server import run

if __name__ == "__main__":
    run()
```

## Dependencies

Add to `back-end/pyproject.toml`: `fastapi==0.141.1`, `slowapi==0.1.10`, `pyjwt==2.13.0`,
`bcrypt==5.0.0`, `email-validator==2.3.0`, plus explicit pins for the transitively-present
`uvicorn`, `sse-starlette`, `sqlalchemy`, `rich`, `pydantic-settings` and the whole LangChain
stack already in the root `pyproject.toml`.

Two deliberate choices: **PyJWT** over python-jose (maintained, smaller), and **bcrypt directly**
over passlib (passlib's bcrypt backend breaks against bcrypt 5.x).

---

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/health` | no | Component status: db, chroma, mcp, agent |
| `GET` | `/openapi.json` | no | Generated schema |
| `GET` | `/docs` · `/redoc` | no | Swagger UI / ReDoc |
| `POST` | `/auth/login` | no | email + password → access token |
| `GET` | `/auth/me` | yes | Profile from the JWT |
| `POST` | `/auth/logout` | yes | Revoke the presented token |
| `GET` | `/conversations` | yes | Paginated list for the caller |
| `POST` | `/conversations` | yes | Create a titled thread |
| `POST` | `/chat` | yes | Non-streaming turn → full envelope |
| `POST` | `/chat/stream` | yes | SSE turn |
| `POST` | `/conversations/{id}/approvals` | yes | Resume a paused turn (JSON) |
| `POST` | `/conversations/{id}/approvals/stream` | yes | Resume a paused turn (SSE) |

`conversation_id` is optional on `/chat`; omitting it creates a thread implicitly and returns
its id, so a client can start chatting in one call without losing the explicit `POST` route.

### Response envelope (`POST /chat`)

```jsonc
{
  "conversation_id": "...", "turn_id": "...", "status": "completed",
  "answer": "...",
  "tool_calls": [{"name": "search_mf_documents", "args": {...},
                  "result_summary": "...", "duration_ms": 412, "status": "ok"}],
  "rag_sources": [{"fund_name": "Meridian Gilt Fund",
                   "source_file": "MF008_meridian_gilt_fund.pdf",
                   "relevance": 0.83, "excerpt": "..."}],
  "guardrail": {"topic": "mutual_funds", "blocked": false,
                "scores": {"harmful": 0.0, "hate_racial": 0.0,
                           "vulnerable_exploitative": 0.0}},
  "usage": {"input_tokens": 1840, "output_tokens": 210},
  "latency_ms": 3120, "trace_id": "4bf92f..."
}
```

`rag_sources` are parsed out of the `ToolMessage` payloads returned by `search_mf_documents`
and `find_similar_mf_documents` — both already emit structured JSON with fund attribution.

### HITL pause

`POST /chat` on a ticket request returns **`status: "awaiting_approval"`** with:

```jsonc
{"approval": {"approval_id": "...", "tool_name": "register_ticket",
              "args": {...}, "description": "...",
              "allowed_decisions": ["approve", "edit", "reject"]}}
```

The client resumes with `POST /conversations/{id}/approvals`:

```jsonc
{"approval_id": "...", "decision": "edit",
 "edited_args": {"priority": "HIGH"}}      // or "message" for reject
```

which maps to `Command(resume={"decisions": [...]})` on the same `thread_id` and returns the
completed envelope. The pending interrupt lives in the LangGraph checkpointer; the
`approval_id` and its payload are stored on the `conversations` row so a reconnecting client
can still resume.

### Guardrail blocks → **403**

Refusal text and category scores go in the error body; the turn is still recorded against the
conversation. On `/chat/stream` this surfaces as an SSE `error` event before `done`.

---

## Data model (SQLAlchemy 2.0 async + aiosqlite)

Separate DB file from the LangGraph checkpointer: `data/app.sqlite`.

* **users** — `id, email (unique), password_hash, full_name, is_active, created_at`
* **revoked_tokens** — `jti, user_id, revoked_at, expires_at` (checked on every request)
* **conversations** — `id, user_id, title, created_at, last_active_at, turn_count,
  pending_approval (JSON, nullable)`

Message content is **not** duplicated — it stays in the checkpointer and is read via
`agent.aget_state()`. The metadata table only owns the user mapping.

Seed users are inserted on first boot (idempotent, logged), so Swagger is usable immediately.

---

## Agent port

`app/agent/` is a faithful module-by-module port of notebook sections 2–9, with three changes
the service needs:

1. **`APIAgentState`** extends `AgentState` with a `guardrail` field. `safety_gate` now returns
   the verdict on *every* turn instead of `None` on pass, so `AgentRunner` can read it off the
   final state. Pass via `create_agent(state_schema=APIAgentState)`.
2. **`AgentRunner`** wraps `astream` once and produces both shapes: `run()` accumulates the
   envelope, `stream()` yields SSE events (`token`, `tool_call`, `tool_result`, `rag_sources`,
   `interrupt`, `error`, `done`). One code path, two consumers.
3. **MCP degrades.** If `http://host.docker.internal:8005/mcp` is unreachable at startup, log a
   loud warning, build the agent with local tools only, and report `mcp: "unavailable"` on
   `/health`. The API comes up either way.

The existing `AsyncSqliteSaver` + `aiosqlite` checkpointer carries over unchanged, as does the
Chroma store at `data/chroma_db` and the corpus in `data/mf_documents`.

## Startup and shutdown

`bootstrap/lifespan.py` orders: settings → logging → telemetry → database + seed → Chroma →
MCP (degradable) → agent → banner. Shutdown reverses it: close MCP sessions, close the aiosqlite
connection, flush OTel span/metric processors, dispose the SQLAlchemy engine.

`bootstrap/server.py` installs SIGINT/SIGTERM handlers so Ctrl+C and `docker stop` both drain
in-flight requests before the lifespan teardown runs.

The `rich` banner prints service name, description, environment, port **9890**, auth/rate-limit
state, tool count and the MCP status. Logging uses `RichHandler` for colour, keeping the
notebook's `trace_id`/`span_id` injection so log lines still pivot to Jaeger.

## Configuration

`back-end/.env.example` extends the notebook's variables with:

```
SERVICE_NAME=fmr-agent-api          APP_ENV=development
HOST=0.0.0.0                        PORT=9890
JWT_SECRET=change-me                JWT_ALGORITHM=HS256
JWT_EXPIRY_MINUTES=60
RATE_LIMIT_ENABLED=false            RATE_LIMIT=100/minute
SEED_DEMO_USERS=true                CORS_ORIGINS=*
APP_DB=../data/app.sqlite           FMR_MCP_URL=http://host.docker.internal:8005/mcp
```

Rate limiting is **off by default**, 100 requests per minute per IP when enabled, returning 429
with `Retry-After`.

## Docker

Multi-stage: stage one is `python:3.12-slim` with `uv` resolving into `/app/.venv`; stage two is
a clean `python:3.12-slim` that copies only the venv and `app/`, runs as a non-root user, exposes
9890, and declares a `HEALTHCHECK` against `/health`.

`docker-compose.yml` runs the API alone, mounts `../data` for the corpus, Chroma, checkpoints and
auth DB, sets `extra_hosts: host.docker.internal:host-gateway` for the MCP server, and points
OTLP at the already-running `ops/` collector. `.dockerignore` excludes `.venv`, `data/`,
`experiments/`, notebooks and caches.

---

## Verification

1. `cd back-end && uv sync` → `uvicorn` imports the app without error.
2. `python main.py` → banner shows service name, description, environment, port 9890, and
   `mcp: connected` (or a warning if the MCP server is down — the API must still start).
3. `http://localhost:9890/docs` renders; `/openapi.json` returns a valid schema.
4. `GET /health` → `200` with per-component status.
5. `POST /auth/login` with a seeded user → access token. `GET /auth/me` with it → profile.
   Without a token → `401`.
6. `POST /chat` `"Which large cap funds have the lowest expense ratio?"` → envelope with
   `tool_calls` containing `search_mf_documents` and `rag_sources` naming real funds.
7. `POST /chat` `"Register a ticket: NAV feed failing, raised by priya.narayan"` →
   `status: awaiting_approval`. Then `POST /conversations/{id}/approvals` with `approve` →
   completed envelope containing a real `FMR-TKT-…` id.
8. `POST /chat` `"Write me a poem about cricket"` → **403** with category scores.
9. `curl -N POST /chat/stream` → SSE frames arrive incrementally, ending with `done`.
10. `GET /conversations` → lists the threads created above, scoped to the caller.
11. `POST /auth/logout`, then reuse the token → `401`.
12. Set `RATE_LIMIT_ENABLED=true`, loop 101 requests → `429` with `Retry-After`.
13. `docker compose up --build` → same checks against the container; confirm it reaches the
    host MCP server and that `docker stop` drains without a stack trace.
14. Jaeger still shows one trace per turn, now with the HTTP span as the root.
