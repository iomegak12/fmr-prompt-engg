# PortGate R1 — Phased Implementation Plan

## Context

PortGate is a read-only customer portfolio holdings dashboard for an on-premise India pilot
(≤50 customers, ≤200 holdings each, synthetic data only). The architecture team has delivered a
complete LLD (`specifications/LLD/LLD_PortGate_...R1.md`) with an authored contract
(`specifications/LLD/openapi.yaml`), plus five UI mock-ups and a design token file
(`specifications/UIUX/.../portgate_r1/DESIGN.md`).

The workspace currently contains **only documentation** — no code exists. This plan builds the
entire application from zero: a Node.js modular monolith with three entrypoints (serve / batch /
migrate), PostgreSQL 16, and an Angular 17 + PrimeNG SPA behind NGINX, wrapped in a Docker
Compose stack with Prometheus, Grafana, an OTLP collector and Mailpit.

The intended outcome is a UAT-demonstrable system where the business owner can log in, see a
correct portfolio, and watch the stale-data path behave under a deliberately broken feed
(BRD SU-01, SU-03).

---

## Decisions Taken (confirmed with Puja)

| # | Decision |
|---|---|
| D-01 | **Sequencing:** infra → data → batch → API → UI (bottom-up, mirrors the LLD) |
| D-02 | **Backend language:** plain JavaScript ESM + JSDoc + `// @ts-check` + `checkJs`, per LLD §4.1. No TypeScript |
| D-03 | **Rate limiter:** rolling 60-second window, 100 requests per IP, tracked in 30-second sub-buckets. No bypass period |
| D-04 | **Front-end config:** NGINX entrypoint writes `/assets/config.json` from container env; Angular loads it via `APP_INITIALIZER`. One image, any environment |
| D-05 | **Telemetry:** `prom-client` exposes `/metrics` for Prometheus scrape; OpenTelemetry SDK exports **traces** via OTLP to an `otel-collector` container |
| D-06 | **Batch execution:** one-shot Compose service by default (`docker compose run batch`), with `SCHEDULER_ENABLED=true` opting into in-container `node-cron` at 06:00 IST |
| D-07 | **API docs:** `/openapi.json` and Swagger UI at `/docs`, always exposed, unauthenticated |
| D-08 | **Sample data:** `scripts/` generates SQL seed + all 5 `.psv` batch files + ~60 days of backdated price history, parameterised by account count and holdings per account |

### Assumptions I am proceeding under
- Containers run `TZ=Asia/Kolkata` — the 06:00 batch / 08:00 watchdog / 09:00 service window in LLD §26 depend on it.
- Session cookie `Secure` flag is env-driven (`SESSION_COOKIE_SECURE`), off for local HTTP Docker, on for UAT.
- NGINX proxies `/api` to the backend on the same origin, so **no CORS configuration is needed**.
- Angular unit tests stay on Jasmine + Karma (LLD §4.3); backend uses `vitest` (LLD §4.2).

---

## Target Repository Layout

```
backend/
  main.js                     thin bootstrap only — no logic
  package.json  .env  .env.example  .dockerignore  Dockerfile  eslint.config.js
  src/
    bootstrap/                banner, config load+validate, signal handlers, app assembly
    entrypoints/              serve.js  batch.js  migrate.js
    modules/                  ingestion securitymaster lots valuation aggregation
                              snapshot freshness bor bff alerting
    shared/                   money db errors logging config telemetry http
    platform/                 health, metrics, openapi+swagger, rate-limit, request-id
  migrations/                 0001..0005 (node-pg-migrate, plain SQL)
  tests/                      smoke, unit (BR-01..BR-17), integration, batch
  scripts/                    generate-sample-data.js, generate-batch-files.js
frontend/
  package.json  .env  .env.example  .dockerignore  Dockerfile  nginx.conf  docker-entrypoint.sh
  src/                        Angular 17 app (see Phase 8)
ops/
  prometheus/prometheus.yml
  grafana/provisioning/{datasources,dashboards}/  + dashboards/*.json
  otel-collector/config.yaml
data/                         inbound/  archive/  reject/   (host-mounted)
docker-compose.yml
```

---

## Phase 1 — Workspace, Config and Bootstrap Skeleton

