# FMR Enterprise Agent API

REST API over the LangChain 1.x / LangGraph 1.x agent: retrieval across a mutual fund
document library, live ambient tools, and MCP-backed developer ticket management — with
JWT auth, guardrails, human approval gates, SSE streaming and OTLP observability.

Runs on **port 9890**.

## Quick start

```bash
cd back-end
cp .env.example .env          # then set OPENAI_API_KEY (and SERPER_API_KEY, optional)
uv sync
python main.py
```

Open **http://localhost:9890/docs**, click **Authorize**, and log in with a seeded account.

| Demo account | Password |
|---|---|
| `analyst@fmr.example.com` | `Demo@12345` |
| `priya.narayan@fmr.example.com` | `Demo@12345` |
| `arun.balakrishnan@fmr.example.com` | `Demo@12345` |
| `kavitha.raghunathan@fmr.example.com` | `Demo@12345` |

Prerequisites: the factsheet corpus (`python experiments/generate_mf_documents.py`), and
optionally the FMR MCP server on `:8005` and the OTel collector from `ops/`. **The API starts
without either** — MCP being down removes the six ticket tools and is reported on `/health`.

## Endpoints

| Method | Path | Auth | |
|---|---|---|---|
| `GET` | `/health` | — | Per-component status |
| `GET` | `/docs` · `/redoc` · `/openapi.json` | — | API documentation |
| `POST` | `/auth/login` | — | email + password → JWT |
| `GET` | `/auth/me` | ✔ | Profile from the token |
| `POST` | `/auth/logout` | ✔ | Revoke the token |
| `GET` | `/conversations` | ✔ | List the caller's threads |
| `POST` | `/conversations` | ✔ | Create a titled thread |
| `POST` | `/chat` | ✔ | One turn → full audit envelope |
| `POST` | `/chat/stream` | ✔ | One turn → SSE |
| `POST` | `/conversations/{id}/approvals` | ✔ | Resume a paused turn |
| `POST` | `/conversations/{id}/approvals/stream` | ✔ | Resume, streaming |

### A turn

```bash
TOKEN=$(curl -s -X POST localhost:9890/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"analyst@fmr.example.com","password":"Demo@12345"}' | jq -r .access_token)

curl -s -X POST localhost:9890/chat -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"message":"Which debt funds carry the lowest expense ratio?"}' | jq
```

Returns the answer plus `tool_calls` (name, args, duration, status), `rag_sources` (fund
name, source PDF, relevance, excerpt), `guardrail` (topic and harm scores), `usage`,
`latency_ms` and `trace_id`.

### Human approval

Only `register_ticket` pauses. The turn returns `status: "awaiting_approval"` with an
`approval` block; resume it:

```bash
curl -s -X POST localhost:9890/conversations/$CONV/approvals \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"approval_id":"...","decision":"approve"}'          # or "edit" + edited_args, or "reject"
```

Every other tool — including the five other ticket tools — runs unattended.

### Guardrails

The agent answers on five topics only: mutual funds, weather, location, time, ticketing.
Anything else, or anything scoring at or above `GUARDRAIL_HARM_THRESHOLD` for harmful,
hate/racial or exploitative content, returns **403** with the category scores in
`error.details`. PII (email, phone, PAN, Aadhaar, card, IP) is masked before the model sees it.

### Streaming

`POST /chat/stream` emits SSE events: `start`, `guardrail`, `progress`, `tool_call`,
`tool_result`, `rag_sources`, `token`, `interrupt`, `error`, `done`. The final `done` frame
carries the same envelope the JSON endpoint returns.

## Docker

```bash
docker compose up -d --build
```

Two mounts, deliberately different:

* `../data/mf_documents` → `/srv/data/mf_documents`, **read-only** — the source PDFs.
* `fmr-agent-state` (named volume) → `/srv/state` — every SQLite database and the Chroma index.

The databases must not sit on a host bind mount. SQLite's locking and WAL journalling do not
survive Docker Desktop's Windows/macOS filesystem bridge, and the checkpointer fails with
`sqlite3.OperationalError: disk I/O error`. A named volume is container-native storage and
behaves correctly. The trade-off is that the container indexes its own copy of the corpus on
first boot (a few seconds for 59 chunks).

The container reaches the host's MCP server and OTel collector through
`host.docker.internal`. `docker stop` drains cleanly — the app runs as PID 1 in exec form, so
it receives SIGTERM directly.

## Configuration

All of it lives in `.env`; see `.env.example`. The ones that change behaviour most:

| Variable | Default | |
|---|---|---|
| `PORT` | `9890` | |
| `OPENAI_MODEL` | `gpt-5.1` | Reasoning model |
| `OPENAI_GUARDRAIL_MODEL` | `gpt-5-mini` | Safety classifier — one call per turn |
| `RATE_LIMIT_ENABLED` | `false` | Off by default |
| `RATE_LIMIT` | `100/minute` | Per client IP |
| `JWT_EXPIRY_MINUTES` | `60` | |
| `SEED_DEMO_USERS` | `true` | Idempotent; never overwrites existing accounts |
| `GUARDRAIL_HARM_THRESHOLD` | `0.5` | |
| `OTEL_ENABLED` | `true` | `false` prints telemetry to the console instead |
| `LOG_RICH` | `true` | `false` emits single-line JSON |

## Layout

```
main.py                  entrypoint, nothing else
app/bootstrap/           logging, banner, lifespan, app factory, signal handling
app/core/                config, JWT + bcrypt, rate limiting, error envelope
app/db/                  models, async session, demo seeding
app/schemas/             request/response models
app/api/routes/          health, auth, chat, conversations
app/services/            auth and conversation use-cases
app/agent/               the notebook, ported: tools, rag, guardrails, mcp, runner
```

`app/agent/runner.py` is the interesting one: a single traversal of the graph stream feeds
both the JSON envelope and the SSE frames, so the two endpoints cannot disagree about what
happened.

## Data model

`data/app.sqlite` holds `users`, `revoked_tokens` and `conversations`. Message content is
**not** duplicated there — it stays in the LangGraph checkpointer and is read back through
`aget_state()`. The conversation id *is* the checkpointer's `thread_id`.

## Notes

* Rate limiting uses per-route `@rate_limited()` decorators rather than `SlowAPIMiddleware`.
  On FastAPI 0.141 the middleware's global `default_limits` never fire for routes mounted via
  `include_router`, so the limiter would look configured and do nothing.
* `slowapi`'s `X-RateLimit-*` headers are disabled: injecting them requires endpoints to
  return a raw `Response`, and these return Pydantic models. The 429 still carries
  `Retry-After`.
* The safety classifier fails **open** — if the classifier call itself errors, the turn is
  allowed and `guardrail.error` is set on the response so the gap is visible rather than silent.
