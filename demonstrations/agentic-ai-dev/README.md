# FMR Enterprise Agent

An enterprise-grade agent built on **LangChain 1.3.15** / **LangGraph 1.2.11**, assembled layer
by layer in a single runnable notebook so every production concern is visible rather than hidden
behind a convenience wrapper.

| Layer | Implementation |
|---|---|
| Reasoning | OpenAI `gpt-5.1` (configurable via `OPENAI_MODEL`) |
| Ambient tools | Location (ip-api.com), time (`zoneinfo`), weather (Open-Meteo) — all keyless |
| Web search | Serper via `GoogleSerperAPIWrapper` |
| RAG | 12 mutual fund factsheets → Chroma, with **semantic** and **similarity** tools |
| MCP | FMR Developer Ticket Management over Streamable HTTP |
| HITL | `register_ticket` requires approval; the other 10 tools run unattended |
| Guardrails | Topic scoping + harm scoring, 6 PII detectors, output compliance |
| Streaming | Token-level, tool-level and custom in-tool progress |
| Sessions | SQLite checkpointer — threads survive a kernel restart |
| Observability | OTLP traces + metrics → OTel Collector → Jaeger / Prometheus / Grafana |

## Layout

```
data/mf_documents/     12 generated factsheet PDFs + catalog.json
data/chroma_db/        persisted vector store
data/checkpoints.sqlite conversation state
experiments/
  .env                 secrets (gitignored; copy from .env.example)
  generate_mf_documents.py
  enterprise_agent.ipynb
ops/                   docker-compose observability stack
```

## Quick start

```bash
# 1. Dependencies (uv venv is already configured)
uv sync

# 2. Secrets
cp experiments/.env.example experiments/.env
#    then set OPENAI_API_KEY and SERPER_API_KEY

# 3. Build the document corpus (offline, deterministic)
python experiments/generate_mf_documents.py

# 4. Observability backend
docker compose -f ops/docker-compose.yml up -d

# 5. Make sure the FMR MCP server is listening
curl -s http://localhost:8005/mcp -X POST \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"1.0"}}}'

# 6. Open the notebook and run it top to bottom
jupyter notebook experiments/enterprise_agent.ipynb
```

## Consoles

| Service | URL |
|---|---|
| Jaeger (traces) | http://localhost:16686 — service `fmr-enterprise-agent` |
| Grafana (metrics) | http://localhost:3000 — anonymous admin |
| Prometheus | http://localhost:9090 |
| Collector scrape | http://localhost:8889/metrics |

Port `8005` is left alone — that belongs to the FMR MCP server.

## Notes

- The mutual fund documents are **fictional**. They exist to exercise retrieval, not to
  describe real schemes.
- The agent refuses anything outside its five topics (funds, weather, location, time,
  ticketing) and shows the harm-category scores that drove the decision.
- `SERPER_API_KEY` is optional; without it `web_search` is simply omitted from the toolset.
- Set `OTEL_ENABLED=false` in `.env` to run without Docker — telemetry falls back to console.