**Goal:** `node main.js` starts, prints a colored banner, serves `/health`, and exits cleanly on Ctrl+C.

- `backend/main.js` — three lines: import bootstrap, start, done. All logic lives in `src/bootstrap/`.
- `src/shared/config/` — loads `.env` via `dotenv`, validates with `joi`, **fails fast** on a missing
  required key. Exposes a frozen config object; nothing else in the codebase reads `process.env`.
- `.env` keys: `SERVICE_NAME`, `SERVICE_PORT=8787`, `SERVICE_ENV`, `SERVICE_DESCRIPTION`,
  `SERVICE_VERSION`, `TZ`, `LOG_LEVEL`, `DATABASE_URL`, `SESSION_SECRET`,
  `SESSION_IDLE_MINUTES=5`, `SESSION_COOKIE_SECURE`, `RATE_LIMIT_MAX=100`,
  `RATE_LIMIT_WINDOW_MS=60000`, `RATE_LIMIT_BUCKET_MS=30000`, `SMTP_HOST`, `SMTP_PORT`,
  `ALERT_TO`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `INBOUND_DIR`, `ARCHIVE_DIR`, `REJECT_DIR`,
  `SCHEDULER_ENABLED`, `BATCH_CRON`.
- `.env.example` mirrors it with UAT-shaped placeholder values. `.env` added to `.gitignore`.
- `src/bootstrap/banner.js` — `chalk` + `figlet` banner showing service name, version, env,
  port, PID, Node version, TZ, and the resolved DB host (never the password).
- `src/bootstrap/shutdown.js` — `SIGINT`/`SIGTERM` → stop accepting connections, drain in-flight
  requests, close the `pg` pool, flush the OTLP exporter, then exit. Second signal force-exits.
- `src/shared/logging/` — `pino` to stdout; `pino-pretty` when `SERVICE_ENV=development`.
- ESLint flat config with `no-restricted-imports` enforcing the LLD §20.3 module boundary
  (`bor`/`bff` may not import `lots`/`valuation`/`aggregation`/`ingestion`) and the MC-03 ban on
  `parseFloat`/`parseInt`/`Number()` on money paths.

**Verify:** `npm start` shows the banner and `curl localhost:8787/health` returns 200; Ctrl+C exits 0.

---

## Phase 2 — Platform Cross-Cutting Concerns

**Goal:** every org-policy endpoint exists and is testable before any business logic.

- `platform/health.js` — `/health` (liveness), `/health/ready` (Postgres `SELECT 1` + migration
  ledger check). Both excluded from rate limiting and from access logs.
- `platform/openapi.js` — loads `specifications/LLD/openapi.yaml` (copied into the image at
  `src/contracts/openapi.yaml`), serves it as `/openapi.json`, mounts Swagger UI at `/docs`.
- `platform/contract.js` — `express-openapi-validator` with **request and response** validation
  enabled (LLD §4.5), toggled off for `production` profile via config.
- `platform/metrics.js` — `prom-client` default metrics plus custom histograms:
  `http_request_duration_seconds{method,route,status}`, `batch_run_duration_seconds`,
  `batch_stage_duration_seconds{stage}`, `rate_limit_rejections_total`.
- `platform/rate-limit.js` — per D-03. In-memory sliding window keyed by client IP
  (`app.set('trust proxy', 1)` so the NGINX-forwarded IP is used, not the proxy's).
  Exempts `/health*` and `/metrics`. Returns RFC 9457 `application/problem+json` on 429.
- `shared/telemetry/` — OpenTelemetry NodeSDK, auto-instrumentation for `http`, `express`, `pg`;
  OTLP/HTTP trace exporter. Trace ID injected into every `pino` line (LLD §29).
- `shared/errors/` — the LLD §27 exception taxonomy mapped to RFC 9457 problem responses.

**Verify:** `/health`, `/health/ready`, `/openapi.json`, `/docs`, `/metrics` all respond; 101
rapid requests produce a 429 with a problem+json body.

---

## Phase 3 — Docker and Observability Stack

**Goal:** `docker compose up` brings up every dependency; the app image builds and runs.

- `backend/Dockerfile` — multi-stage: `node:20-alpine` builder (`npm ci --omit=dev`) → `node:20-alpine`
  runtime, non-root `node` user, `dumb-init` as PID 1 so signals reach the process.
- `docker-compose.yml` — **no `version:` key**, one bridge network `portgate-net`, named volumes
  `pgdata`, `prometheus-data`, `grafana-data`, `mailpit-data`:
  | Service | Notes |
  |---|---|
  | `postgres` | 16-alpine, healthcheck `pg_isready`, volume `pgdata` |
  | `migrate` | app image, `migrate.js` entrypoint, one-shot, `depends_on: postgres (healthy)` |
  | `backend` | app image, `serve.js`, `depends_on: migrate (completed_successfully)` |
  | `batch` | app image, `batch.js`, `profiles: [batch]` — manual by default, cron when `SCHEDULER_ENABLED=true` |
  | `frontend` | NGINX image from Phase 8 |
  | `mailpit` | SMTP 1025 / UI 8025 — target for `nodemailer` alerts |
  | `otel-collector` | OTLP receiver 4318, exports to Prometheus |
  | `prometheus` | scrapes `backend:8787/metrics` and the collector |
  | `grafana` | provisioned datasource + dashboards, anonymous admin for local |
- `ops/grafana/dashboards/` — two JSON dashboards: **REST API Overview** (RED: request rate,
  error rate by status class, P50/P95/P99 latency by route, in-flight requests, rate-limit
  rejections) and **Batch & Runtime** (last run status, stage durations, rows written, event-loop
  lag, heap, pool saturation).
- `.dockerignore` in both `backend/` and `frontend/`: `node_modules`, `.env`, `tests`, `.git`, `dist`.

**Verify:** `docker compose up -d` → all healthy; Grafana at :3000 shows live panels driven by
`curl` traffic; Mailpit UI reachable.

---

## Phase 4 — Database Schema and Migrations

**Goal:** the full LLD Part B schema exists and is seeded.

- `node-pg-migrate`, plain SQL, per LLD §9.1 naming: `0001_create_reference_tables`,
  `0002_create_source_tables`, `0003_create_derived_tables`, `0004_create_operational_tables`,
  `0005_seed_pilot_data`.
- All 17 tables from LLD §6 with every `CHECK` constraint written as specified — particularly:
  - `holding_valuation` price-availability CHECK (§6.9)
  - `portfolio_valuation_snapshot` `UNIQUE (demat_account_id, as_of_date)` (§6.13) — the
    idempotency backstop
  - `system_state` `CHECK (id = 1)` (§6.16)
  - `historical_transaction` `CHECK (transaction_type = 'BUY')` (§6.6)
- All 22 indexes from LLD §7. None beyond them.
- `pg-types` pinned so OID 1700 `NUMERIC` returns a **string** (MC-02) — asserted by a test, not
  assumed.
- `shared/db/` — pool, `withTransaction(fn)` helper passing an explicit `tx` client (LLD §20.4),
  NUMERIC type guards.
- Seed `0005`: pilot customers with Argon2id hashes, initial `security_master`, `system_state`
  single row at `published_as_of_date = NULL` / `freshness = 'STALE'`. Snapshot backfill is
  **UAT-only** (LLD §9.5) — Dev seeds no snapshots so the FR-26 empty state is genuinely exercised.

**Verify:** `docker compose run migrate` completes; `\d` shows every table; deliberately inserting
a duplicate `(account, as_of_date)` snapshot row fails.

---

## Phase 5 — Sample Data Generators

**Goal:** realistic, parameterised inputs for every later phase.

- `scripts/generate-sample-data.js` — flags `--accounts`, `--holdings-per-account`, `--days`,
  `--out`. Emits `0005` seed SQL and a matching set of `.psv` files.
- `scripts/generate-batch-files.js` — emits the five inbound files in the LLD §10 pipe-delimited
  H/D/T layout with **correctly computed trailer control totals**:
  `PORTGATE_SECMASTER`, `PORTGATE_HISTTXN`, `PORTGATE_CAEXCL`, `PORTGATE_HOLDINGS`,
  `PORTGATE_PRICES`.
- `--days 60` produces backdated price files so the UAT trend chart has history.
- A `--broken <rule>` flag emits negative fixtures (bad trailer total, unknown ISIN, future date,
  duplicate `(account, ISIN)`, missing price, empty sector, zero invested cost) to exercise
  VR-01…VR-23 in Phase 7.

**Verify:** generated files re-parse cleanly and their computed control totals match their trailers.

---

## Phase 6 — Money, FIFO and Calculation Core

**Goal:** the arithmetic is correct and proven before anything writes to a table.

Build in strict order, each with tests before moving on:
1. `shared/money/` — `Money` wrapper over `decimal.js` (LLD §21.1), rounding at the presentation
   boundary only (§25), Indian formatting helpers. `// @ts-check` + JSDoc mandatory here.
2. `modules/lots/` — FIFO rebuild (LLD §24.2): order buys by `transaction_date` then
   `source_line_number`, consume against the `daily_position` quantity, emit open lots with
   `lot_sequence`, apply corporate-action exclusions.
3. `modules/valuation/` — current value, unrealised P&L amount and percent, portfolio weight,
   the BR-12 price-unavailable state machine, and the VR-23 zero-invested-cost exclusion that
   prevents a divide-by-zero from aborting the whole daily load.
4. `modules/aggregation/` — summary totals over **the same valued set** for all three figures
   (LLD §6.10), asset-class and sector allocation with `Unclassified`, and top-5/bottom-5 movers
   where the same ISIN may legitimately appear in both lists.

**Verify:** the LLD §35 unit-test catalogue for BR-01…BR-17 passes under `vitest`, including the
`0.1 + 0.2` precision cases and the zero-invested-cost path.

---

## Phase 7 — Ingestion and the Batch Pipeline

**Goal:** `docker compose run batch` turns files into a published portfolio.

- `modules/ingestion/` — `csv-parse` with `|` delimiter, header/detail/trailer handling, the
  three validation passes (VR-01…VR-23) with FATAL / WARN / INFO severities, reject and archive
  moves.
- `entrypoints/batch.js` — the 12 stages of LLD §23.1 in order, with **stages 4–11 inside one
  transaction** (§23.3). Every module receives the explicit `tx`; none acquires its own connection.
- Idempotency per §23.4: DELETE-then-INSERT for derived tables, `DELETE` scoped to
  `(account, as_of_date)` for snapshots, `ON CONFLICT DO UPDATE` for master and prices.
  **`DELETE`, never `TRUNCATE`** (§8.1).
- `modules/freshness/` — `PUBLISH` is the last database write. On any failure,
  `published_as_of_date` is left untouched and `freshness` flips to `STALE`.
- `modules/alerting/` — `nodemailer` → Mailpit, carrying the data-quality-log summary by category.
  An SMTP failure logs ERROR and does **not** fail the run.
- Watchdog query per §26.4 (08:00 IST cut-off), exposed as a metric so Grafana can alert.
- `node-cron` scheduler gated behind `SCHEDULER_ENABLED` (D-06).

**Verify:** run the batch twice on identical inputs and assert every table is row-for-row identical
and the snapshot count is unchanged (TC-BATCH-01). Then feed a broken-trailer file and confirm the
previous load still serves with `freshness = STALE` and an alert lands in Mailpit.

---

## Phase 8 — Serving API

**Goal:** all 12 endpoints from LLD §14, contract-validated.

- `modules/bff/` — `express-session` + `connect-pg-simple`, Argon2id verification, sliding 5-minute
  idle expiry, `auth_audit` writes on login success/failure/logout, `POST /auth/login`,
  `POST /auth/logout`, `GET /auth/session` (must **not** extend the idle timer).
- `modules/bor/` — the eight read endpoints. **Pure `SELECT`s of stored columns**: no `SUM`,
  `AVG`, `COUNT` or arithmetic in SQL, enforced by the ESLint boundary rule and code review.
- `GET /dashboard` — the BFF aggregate. Constrained to introduce **no figure** unobtainable from
  the granular resources; asserted by TC-API-03.
- `GET /exports/holdings.csv` — `csv-stringify`, with the header block shown in LLD §15.
- The `{ meta: { asOfDate, freshness, generatedAt }, data: {...} }` envelope on every success;
  RFC 9457 `application/problem+json` on every error, per the LLD §16 code catalogue.
- No `GET /freshness` endpoint — freshness rides in `meta` to avoid the read race (§14.3).

**Verify:** every endpoint passes `express-openapi-validator` response validation; a smoke suite
walks login → dashboard → holdings → detail → movers → CSV → logout.

---

## Phase 9 — Angular SPA

**Goal:** the mock-ups, rendered against the real API.

- Angular 17 CLI app, standalone components, PrimeNG 17, `ng2-charts`. `DESIGN.md` tokens become
  CSS custom properties in a single `_tokens.scss` — **resolving the token/prose hex conflicts by
  taking the YAML token block as authoritative** and noting the discrepancy back to the design team.
- Component tree exactly as LLD §31.1: `AppShell` → `SidebarRail` / `TopBar` / router-outlet →
  `LoginPage` and `DashboardPage` (`StaleBanner`, `SummaryBand`, `TrendChart`, `HoldingsGrid`,
  `InsightColumn`, `SecurityDetailModal`), plus an app-level `IdleWarningModal`.
- State via Angular **Signals** in plain injectable services — no NgRx (LLD §4.3).
- `HttpClient` interceptor: 401 → route to login with a session-expired message; attaches the
  request-id header.
- Formatting utilities per LLD §31.3: `inrFormat` (Indian digit grouping `₹12,45,680.50`),
  `signedValue`, `asOfDate`, `nullDash`. **The client performs no arithmetic on money** — values
  arrive pre-rounded as strings.
- Client-side search over the full 200-row set (no server pagination, LLD §14.2).
- The three states the mock-ups do not cover but the BRD requires: stale banner (FR-33),
  empty trend chart (FR-26), no-search-results.
- `frontend/Dockerfile` — Node builder → `nginx:alpine`; `docker-entrypoint.sh` writes
  `/usr/share/nginx/html/assets/config.json` from env before starting NGINX (D-04).
- `nginx.conf` — serves the SPA, `try_files` fallback for client routing, proxies `/api` to
  `backend:8787`, gzip, and security headers.

**Verify:** log in through the browser against the Compose stack, confirm figures match a direct
`curl` of `/api/v1/dashboard`, open the FIFO modal, export the CSV, let the session idle to see the
warning modal, then re-run the batch with a broken file and confirm the stale banner appears.

---

## Phase 10 — Tests, Dashboards and Hardening

- `backend/tests/` — `smoke/` (all platform endpoints), `unit/` (BR-01…BR-17 from LLD §35),
  `integration/` (auth flow, envelope shape, error codes), `batch/` (idempotency, reject path).
  Coverage is intentionally **not** chased in R1 per your instruction; the `vitest` coverage
  threshold is left configured but unenforced, ready to be raised to 90% later.
- `frontend/src/**/*.spec.ts` — Jasmine/Karma smoke specs for the formatting utilities and the
  stale-banner / empty-state conditionals.
- Grafana dashboards refined against real traffic; a batch-failure alert rule added.
- `README.md` runbook: one-command start, how to generate sample data, how to run the batch, how
  to demo the stale-data path.

---

## End-to-End Verification

```bash
docker compose up -d                              # postgres, migrate, backend, frontend, obs stack
node backend/scripts/generate-sample-data.js --accounts 5 --holdings-per-account 40 --days 60
docker compose run --rm batch                     # load, value, aggregate, publish
```

Then confirm, in order:
1. `curl localhost:8787/health/ready` → 200 with migration ledger present
2. `curl localhost:8787/openapi.json` → the contract; `/docs` renders Swagger UI
3. `curl localhost:8787/metrics` → Prometheus exposition; Grafana panels populate
4. Browser at the NGINX port → login → dashboard figures match `/api/v1/dashboard`
5. `docker compose run --rm batch` a second time → identical rows, unchanged snapshot count
6. Drop a broken-trailer holdings file, re-run → dashboard still serves yesterday's data, stale
   banner visible, alert in Mailpit, `data_quality_log` populated

---

## Open Items Carried Forward

| Ref | Item | Owner |
|---|---|---|
| OI-02 | Backup schedule and retention | Infrastructure — out of LLD scope |
| OI-05 | UAT VM sizing | Infrastructure — out of LLD scope |
| DESIGN.md | Token vs prose colour conflict (primary, secondary, canvas) | Design team |
| UIUX | No mock-ups for stale banner, empty trend, allocation charts, CSV affordance | Design team — I will build from the BRD text |
