# Low Level Design Document
## PortGate — Customer Portfolio Holdings Dashboard, Release 1 (MVP)

---

# Part A — Foundation

## 1. Document Control and Version History

| Field | Detail |
|---|---|
| Document Title | LLD — PortGate Customer Portfolio Holdings Dashboard |
| Release | R1 (MVP / Pilot) |
| Version | 1.0 (Draft for Review) |
| Author | Ramkumar, Technical Architect |
| Date | 13-Aug-2026 |
| Status | Draft — Pending Delivery Lead Review |
| Source Documents | BRD R1 v1.0 (12-Aug-2026); HLD R1 v1.0 (13-Aug-2026) |
| Approver | Delivery Lead; Technical Architect |
| Distribution | Delivery Team, Operations, Business Owner (informational) |
| Companion Artefacts | `openapi.yaml` (this folder); `../PROMPTS/UIUX_Design_Brief_PortGate_R1.md` |

### 1.1 Version History

| Version | Date | Author | Change Summary |
|---|---|---|---|
| 0.1 | 13-Aug-2026 | Ramkumar | Design interview, technology selection, schema drafting |
| 1.0 | 13-Aug-2026 | Ramkumar | Consolidated draft following decision review |

---

## 2. Purpose, Scope, Audience and Reference Documents

### 2.1 Purpose

This document translates the approved HLD into implementable detail. HLD §1.1 explicitly
excluded API paths and verbs, request and response contracts, database tables, columns, keys
and indexes, class and sequence design, and framework selection, assigning all of them here.
HLD §19.3 left five open items (OI-01 to OI-05) for closure at this level.

Where this document is silent, the HLD governs. Where the HLD is silent, the BRD governs.

### 2.2 In Scope

Technology selection; physical database schema; inbound file layouts and validation rules;
complete API contract including request, response and error structures with a machine-readable
OpenAPI 3.1 specification; back-end module and class design; calculation algorithms; batch
design; cross-cutting concerns; front-end design; and test design.

### 2.3 Out of Scope

**Build, deployment and operations.** HLD §§10, 12 and 13 already specify container topology,
image packaging, the internal registry, promotion by pull, immutable tags, rollback, the
observability approach and the operational runbook inventory at sufficient depth. Repeating
them here would create two sources of truth.

Consequently OI-02 (backup schedule and retention) and OI-05 (VM sizing) are **not closed by
this document**. Both are infrastructure concerns and are recorded in §38 with a named owner.

### 2.4 Audience

Back-end and front-end engineers building R1; the Delivery Lead approving the design;
Operations, for the file interface and validation sections.

### 2.5 Reference Documents

| Ref | Document |
|---|---|
| BRD | `../BRD/BRD_Customer_Portfolio_Holdings_Dashboard_R1.md` v1.0, 12-Aug-2026 |
| HLD | `../HLD/HLD_Customer_Portfolio_Holdings_Dashboard_R1.md` v1.0, 13-Aug-2026 |
| API | `openapi.yaml` — OpenAPI 3.1, this folder |
| UI/UX | `../PROMPTS/UIUX_Design_Brief_PortGate_R1.md` |

### 2.6 Notation

Requirement references are quoted verbatim from their source document: `FR-nn`, `BR-nn`,
`DR-nn`, `NFR-nn`, `SC-nn`, `OOS-nn`, `AS-nn`, `RSK-nn`, `GATE-nn` from the BRD; `ADR-nn`,
`OI-nn`, `HA-nn` from the HLD. Identifiers introduced by this document are prefixed
`VR-` (validation rule), `EC-` (error code), `TC-` (test case) and `LR-` (LLD-originated risk).

Database identifiers are `snake_case`. JSON identifiers are `camelCase`.

---

## 3. Design Constraints, Assumptions and Closure of HLD Open Items

### 3.1 Constraints Inherited and Binding

| Constraint | Source | Consequence in this design |
|---|---|---|
| Modular monolith, batch/serving split | HLD ADR-01, 3.1 | One codebase, two entrypoints (§20, §23) |
| BFF as a module, not a deployable | HLD ADR-02 | BFF endpoints live in the same Express app (§14) |
| Contract-first API specification | HLD ADR-03, 7.2 | `openapi.yaml` is authored first and enforced at runtime (§12) |
| Compute on write | HLD ADR-04 | No calculation on the request path; every figure is a stored column (§6, §23) |
| FIFO lots rebuilt from source each run | HLD ADR-05 | `fifo_lot` is a derived table, deleted and rebuilt per run (§8, §23) |
| Read-only end to end | HLD 9.3, BRD NFR-11 | Only `/auth/login` and `/auth/logout` mutate state; no admin write path (§14) |
| Synthetic data only | BRD DR-05, AS-05 | Relaxed auth and no masking, both gated (§28) |
| On-premise India | BRD SC-08, NFR-15, NFR-16 | No external dependency of any kind, including package CDNs at runtime |

### 3.2 Assumptions Introduced by This Document

| Ref | Assumption |
|---|---|
| LA-01 | PostgreSQL 16 is available on the provisioned VM or as a container with a host-mounted volume (HLD HA-03) |
| LA-02 | Node.js 20 LTS is the runtime for both serving and batch images |
| LA-03 | Operations can deliver all four inbound files in the pipe-delimited layout specified in §10, or an adapter is written for their native format within the ingestion module |
| LA-04 | Indian equity and ETF demat quantities are whole numbers in R1; the schema permits fractional units so R2 needs no migration |
| LA-05 | A single customer maps to a single demat account in R1, enforced by constraint |

### 3.3 Closure of HLD Open Items

| Ref | HLD open item | Decision | Section |
|---|---|---|---|
| **OI-01** | Migration as a distinct image or an alternate invocation of the application image | **Alternate invocation of the application image.** Same image, different entrypoint command. Guarantees the migration scripts are bit-identical to those the application expects, and holds the image count at three as HLD §13.1 states | §9.3 |
| **OI-02** | Backup schedule and retention for database volume, file archive and registry | **Not closed here.** Infrastructure concern; Part I of this document was descoped | §38 |
| **OI-03** | Watchdog cut-off time for the batch non-execution check | **08:00 IST.** One hour before the 09:00 service window opens, giving Operations time to react before customers arrive. Batch itself is scheduled at 06:00 IST | §26.4 |
| **OI-04** | Language, framework and relational engine selection | **Node.js 20 + plain JavaScript + Express 4; PostgreSQL 16; Angular 17 + TypeScript** | §4 |
| **OI-05** | Sizing of the R1 VM | **Not closed here.** Infrastructure concern | §38 |

---

## 4. Technology Stack and Version Matrix

### 4.1 Selected Stack

| Layer | Selection | Version |
|---|---|---|
| Back-end runtime | Node.js LTS | 20.x |
| Back-end language | **JavaScript (ECMAScript modules). TypeScript is not used** | ES2022 |
| Back-end framework | Express | 4.x |
| Relational engine | PostgreSQL | 16.x |
| Front-end framework | Angular | 17.x |
| Front-end language | TypeScript | 5.x |
| UI component library | PrimeNG | 17.x |
| Charting | ng2-charts + Chart.js | 5.x / 4.x |
| Front-end build | Angular CLI (esbuild) | 17.x |

### 4.2 Mandated Back-End Libraries

| Concern | Library | Why this one |
|---|---|---|
| Decimal arithmetic | `decimal.js` | Explicit rounding-mode control, required by §25. `big.js` is smaller but cannot express rounding modes |
| PostgreSQL driver | `pg` with pinned `pg-types` | `NUMERIC` must be returned as a string and never auto-cast to float — see §4.4 |
| Migrations | `node-pg-migrate` | Plain SQL up/down, compatible with the expand-contract rule in HLD §13.6 |
| Contract enforcement | `express-openapi-validator` | Validates **requests and responses** against `openapi.yaml` at runtime — see §4.5 |
| Input validation | `joi` | JavaScript-native; no TypeScript required |
| Structured logging | `pino` | JSON to stdout, matching HLD §12 |
| Session store | `express-session` + `connect-pg-simple` | Server-side sliding idle expiry (BRD NFR-08); survives an application restart |
| Password hashing | `argon2` | Memory-hard. Used even for synthetic credentials |
| File parsing | `csv-parse` | Streaming, delimiter-configurable, handles the pipe-delimited layout in §10 |
| CSV generation | `csv-stringify` | Server-side export assembly (BRD FR-29) |
| SMTP alerting | `nodemailer` | Ingestion failure alerts (BRD FR-34, HLD 8.5) |
| Unit testing | `vitest` | ESM-native, fast, no transpilation step |
| Static analysis | ESLint + `// @ts-check` + JSDoc with `checkJs` | Type checking without TypeScript syntax — see §4.4 |

### 4.3 Front-End Libraries

| Concern | Library |
|---|---|
| State | Angular Signals in a plain injectable service — no NgRx (§30) |
| HTTP | Angular `HttpClient` with an interceptor for 401 handling (§30.4) |
| Grid, modal, banner, search | PrimeNG `p-table`, `p-dialog`, `p-message`, `p-inputText` |
| Charts | `ng2-charts` wrapping Chart.js 4 |
| Unit testing | Jasmine + Karma (Angular default) |

### 4.4 Consequence of Plain JavaScript — Mandatory Controls

JavaScript has one numeric type, IEEE-754 double. `0.1 + 0.2` evaluates to
`0.30000000000000004`. Summing invested cost across lots (BR-02), dividing for average cost
(BR-03) and computing P&L percent (BR-04) compounds that drift. The failure mode is not a
crash — it is a plausible but wrong rupee figure on a customer's screen.

The language provides no protection. These four controls are therefore **mandatory, not
advisory**, and are enforced in code review:

| Ref | Control |
|---|---|
| **MC-01** | Every monetary, price, quantity and percentage value is a `Decimal` (from `decimal.js`) or a string. It is never a JavaScript `number` |
| **MC-02** | `pg-types` is pinned so `NUMERIC` (OID 1700) is returned as a **string**. It is never registered to a float parser |
| **MC-03** | An ESLint rule forbids `parseFloat`, `parseInt`, `Number()`, unary `+` and the arithmetic operators `+ - * /` on any value sourced from a `NUMERIC` column or from a request payload money field. Arithmetic goes through `Decimal` methods only |
| **MC-04** | `// @ts-check` with JSDoc annotations and `checkJs: true` is applied to the FIFO, valuation, aggregation and rounding modules — the four places where a wrong-type argument produces a silently wrong number |

**Residual risk, recorded as LR-01 in §38:** correctness depends entirely on these four controls
being enforced. The language does not enforce them.

### 4.5 Runtime Contract Enforcement

`express-openapi-validator` is mounted with **both** request and response validation enabled.

This matters more here than in a typical project. HLD ADR-03 accepted that contract conformance
would be verified at design review only, with no automated gate, and HLD RSK-11 records that a
mismatched SPA and back-end pair could reach UAT undetected. Enabling response validation
converts the OpenAPI document from documentation into an executable gate: a handler returning a
field the contract does not declare fails in Dev, not in front of the business owner.

This is a **partial mitigation of RSK-11**, recorded in §38. It does not close it — the SPA is
still versioned independently and the API client is generated, not verified at runtime.

> **Performance note.** Response validation adds measurable per-request cost. It is enabled in
> Dev and UAT. If NFR-01 measurement ever shows it material, it may be disabled in a future
> production profile — but not in R1, where UAT is the only environment that matters and
> correctness outranks latency at 50 users.

---

# Part B — Data Design

## 5. Entity-Relationship Model

```mermaid
erDiagram
    CUSTOMER        ||--|| APP_USER            : "authenticates as"
    CUSTOMER        ||--|| DEMAT_ACCOUNT       : "holds (1:1 in R1)"
    DEMAT_ACCOUNT   ||--o{ HISTORICAL_TRANSACTION : "sourced"
    DEMAT_ACCOUNT   ||--o{ DAILY_POSITION       : "sourced daily"
    DEMAT_ACCOUNT   ||--o{ FIFO_LOT             : "derived"
    DEMAT_ACCOUNT   ||--o{ HOLDING_VALUATION    : "derived"
    DEMAT_ACCOUNT   ||--|| PORTFOLIO_SUMMARY    : "derived"
    DEMAT_ACCOUNT   ||--o{ ALLOCATION_AGGREGATE : "derived"
    DEMAT_ACCOUNT   ||--o{ MOVER_RANKING        : "derived"
    DEMAT_ACCOUNT   ||--o{ PORTFOLIO_VALUATION_SNAPSHOT : "accumulates"
    SECURITY_MASTER ||--o{ HISTORICAL_TRANSACTION : "classifies"
    SECURITY_MASTER ||--o{ DAILY_POSITION       : "classifies"
    SECURITY_MASTER ||--o{ FIFO_LOT             : "classifies"
    SECURITY_MASTER ||--o{ HOLDING_VALUATION    : "classifies"
    SECURITY_MASTER ||--o{ SECURITY_PRICE       : "priced by"
    BATCH_RUN       ||--o{ DATA_QUALITY_LOG     : "produces"
    APP_USER        ||--o{ AUTH_AUDIT           : "generates"
```

### 5.1 Reading the Model

Three groups behave differently and the distinction drives §8:

- **Source-fed** — `security_master`, `historical_transaction`, `daily_position`,
  `security_price`. Populated from inbound files.
- **Derived** — `fifo_lot`, `holding_valuation`, `portfolio_summary`, `allocation_aggregate`,
  `mover_ranking`. Deleted and recomputed on every batch run. Never edited.
- **Accumulating** — `portfolio_valuation_snapshot`. One row per account per As-Of date, and the
  only table that grows without bound (HLD §6.2).

`security_price` is source-fed but retained by `price_date` rather than replaced, because
retaining it is what makes a rebuild of any past As-Of date possible (HLD §6.3).

---

## 6. Physical Database Schema

Conventions: `snake_case`; surrogate primary key `id BIGINT GENERATED ALWAYS AS IDENTITY` on
every table, with a `UNIQUE` constraint on the natural key; `TIMESTAMPTZ` for instants; `DATE`
for business dates; money and price `NUMERIC(19,4)`; quantity `NUMERIC(18,4)`; percentages
`NUMERIC(9,4)`.

> **Why 4 decimal places on stored money when the API returns 2.** Intermediate FIFO sums are
> computed and stored at 4dp so that rounding happens exactly once, at the presentation
> boundary (§25). Rounding each lot to 2dp before summing would introduce cumulative error
> across a 200-lot security.

### 6.1 `customer`

Customer identity. BRD AS-07 places onboarding out of scope, so `customer_ref` is the
externally-supplied identifier this system consumes rather than owns.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `customer_ref` | `VARCHAR(32)` | No | External customer identifier. `UNIQUE` |
| `full_name` | `VARCHAR(120)` | No | Displayed unmasked in R1 (NFR-09, GATE-02) |
| `created_at` | `TIMESTAMPTZ` | No | Default `now()` |
| `updated_at` | `TIMESTAMPTZ` | No | Default `now()` |

### 6.2 `app_user`

Authentication credentials, deliberately separate from `customer`.

Separating them costs one table and buys two things: BRD AS-07's premise that identity is
managed elsewhere stays structurally true, and GATE-01 (two-factor authentication) extends this
table without touching the customer record.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `customer_id` | `BIGINT` | No | FK → `customer(id)`. `UNIQUE` — one login per customer in R1 |
| `username` | `VARCHAR(64)` | No | `UNIQUE`, case-insensitive via `CITEXT` or a lower-case functional index |
| `password_hash` | `VARCHAR(255)` | No | Argon2id. Never plaintext, even for synthetic credentials |
| `is_active` | `BOOLEAN` | No | Default `true` |
| `created_at` | `TIMESTAMPTZ` | No | Default `now()` |

### 6.3 `demat_account`

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `customer_id` | `BIGINT` | No | FK → `customer(id)`. `UNIQUE` — enforces 1:1 in R1 |
| `bo_account_number` | `VARCHAR(16)` | No | `UNIQUE`. Depository BO account number. The field GATE-02 will mask |
| `depository` | `VARCHAR(8)` | No | `CHECK (depository IN ('NSDL','CDSL'))` |
| `opened_date` | `DATE` | Yes | Informational |

> **R2 note.** Dropping the `UNIQUE` constraint on `customer_id` is the only change required to
> support multiple demat accounts per customer. No table needs re-parenting, because every
> holding-scoped table already hangs off `demat_account_id` rather than `customer_id`.

### 6.4 `security_master`

Static reference set, keyed on ISIN. Required because the depository file carries ISIN and
quantity only (BRD DR-08). Overwritten in place on update, not versioned by effective date
(HLD §6.5).

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `isin` | `CHAR(12)` | No | `UNIQUE`. `CHECK (isin ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$')` |
| `security_name` | `VARCHAR(160)` | No | |
| `trading_symbol` | `VARCHAR(32)` | No | Searchable (FR-19) |
| `asset_class` | `VARCHAR(8)` | No | `CHECK (asset_class IN ('EQUITY','ETF'))` — BRD SC-03 |
| `sector` | `VARCHAR(64)` | Yes | `NULL` is legitimate; presented as `Unclassified` (FR-27) |
| `is_active` | `BOOLEAN` | No | Default `true` |
| `updated_at` | `TIMESTAMPTZ` | No | Default `now()` |

> `sector` is nullable by design. BRD FR-27 requires securities without a sector to be grouped
> under "Unclassified" rather than omitted, so a `NOT NULL DEFAULT 'Unclassified'` would destroy
> the distinction between "genuinely unclassified" and "Operations has not filled this in yet" —
> which RSK-05's mitigation depends on being able to see.

### 6.5 `security_price`

Previous-close prices. Retained by date rather than replaced, so any past As-Of date can be
rebuilt (HLD §6.3).

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `isin` | `CHAR(12)` | No | FK → `security_master(isin)` |
| `price_date` | `DATE` | No | The previous-close date |
| `close_price` | `NUMERIC(19,4)` | No | `CHECK (close_price > 0)` |
| `loaded_at` | `TIMESTAMPTZ` | No | Default `now()` |

`UNIQUE (isin, price_date)`

### 6.6 `historical_transaction`

One-time load establishing FIFO lots (BRD DR-10). Immutable after load (HLD §6.2). Ongoing
transaction capture is out of scope (DR-13), so this table receives no further writes in R1.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `demat_account_id` | `BIGINT` | No | FK → `demat_account(id)` |
| `isin` | `CHAR(12)` | No | FK → `security_master(isin)` |
| `transaction_type` | `VARCHAR(4)` | No | `CHECK (transaction_type = 'BUY')` — see note |
| `transaction_date` | `DATE` | No | |
| `quantity` | `NUMERIC(18,4)` | No | `CHECK (quantity > 0)` |
| `price` | `NUMERIC(19,4)` | No | `CHECK (price > 0)` |
| `source_line_number` | `INTEGER` | No | Line in the source file, for data-quality traceability |
| `loaded_at` | `TIMESTAMPTZ` | No | Default `now()` |

`UNIQUE (demat_account_id, isin, transaction_date, quantity, price, source_line_number)`

> **Why the CHECK constraint permits only `BUY`.** BRD BR-01 computes cost basis against
> "buy-side transaction history", BR-06 excludes realised P&L, and DR-13 excludes ongoing
> transaction capture. There is no sell feed in R1. Constraining the column makes that explicit
> rather than leaving a `SELL` value silently unhandled by the FIFO engine. Widening the
> constraint is the first migration R2 will need.

### 6.7 `daily_position`

Start-of-day holding quantities from the depository file. The authoritative source for quantity
(BRD DR-01, DR-14). Replaced on every successful run.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `demat_account_id` | `BIGINT` | No | FK → `demat_account(id)` |
| `isin` | `CHAR(12)` | No | FK → `security_master(isin)` |
| `as_of_date` | `DATE` | No | |
| `quantity` | `NUMERIC(18,4)` | No | `CHECK (quantity > 0)` |

`UNIQUE (demat_account_id, isin, as_of_date)`

### 6.8 `fifo_lot` — derived

Rebuilt in full on every batch run (HLD ADR-05).

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `demat_account_id` | `BIGINT` | No | FK → `demat_account(id)` |
| `isin` | `CHAR(12)` | No | FK → `security_master(isin)` |
| `as_of_date` | `DATE` | No | |
| `lot_sequence` | `INTEGER` | No | 1-based, oldest first — the FIFO order |
| `buy_date` | `DATE` | No | |
| `quantity` | `NUMERIC(18,4)` | No | `CHECK (quantity > 0)` |
| `buy_price` | `NUMERIC(19,4)` | No | `CHECK (buy_price > 0)` |
| `invested_cost` | `NUMERIC(19,4)` | No | `quantity × buy_price` (BR-02) |

`UNIQUE (demat_account_id, isin, as_of_date, lot_sequence)`

### 6.9 `holding_valuation` — derived

One row per held security per As-Of date. Every figure the dashboard displays for a holding is
a column here. Nothing is calculated at read time (HLD ADR-04).

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `demat_account_id` | `BIGINT` | No | FK → `demat_account(id)` |
| `isin` | `CHAR(12)` | No | FK → `security_master(isin)` |
| `as_of_date` | `DATE` | No | |
| `quantity` | `NUMERIC(18,4)` | No | From `daily_position` |
| `invested_cost` | `NUMERIC(19,4)` | No | Sum of open lot invested cost (BR-02) |
| `average_cost` | `NUMERIC(19,4)` | No | `invested_cost ÷ quantity` (BR-03) |
| `price_available` | `BOOLEAN` | No | `false` where no previous close exists (BR-12) |
| `current_price` | `NUMERIC(19,4)` | Yes | `NULL` when `price_available` is false |
| `current_value` | `NUMERIC(19,4)` | Yes | `quantity × current_price` (BR-09) |
| `unrealised_pnl_amount` | `NUMERIC(19,4)` | Yes | `current_value − invested_cost` (BR-04) |
| `unrealised_pnl_percent` | `NUMERIC(9,4)` | Yes | `(pnl ÷ invested_cost) × 100` (BR-04) |
| `portfolio_weight_percent` | `NUMERIC(9,4)` | Yes | `(current_value ÷ total valued) × 100` (BR-11) |
| `excluded_from_ranking` | `BOOLEAN` | No | `true` where invested cost is zero or price is unavailable (§24.6) |

`UNIQUE (demat_account_id, isin, as_of_date)`

`CHECK (price_available = false OR (current_price IS NOT NULL AND current_value IS NOT NULL))`

> The `CHECK` constraint is deliberate. It makes the BR-12 state machine impossible to violate
> from application code — a row cannot claim a price is available while carrying a null price.

### 6.10 `portfolio_summary` — derived

Summary band figures (BRD FR-01 to FR-04). Pre-aggregated rather than computed by a read-time
`SUM`, per ADR-04.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `demat_account_id` | `BIGINT` | No | FK → `demat_account(id)` |
| `as_of_date` | `DATE` | No | |
| `total_current_value` | `NUMERIC(19,4)` | No | Sum over valued holdings (BR-10) |
| `total_invested_cost` | `NUMERIC(19,4)` | No | Sum over **the same** valued holdings |
| `total_unrealised_pnl_amount` | `NUMERIC(19,4)` | No | `total_current_value − total_invested_cost` |
| `holding_count` | `INTEGER` | No | Holdings included in the totals |
| `excluded_holding_count` | `INTEGER` | No | Holdings excluded for unavailable price (BR-12) |

`UNIQUE (demat_account_id, as_of_date)`

> **This table encodes a decision the BRD did not make.** BR-12 excludes a price-unavailable
> holding from "valuation totals" but is silent on its invested cost. Retaining the cost while
> removing the value would understate total unrealised P&L by exactly that holding's invested
> cost — enough, on a large holding, to show a loss on a gaining portfolio. All three totals
> therefore exclude the same set. Recorded in §38.

### 6.11 `allocation_aggregate` — derived

Serves both the asset allocation donut (FR-22) and the sector allocation chart (FR-23).

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `demat_account_id` | `BIGINT` | No | FK → `demat_account(id)` |
| `as_of_date` | `DATE` | No | |
| `allocation_type` | `VARCHAR(12)` | No | `CHECK (allocation_type IN ('ASSET_CLASS','SECTOR'))` |
| `label` | `VARCHAR(64)` | No | Asset class or sector name; `Unclassified` where sector is null |
| `current_value` | `NUMERIC(19,4)` | No | |
| `percent` | `NUMERIC(9,4)` | No | |
| `holding_count` | `INTEGER` | No | |

`UNIQUE (demat_account_id, as_of_date, allocation_type, label)`

### 6.12 `mover_ranking` — derived

Top 5 gainers and bottom 5 losers (BRD FR-25, BR-14 to BR-17). Pre-ranked by the batch so the
ordering cannot vary between requests.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `demat_account_id` | `BIGINT` | No | FK → `demat_account(id)` |
| `as_of_date` | `DATE` | No | |
| `direction` | `VARCHAR(8)` | No | `CHECK (direction IN ('GAINER','LOSER'))` |
| `rank` | `SMALLINT` | No | `CHECK (rank BETWEEN 1 AND 5)` |
| `isin` | `CHAR(12)` | No | FK → `security_master(isin)` |
| `unrealised_pnl_percent` | `NUMERIC(9,4)` | No | |
| `unrealised_pnl_amount` | `NUMERIC(19,4)` | No | |

`UNIQUE (demat_account_id, as_of_date, direction, rank)`

> The same ISIN may legitimately appear as `GAINER` rank *n* and `LOSER` rank *m* when the
> portfolio holds fewer than ten securities. The unique constraint is on
> `(direction, rank)`, not on `isin`, precisely to permit this.

### 6.13 `portfolio_valuation_snapshot` — accumulating

Feeds the portfolio value trend (BRD FR-24, DR-19). The only unbounded table.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `demat_account_id` | `BIGINT` | No | FK → `demat_account(id)` |
| `as_of_date` | `DATE` | No | |
| `total_current_value` | `NUMERIC(19,4)` | No | |
| `created_at` | `TIMESTAMPTZ` | No | Default `now()` |

`UNIQUE (demat_account_id, as_of_date)`

> **The unique constraint is the correctness control.** HLD §8.3 and §14.5 both flag batch
> re-run idempotency as the highest-probability correctness defect in the design, and one that
> is invisible to inspection: if a re-run appends rather than replaces, the trend chart
> double-counts silently. The batch deletes by `(demat_account_id, as_of_date)` before
> inserting (§23.4), and this constraint means that if it ever fails to, the run aborts loudly
> instead of corrupting the series.

### 6.14 `batch_run`

Run outcome. This is what the external watchdog inspects (HLD §8.5, §12).

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `run_started_at` | `TIMESTAMPTZ` | No | |
| `run_completed_at` | `TIMESTAMPTZ` | Yes | `NULL` while running |
| `as_of_date` | `DATE` | Yes | `NULL` if the run failed before reading a file header |
| `status` | `VARCHAR(10)` | No | `CHECK (status IN ('RUNNING','SUCCESS','FAILED'))` |
| `failure_stage` | `VARCHAR(32)` | Yes | Stage name from §23.1 |
| `failure_reason` | `TEXT` | Yes | |
| `positions_loaded` | `INTEGER` | Yes | |
| `lots_built` | `INTEGER` | Yes | |
| `trace_id` | `UUID` | No | Correlates to the structured log for this run |

### 6.15 `data_quality_log`

Rejected records and excluded securities (BRD DR-12). **Regenerated per run, not accumulated**
(HLD §12) — Operations must read it as a current-state snapshot, not a ledger.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `batch_run_id` | `BIGINT` | No | FK → `batch_run(id)` `ON DELETE CASCADE` |
| `severity` | `VARCHAR(8)` | No | `CHECK (severity IN ('INFO','WARN','ERROR'))` |
| `category` | `VARCHAR(40)` | No | e.g. `CORPORATE_ACTION_EXCLUSION`, `PRICE_UNAVAILABLE`, `SECTOR_MISSING`, `ZERO_INVESTED_COST` |
| `isin` | `CHAR(12)` | Yes | |
| `source_line_number` | `INTEGER` | Yes | |
| `message` | `TEXT` | No | |

### 6.16 `system_state`

Single row. The freshness state consumed by every read (HLD §8.4).

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `SMALLINT` | No | PK, `CHECK (id = 1)` — enforces exactly one row |
| `published_as_of_date` | `DATE` | Yes | `NULL` before the first successful run — the cold-start condition |
| `freshness` | `VARCHAR(8)` | No | `CHECK (freshness IN ('CURRENT','STALE'))` |
| `last_successful_run_id` | `BIGINT` | Yes | FK → `batch_run(id)` |
| `updated_at` | `TIMESTAMPTZ` | No | Default `now()` |

> `CHECK (id = 1)` is not decoration. Freshness is the single most safety-critical piece of
> state in the system (FR-35 forbids stale data being presented silently). A second row would
> make "the current freshness" ambiguous, and the ambiguity would surface as a customer seeing
> stale figures labelled current.

### 6.17 `auth_audit`

Login and logout only. Dashboard views, CSV exports, search executions and ingestion runs are
explicitly out of scope for R1 (BRD NFR-14) — export audit logging is GATE-03 and TODO-01.

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `BIGINT` identity | No | PK |
| `app_user_id` | `BIGINT` | Yes | `NULL` on a failed login with an unknown username |
| `username_attempted` | `VARCHAR(64)` | No | Recorded even when the user does not exist |
| `event_type` | `VARCHAR(16)` | No | `CHECK (event_type IN ('LOGIN_SUCCESS','LOGIN_FAILURE','LOGOUT'))` |
| `event_at` | `TIMESTAMPTZ` | No | Default `now()` |
| `source_ip` | `INET` | Yes | |
| `trace_id` | `UUID` | No | |

### 6.18 Tool-Managed Tables

| Table | Owner | Purpose |
|---|---|---|
| `session` | `connect-pg-simple` | `sid`, `sess`, `expire`. Server-side sessions surviving restart |
| `pgmigrations` | `node-pg-migrate` | Applied migration ledger |

Neither is hand-written. Both appear in the DDL appendix for completeness.

---

## 7. Index Design and Rationale

Every index below exists to serve a named access path. No speculative indexes are created —
at 200 holdings per account and under 50 accounts, an unnecessary index costs more in write
time during the batch than it saves on read.

| Index | Table | Columns | Serves |
|---|---|---|---|
| `uq_customer_ref` | `customer` | `customer_ref` | Natural-key integrity |
| `uq_app_user_username` | `app_user` | `lower(username)` | Login lookup (§13); case-insensitive |
| `uq_app_user_customer` | `app_user` | `customer_id` | Enforces one login per customer |
| `uq_demat_customer` | `demat_account` | `customer_id` | Enforces 1:1 in R1 |
| `uq_demat_bo_number` | `demat_account` | `bo_account_number` | Natural-key integrity |
| `uq_security_isin` | `security_master` | `isin` | Join target for every holding table |
| `idx_security_asset_class` | `security_master` | `asset_class` | Asset-class aggregation (§24.5) |
| `uq_price_isin_date` | `security_price` | `isin, price_date` | Price lookup during valuation |
| `idx_price_date` | `security_price` | `price_date` | Bulk price load for one date |
| `idx_hist_txn_lookup` | `historical_transaction` | `demat_account_id, isin, transaction_date` | FIFO rebuild scan order (§24.2) |
| `uq_position_natural` | `daily_position` | `demat_account_id, isin, as_of_date` | Idempotent reload |
| `uq_lot_natural` | `fifo_lot` | `demat_account_id, isin, as_of_date, lot_sequence` | Idempotent rebuild; also the modal's lot ordering |
| `uq_holding_val_natural` | `holding_valuation` | `demat_account_id, isin, as_of_date` | Idempotent rebuild; `GET /holdings/{isin}` |
| `idx_holding_val_account_date` | `holding_valuation` | `demat_account_id, as_of_date` | `GET /holdings` full-set read |
| `uq_summary_natural` | `portfolio_summary` | `demat_account_id, as_of_date` | `GET /portfolio/summary` |
| `uq_allocation_natural` | `allocation_aggregate` | `demat_account_id, as_of_date, allocation_type, label` | Both allocation endpoints |
| `uq_mover_natural` | `mover_ranking` | `demat_account_id, as_of_date, direction, rank` | `GET /movers`; guarantees stable ordering |
| `uq_snapshot_natural` | `portfolio_valuation_snapshot` | `demat_account_id, as_of_date` | **Idempotency guard** (§6.13) |
| `idx_snapshot_range` | `portfolio_valuation_snapshot` | `demat_account_id, as_of_date DESC` | 90-day trend window (§14) |
| `idx_batch_run_date` | `batch_run` | `as_of_date, status` | Watchdog check (§26.4) |
| `idx_dq_log_run` | `data_quality_log` | `batch_run_id` | Operations report |
| `idx_auth_audit_user` | `auth_audit` | `app_user_id, event_at DESC` | Audit retrieval |

### 7.1 Deliberately Absent

| Not created | Why |
|---|---|
| Full-text index on `security_name` | Search is executed client-side over the full 200-row set (§17). A server-side text index would serve no query |
| Index on `holding_valuation.unrealised_pnl_percent` | Movers are pre-ranked into `mover_ranking` by the batch. No read-time sort exists to support |
| Index on `historical_transaction.loaded_at` | The table is written once and never queried by load time |

---

## 8. Table Lifecycle Classification

This classification determines how the batch treats each table, and getting it wrong is how the
double-counted trend chart in §6.13 would happen.

| Table | Lifecycle | Batch behaviour |
|---|---|---|
| `customer`, `app_user`, `demat_account` | Reference, seeded | Untouched by the batch |
| `security_master` | Reference, file-fed | **Upsert on ISIN.** Overwritten in place (HLD §6.5) |
| `security_price` | Source-fed, retained | **Insert new `price_date` rows.** Prior dates retained |
| `historical_transaction` | Source of record, immutable | Loaded once. Untouched by subsequent runs |
| `daily_position` | Source-fed, replaced | `DELETE` all, then `INSERT` |
| `fifo_lot` | **Derived** | `DELETE` all, then rebuild from `historical_transaction` |
| `holding_valuation` | **Derived** | `DELETE` all, then `INSERT` |
| `portfolio_summary` | **Derived** | `DELETE` all, then `INSERT` |
| `allocation_aggregate` | **Derived** | `DELETE` all, then `INSERT` |
| `mover_ranking` | **Derived** | `DELETE` all, then `INSERT` |
| `portfolio_valuation_snapshot` | **Accumulating** | `DELETE` for **this As-Of date only**, then `INSERT` |
| `data_quality_log` | Operational, per-run | `DELETE` all, then `INSERT` for this run |
| `batch_run` | Operational, accumulating | `INSERT` one row per run |
| `system_state` | Operational, single row | `UPDATE` |
| `auth_audit` | Operational, accumulating | Untouched by the batch |

### 8.1 `DELETE` and `INSERT`, Never `TRUNCATE`

Derived tables are cleared with `DELETE`, not `TRUNCATE`, for one specific reason:

`TRUNCATE` acquires an `ACCESS EXCLUSIVE` lock, which blocks readers for its duration. A
customer loading the dashboard while the batch runs would hang. `DELETE` inside a transaction
relies on PostgreSQL MVCC — readers continue to see the previous committed state throughout,
and switch atomically at `COMMIT`.

The batch is scheduled outside the service window (§26.3), so this should never be exercised.
It is specified anyway because "should never" is not "cannot", and the failure mode of a manual
Operations re-run at 11:00 on a Tuesday is a hung dashboard for every pilot user.

### 8.2 Growth

| Table | Rows at go-live | Rows after 2 years |
|---|---|---|
| `daily_position` | ≤ 10,000 | ≤ 10,000 (replaced) |
| `fifo_lot` | ~50,000 | ~50,000 (rebuilt) |
| `holding_valuation` | ≤ 10,000 | ≤ 10,000 (replaced) |
| `portfolio_valuation_snapshot` | 50 | **~26,000** (accumulating) |
| `security_price` | ~500 | ~250,000 |
| `batch_run` | 1 | ~520 |

Only the last three grow. All are trivial for PostgreSQL. Recorded because HLD §6.2 asked for
the differing lifecycle within a single schema to be noted for R2 capacity planning.

---

## 9. Schema Migration Design, Seed Data and Volumetrics

### 9.1 Migration Tooling and Naming

`node-pg-migrate` with plain SQL up and down scripts.

Naming: `NNNN_verb_object.sql`, zero-padded and sequential — `0001_create_reference_tables.sql`,
`0002_create_source_tables.sql`, `0003_create_derived_tables.sql`,
`0004_create_operational_tables.sql`, `0005_seed_pilot_data.sql`.

### 9.2 Expand-Contract Rule — Binding

HLD §13.6 makes the schema forward-only, with rollback performed by redeploying the previous
image tag. That only works if migrations are backward-compatible.

**Rule:** within a single release, add — never drop or rename a column that the previous
release's code still reads. A column is dropped in the release *after* the one that stopped
using it.

Violating this makes rollback fatal rather than merely inconvenient: the previous application
image would start against a newer schema and fail on a missing column, with no forward path
either.

### 9.3 Migration Execution — closes OI-01

Migrations run as an **alternate invocation of the application image** — the same image, a
different entrypoint command, executed as a one-shot step that must complete before the
application and batch containers start.

Rationale, extending HLD §13.4:

- The migration scripts are then bit-identical to those the running application expects. A
  separate image would be a fourth artefact requiring lockstep versioning with the application.
- HLD §13.1 already describes the migration unit as "back-end codebase, migration invocation",
  so this closes OI-01 consistently with the approved packaging model rather than adding to it.
- Auto-running migrations at container startup remains rejected, per HLD §13.4: both the
  application and batch images carry the scripts, so both would attempt to migrate,
  producing non-deterministic ordering and lock contention.

### 9.4 Seed Data

Executed by migration `0005`, differing by environment through the environment file:

| Seeded | Content |
|---|---|
| `customer`, `app_user`, `demat_account` | Pilot customers with Argon2id password hashes. BRD AS-07 places onboarding out of scope and HLD §9.3 forbids an admin write path, so seeding is the only route |
| `security_master` | Initial reference set, thereafter maintained by the Operations file feed (§10.4) |
| `system_state` | Single row, `published_as_of_date = NULL`, `freshness = 'STALE'` — the honest cold-start state |
| `portfolio_valuation_snapshot` | **UAT only** — approximately 60 backfilled daily snapshots. See §9.5 |

### 9.5 Snapshot Backfill — UAT Only

BRD FR-26 and RSK-03 record that the trend chart is empty at go-live and may be perceived as a
defect. SU-01 makes business-owner UAT acceptance the primary success criterion.

Therefore:

- **UAT** is seeded with ~60 daily snapshots generated from plausible price movement, so FR-24
  is demonstrable as a working feature rather than an empty box the business owner is talked
  past.
- **Dev** is seeded with **no** snapshots, so FR-26's empty state is genuinely exercised during
  development rather than assumed.

HLD §14.4 already mandates separate Dev and UAT data sets, so this costs configuration rather
than engineering.

> **Honesty note for the business owner.** The UAT trend chart is backfilled synthetic history.
> On the first production day the chart will show a single point. This is expected behaviour
> per FR-26, not a regression.

---

# Part C — Inbound File Interfaces

## 10. Inbound File Layout Specifications

### 10.1 Common Structure

All four inbound files share one structure: **pipe-delimited, with a header record, detail
records and a trailer record.**

```
H|<file_type>|<as_of_date YYYYMMDD>|<generated_at YYYYMMDDHHMMSS>|<source_id>
D|<field>|<field>|...
D|<field>|<field>|...
T|<detail_record_count>|<control_total>
```

Rationale for this format over the alternatives:

- It reflects how NSDL and CDSL DPM extracts are actually structured, so BRD DR-02's premise —
  that a production broking back-office feed replaces the file drop later — remains a change of
  parsing detail rather than a rewrite.
- The trailer carries **record count and control total in the same file as the data**, so BRD
  DR-03's three checks (structure, record count, control total) are satisfiable without a
  companion `.ctl` file that could arrive late, arrive stale, or not arrive at all.
- Pipe delimiting removes the comma-inside-security-name escaping problem entirely. Indian
  security names routinely contain commas.

Common rules:

| Rule | Detail |
|---|---|
| Encoding | UTF-8, no BOM |
| Line ending | `LF` or `CRLF`, both accepted |
| Empty value | Two consecutive pipes. Not the literal string `NULL` |
| Dates | `YYYYMMDD` |
| Decimals | Plain, unsigned unless stated, `.` separator, no thousands separator |
| Drop location | `${INBOUND_DIR}` on the host filesystem, mounted into the batch container |
| Archive | Moved to `${ARCHIVE_DIR}/<as_of_date>/` after processing, success or failure |

### 10.2 Daily SOD Holdings File

**Filename:** `PORTGATE_HOLDINGS_YYYYMMDD.psv` · **Frequency:** daily · **BRD:** DR-01, DR-14

| Position | Field | Type | Notes |
|---|---|---|---|
| 1 | Record type | `D` | |
| 2 | BO account number | 16 chars | Must exist in `demat_account` |
| 3 | ISIN | 12 chars | Must exist in `security_master` |
| 4 | Quantity | Decimal | Greater than zero |

**Control total:** sum of quantity across all detail records, to 4 decimal places.

```
H|HOLDINGS|20260813|20260813053000|CDSL
D|1208160012345678|INE002A01018|150.0000
D|1208160012345678|INE467B01029|60.0000
D|1208160012345678|INF204KB14I2|500.0000
T|3|710.0000
```

### 10.3 One-Time Historical Transaction File

**Filename:** `PORTGATE_HISTTXN_YYYYMMDD.psv` · **Frequency:** once · **BRD:** DR-10 to DR-13

| Position | Field | Type | Notes |
|---|---|---|---|
| 1 | Record type | `D` | |
| 2 | BO account number | 16 chars | |
| 3 | ISIN | 12 chars | |
| 4 | Transaction type | 4 chars | `BUY` only — see §6.6 |
| 5 | Transaction date | `YYYYMMDD` | Not in the future |
| 6 | Quantity | Decimal | Greater than zero |
| 7 | Price | Decimal | Greater than zero |

**Control total:** sum of `quantity × price` across all detail records, to 4 decimal places.

```
H|HISTTXN|20260801|20260801190000|OPS
D|1208160012345678|INE002A01018|BUY|20241119|100.0000|2380.0000
D|1208160012345678|INE002A01018|BUY|20250304|50.0000|2471.0000
T|2|361650.0000
```

> **Corporate action exclusion.** BRD DR-11 requires securities that experienced a corporate
> action within the history period to be excluded from this load, because no adjustment logic
> exists in R1. The file carries no corporate-action marker, so exclusion is applied by
> Operations **before** the file is produced, and the excluded ISIN list is supplied alongside
> it as `PORTGATE_CAEXCL_YYYYMMDD.psv` (same structure, detail record: `D|<ISIN>|<reason>`).
> Every excluded ISIN is written to `data_quality_log` with category
> `CORPORATE_ACTION_EXCLUSION` (DR-12).

### 10.4 Previous Close Price File

**Filename:** `PORTGATE_PRICES_YYYYMMDD.psv` · **Frequency:** daily · **BRD:** DR-15, BR-08

| Position | Field | Type | Notes |
|---|---|---|---|
| 1 | Record type | `D` | |
| 2 | ISIN | 12 chars | |
| 3 | Price date | `YYYYMMDD` | The previous close date |
| 4 | Close price | Decimal | Greater than zero |

**Control total:** sum of close price across all detail records, to 4 decimal places.

```
H|PRICES|20260813|20260813053000|OPS
D|INE002A01018|20260812|2895.7500
D|INE467B01029|20260812|3655.2000
T|2|6550.9500
```

> A held ISIN absent from this file is **not** an error. It sets `price_available = false` on
> that holding (BR-12) and writes a `PRICE_UNAVAILABLE` entry to the data quality log. The
> daily load proceeds.

### 10.5 Security Master File

**Filename:** `PORTGATE_SECMASTER_YYYYMMDD.psv` · **Frequency:** on change · **BRD:** DR-06 to DR-09

| Position | Field | Type | Notes |
|---|---|---|---|
| 1 | Record type | `D` | |
| 2 | ISIN | 12 chars | |
| 3 | Security name | ≤ 160 chars | |
| 4 | Trading symbol | ≤ 32 chars | |
| 5 | Asset class | 3–6 chars | `EQUITY` or `ETF` |
| 6 | Sector | ≤ 64 chars | **May be empty** — presented as `Unclassified` (FR-27) |

**Control total:** detail record count, repeated. The file carries no numeric amount to total.

```
H|SECMASTER|20260813|20260813051500|OPS
D|INE002A01018|Reliance Industries Ltd|RELIANCE|EQUITY|Energy
D|INE467B01029|Tata Consultancy Services Ltd|TCS|EQUITY|Information Technology
D|INF204KB14I2|Nippon India ETF Nifty BeES|NIFTYBEES|ETF|
T|3|3
```

> **Why a file and not an admin screen.** HLD §9.3 states the system is read-only end to end and
> explicitly rejects an admin write path. Delivering the security master as a file keeps that
> guarantee intact and gives the update the same validation, archival and data-quality-log
> treatment every other feed receives. Direct DBA SQL was rejected for the opposite reason: it
> would be unvalidated, unarchived and unlogged, and a mistyped sector code silently
> reclassifies past allocation views (HLD §6.5).

### 10.6 Physical Layout on the Host

```
${INBOUND_DIR}/                      inbound drop, watched by the batch
${ARCHIVE_DIR}/<as_of_date>/         processed files, retained indefinitely in R1
${REJECT_DIR}/<as_of_date>/          files that failed validation, retained for Ops
```

Raw file retention is indefinite in R1 (HLD §6.6) because it is what makes the rebuild model in
HLD §6.3 possible: any As-Of date can be reconstructed from its source file. A retention and
purge policy becomes mandatory under DPDP before real data (GATE-04).

---

## 11. Validation Rule Catalogue, Reject Handling and Data Quality Log

### 11.1 Validation Rules

Validation runs in three passes. **A file failing any `FATAL` rule is not loaded, and the
previous successful load is retained in full** (BRD DR-04).

**Pass 1 — Structural**

| Ref | Rule | Severity |
|---|---|---|
| VR-01 | File is present and non-empty | FATAL |
| VR-02 | First record is a header, type `H` | FATAL |
| VR-03 | Last record is a trailer, type `T` | FATAL |
| VR-04 | Header `file_type` matches the expected type for the filename | FATAL |
| VR-05 | Header `as_of_date` matches the date embedded in the filename | FATAL |
| VR-06 | Every intermediate record is type `D` | FATAL |
| VR-07 | Every detail record has the exact field count for its file type | FATAL |
| VR-08 | Encoding is valid UTF-8 | FATAL |

**Pass 2 — Control**

| Ref | Rule | Severity |
|---|---|---|
| VR-09 | Trailer record count equals the actual count of `D` records | FATAL |
| VR-10 | Trailer control total equals the recomputed control total, to 4dp exactly | FATAL |
| VR-11 | Header `as_of_date` is not in the future | FATAL |
| VR-12 | Header `as_of_date` is not older than the currently published As-Of date | FATAL |

> VR-12 prevents a stale file re-processing and silently rolling the book of record backwards.
> An intentional replay of an older date is an Operations action performed with an explicit
> override flag, recorded in `batch_run.failure_reason` as an override.

**Pass 3 — Referential and domain**

| Ref | Rule | Severity | Action on failure |
|---|---|---|---|
| VR-13 | BO account number exists in `demat_account` | FATAL | Reject file |
| VR-14 | ISIN matches the ISIN format regex | FATAL | Reject file |
| VR-15 | ISIN exists in `security_master` | **WARN** | Skip record, log `ISIN_NOT_IN_MASTER` |
| VR-16 | Quantity is numeric and greater than zero | FATAL | Reject file |
| VR-17 | Price is numeric and greater than zero | FATAL | Reject file |
| VR-18 | Transaction date is not in the future | FATAL | Reject file |
| VR-19 | Asset class is `EQUITY` or `ETF` | FATAL | Reject file |
| VR-20 | No duplicate `(account, ISIN)` within a holdings file | FATAL | Reject file |
| VR-21 | Held ISIN has a price for the As-Of date | **WARN** | `price_available = false`, log `PRICE_UNAVAILABLE` |
| VR-22 | Security has a non-empty sector | **INFO** | Present as `Unclassified`, log `SECTOR_MISSING` |
| VR-23 | Holding's computed invested cost is greater than zero | **WARN** | `excluded_from_ranking = true`, log `ZERO_INVESTED_COST` |

> **VR-23 exists to prevent a total daily outage.** Unrealised P&L percent is
> `pnl ÷ invested_cost`. PostgreSQL raises `division_by_zero` (SQLSTATE 22012) on
> `NUMERIC / 0`, and the batch runs as a single all-or-nothing transaction (§23.3) — so one
> holding with zero invested cost would abort the entire daily load for every pilot user.
> Computing in `decimal.js` instead does not save it: `Decimal(x).div(0)` yields `Infinity`,
> which would then rank first in the top gainers panel. Neither outcome is acceptable, so the
> case is detected and excluded explicitly. The BRD does not specify this; recorded in §38.

### 11.2 Reject Handling

On any FATAL failure:

1. The transaction rolls back. Nothing is written to any derived or source-fed table.
2. The file is moved to `${REJECT_DIR}/<as_of_date>/`.
3. `batch_run.status` is set to `FAILED`, with `failure_stage` and `failure_reason` populated.
4. `system_state.freshness` is set to `STALE`. `published_as_of_date` is **left unchanged**, so
   the previous successful load continues to serve (BRD FR-32).
5. An SMTP alert is sent to the Operations mailbox (BRD FR-34, §26.5).
6. The dashboard continues to serve, with the stale-data banner rendered from
   `meta.freshness` (BRD FR-33, FR-36).

Step 6 is the requirement most easily lost in implementation. **A validation failure must never
make the dashboard unavailable** (FR-36) and must never let stale data be presented as current
(FR-35). Both are Must-priority, and SU-03 makes demonstrating this flow an acceptance
criterion.

### 11.3 Data Quality Log

Written to `data_quality_log`, **regenerated per run** (HLD §12). Operations must read it as
current state, not as a ledger — a WARN that disappears next run means the underlying issue was
resolved, not that it was missed.

| Category | Severity | Raised when |
|---|---|---|
| `CORPORATE_ACTION_EXCLUSION` | INFO | ISIN excluded from the historical load (DR-11, DR-12) |
| `ISIN_NOT_IN_MASTER` | WARN | Held ISIN absent from the security master (VR-15) |
| `PRICE_UNAVAILABLE` | WARN | No previous close for a held ISIN (VR-21, BR-12) |
| `SECTOR_MISSING` | INFO | Security has no sector; shown as `Unclassified` (VR-22, FR-27) |
| `ZERO_INVESTED_COST` | WARN | Invested cost is zero; excluded from movers (VR-23) |
| `FILE_REJECTED` | ERROR | A FATAL rule failed; file not loaded (DR-04) |

The log is included in the Operations alert email as a summary count by category, so a
recurring WARN is visible without anyone querying the database.

---

# Part D — API Design

> The authoritative, machine-readable contract is **`openapi.yaml` in this folder**. It
> validates clean against OpenAPI 3.1 (`npx @redocly/cli lint openapi.yaml`). This part explains
> the contract and records the decisions behind it; where the two ever disagree, `openapi.yaml`
> wins, because it is the artefact `express-openapi-validator` enforces at runtime.

## 12. API Conventions, Versioning and Response Envelope

### 12.1 Conventions

| Aspect | Decision |
|---|---|
| Style | Synchronous REST over JSON (HLD §7.1) |
| Base path | `/api/v1` |
| Resource naming | Plural nouns, `kebab-case` paths, `camelCase` JSON fields |
| Verbs | `GET` for all reads. `POST` only on `/auth/login` and `/auth/logout` |
| Content type | `application/json` on success; `application/problem+json` on error; `text/csv` on export |
| Character encoding | UTF-8 |
| Dates | ISO 8601 `YYYY-MM-DD`. Instants ISO 8601 with offset |
| Idempotency | Every `GET` is safe and idempotent. `/auth/logout` is idempotent within a session |

### 12.2 Versioning

**URL path versioning: `/api/v1`.**

Chosen over header-based negotiation because it is trivially visible in logs and browser tools,
`express-openapi-validator` mounts cleanly on a path prefix, and a Phase 2 mobile client can
pin a version without custom header plumbing. A breaking change produces `/api/v2` served
alongside `/api/v1`; the two never share handlers.

### 12.3 Response Envelope

Every successful response is:

```json
{
  "meta": {
    "asOfDate": "2026-08-13",
    "freshness": "CURRENT",
    "generatedAt": "2026-08-13T09:14:22+05:30"
  },
  "data": { }
}
```

| Field | Meaning |
|---|---|
| `meta.asOfDate` | The single As-Of date to which both quantities and prices are aligned (BRD DR-16, DR-17) |
| `meta.freshness` | `CURRENT` or `STALE` (BRD FR-33, FR-35) |
| `meta.generatedAt` | When the serving process assembled the response. **Not** a data timestamp |

**Why an envelope rather than headers.** BRD FR-35 requires that stale data is never displayed
silently. Carrying freshness in an HTTP header would let a developer consume `response.body`
while never reading the header — which is exactly the failure FR-35 describes. Putting it in the
body means the client cannot destructure `data` without the freshness state being present in
the same object it destructured from. This converts a UI discipline into a contract property,
which is what HLD §8.4 asks for.

**Why on every endpoint, not just the dashboard aggregate.** A Phase 2 native mobile client
(BRD OOS-06, RSK-07) may call only the generic resources. If freshness rode only on
`/dashboard`, that client would never see it, silently reintroducing the FR-35 risk on a channel
that did not exist at design time.

### 12.4 Money, Percentage and Quantity Representation

All monetary, percentage and quantity values are **JSON strings, pre-rounded server-side**.

```json
{ "currentValue": "434362.50", "unrealisedPnlPercent": "-4.31", "quantity": "150.0000" }
```

Two reasons:

1. **Strings, not numbers.** `JSON.parse` produces an IEEE-754 double. A JSON number invites the
   client to perform arithmetic, which is exactly what control MC-01 (§4.4) forbids.
2. **Pre-rounded, once, on the server.** The CSV export (FR-29) is generated server-side while
   the dashboard formats client-side. If the server sent full 4dp precision and each side
   rounded independently, a one-paisa disagreement between the screen and the export would be
   possible — and during UAT that reads as a defect, not a rounding artefact. Rounding once, at
   the server boundary, makes screen and export identical by construction.

Scales: money 2dp, percentage 2dp, quantity 4dp. Stored at 4dp (§6); rounded at the boundary
(§25).

### 12.5 Null Semantics

`null` means "genuinely not available", never "zero". A holding with no previous close returns
`currentValue: null` and `priceAvailable: false` — not `currentValue: "0.00"`, which would
assert a value the system does not have and violate the FR-35 principle (BRD BR-12).

### 12.6 Caching

`Cache-Control: private, no-store` on every response.

The data changes only once per day, so caching is tempting. It is rejected: a cached response
carries a stale `meta.freshness`, and a customer could be shown `CURRENT` after the batch has
flipped the state to `STALE`. Freshness correctness outranks a saving that 50 users cannot
perceive.

---

## 13. Authentication and Session Contract

### 13.1 Mechanism

| Aspect | Decision |
|---|---|
| Credentials | Username and password only (BRD NFR-07) |
| Password storage | Argon2id via the `argon2` library. Never plaintext, even for synthetic credentials |
| Session | Server-side, stored in PostgreSQL via `connect-pg-simple` |
| Transport | `HttpOnly; Secure; SameSite=Strict` cookie named `portgate.sid` |
| Idle timeout | **Sliding, 5 minutes** (BRD NFR-08) |
| Absolute timeout | None in R1 |

**Why a cookie and not a bearer token.** NFR-08 specifies an *idle* timeout. A stateless JWT
cannot express a sliding expiry without refresh-token machinery, and cannot be revoked at
logout. `HttpOnly` additionally keeps the credential out of reach of script, which matters
because the SPA renders a data grid.

`SameSite=Strict` is safe here because the SPA is served from the same origin through the
reverse proxy (HLD §10.5), and the system exposes no cross-site flows.

### 13.2 Sliding Expiry

`express-session` is configured with `rolling: true` and `maxAge: 300000`. Every authenticated
request resets the window.

**Exception:** `GET /auth/session` does **not** extend it. The SPA calls that endpoint on boot
to decide whether to show the dashboard or the login screen; if it renewed the session, a
browser tab left open on a poll would keep the session alive indefinitely and NFR-08 would never
fire.

### 13.3 The Client Timer Is Not a Security Control

The SPA runs its own idle timer and shows a warning modal at 4 minutes 30 seconds (§32.4).

**The server is the sole authority.** The client timer exists so the customer is warned rather
than silently ejected mid-read. If the two ever disagree, the server wins and the client learns
about it through a `401`. A client-side-only timeout would not satisfy NFR-08 at all — it is
trivially bypassed and does not terminate the server session.

### 13.4 Audit

`LOGIN_SUCCESS`, `LOGIN_FAILURE` and `LOGOUT` are written to `auth_audit` (BRD NFR-13).

`LOGIN_FAILURE` records `username_attempted` even when no such user exists, with
`app_user_id` null. Without it, a login failure against an unknown username leaves no trace at
all.

**Dashboard views, CSV exports, search executions and ingestion runs are deliberately not
audited** (BRD NFR-14). Export audit logging is TODO-01 and GATE-03 — a mandatory prerequisite
before real customer data.

### 13.5 Not Implemented in R1

| Absent | Reason |
|---|---|
| Two-factor authentication | GATE-01 — mandatory before real data |
| Password reset / forgot password | AS-07 places onboarding and identity out of scope |
| Account lockout, login rate limiting | Not required by the BRD. Recorded as LR-02 in §38 |
| Field masking of PAN or BO account number | GATE-02 — mandatory before real data |

---

## 14. Endpoint Catalogue

| # | Method | Path | Auth | Purpose | BRD Ref |
|---|---|---|---|---|---|
| 1 | `POST` | `/api/v1/auth/login` | No | Authenticate, establish session | NFR-07, flow 9.2 |
| 2 | `POST` | `/api/v1/auth/logout` | Yes | Terminate session | NFR-13 |
| 3 | `GET` | `/api/v1/auth/session` | Yes | Current session, without extending idle timer | NFR-08 |
| 4 | `GET` | `/api/v1/dashboard` | Yes | **BFF aggregate** — entire first paint | FR-01…FR-33 |
| 5 | `GET` | `/api/v1/portfolio/summary` | Yes | Summary band figures | FR-01…FR-04 |
| 6 | `GET` | `/api/v1/holdings` | Yes | All holdings, grouped by asset class | FR-07…FR-12 |
| 7 | `GET` | `/api/v1/holdings/{isin}` | Yes | Security detail with FIFO lots | FR-13…FR-16 |
| 8 | `GET` | `/api/v1/allocations/asset-class` | Yes | Asset allocation donut | FR-22 |
| 9 | `GET` | `/api/v1/allocations/sector` | Yes | Sector allocation chart | FR-23, FR-27 |
| 10 | `GET` | `/api/v1/movers` | Yes | Top 5 gainers, bottom 5 losers | FR-25, BR-14…BR-17 |
| 11 | `GET` | `/api/v1/snapshots` | Yes | Portfolio value trend series | FR-24, FR-26 |
| 12 | `GET` | `/api/v1/exports/holdings.csv` | Yes | CSV export, full detail set | FR-28…FR-30 |

### 14.1 Why Hybrid Granularity

Endpoint 4 is a BFF aggregate. Endpoints 5 to 11 are generic Book-of-Record resources that
return the same underlying data individually.

This is the shape HLD ADR-02 describes, and it resolves a real tension:

- A **single aggregate only** would shape the entire contract around one screen. BRD DR-02
  requires the contract to survive a back-office replacement, and RSK-07 warns that a
  screen-shaped contract would force a Phase 2 mobile client to define a second one.
- **Granular resources only** would mean six parallel round trips on page load against the
  2-second P95 target (NFR-01), with six loading and error states in the SPA.

The aggregate exists purely for latency and orchestration. **It introduces no figure that
cannot be obtained from the generic resources**, so a mobile client using only those resources
sees identical numbers. That property is a design constraint, not an accident — it is asserted
by test case TC-API-03 (§34).

### 14.2 Why No Pagination on `/holdings`

BRD NFR-06 caps a portfolio at 200 holdings. The full grouped set is roughly 60–80 KB gzipped.

Returning it whole means asset-class grouping (FR-07) and free-text search (FR-19, FR-20 —
"without a full page reload") both execute instantly with no further round trip. Paginating
would break grouping across page boundaries, limit client-side search to the current page, and
require pagination UI that appears nowhere in BRD §11.

A cursor was also rejected: speculative contract surface that nothing in R1 exercises, and
untested contract surface is a liability under HLD RSK-11.

### 14.3 What Is Deliberately Absent

| Absent endpoint | Reason |
|---|---|
| Any `POST`, `PUT`, `PATCH`, `DELETE` on portfolio data | Read-only end to end (BRD NFR-11, HLD §9.3) |
| An admin endpoint to trigger the batch | HLD §9.3 explicitly rejects it. Batch is invoked by the host scheduler, so operational control creates no write path |
| A security master maintenance endpoint | Same reason. The master arrives as a file (§10.5) |
| `GET /freshness` | Would create a race: the client could read `CURRENT`, then fetch holdings after the batch flipped to `STALE`, and label stale data current. Freshness rides in `meta` instead |
| Sorting, filtering, saved-view endpoints | BRD FR-21, OOS-12 |

---

## 15. Request and Response Structure Specifications

Full schemas are in `openapi.yaml`. This section shows the concrete shapes an engineer needs at
the desk.

### 15.1 `POST /api/v1/auth/login`

Request:

```json
{ "username": "rohan.mehta", "password": "••••••••" }
```

Response `200`, plus `Set-Cookie: portgate.sid=...; HttpOnly; Secure; SameSite=Strict`:

```json
{
  "meta": { "asOfDate": "2026-08-13", "freshness": "CURRENT", "generatedAt": "2026-08-13T09:14:22+05:30" },
  "data": {
    "customerName": "Rohan Mehta",
    "dematAccountNumber": "1208160012345678",
    "idleTimeoutSeconds": 300
  }
}
```

`idleTimeoutSeconds` is supplied so the SPA can position its warning modal without hardcoding
the value. If NFR-08's five minutes is ever changed, the client follows automatically.

### 15.2 `GET /api/v1/portfolio/summary`

```json
{
  "meta": { "asOfDate": "2026-08-13", "freshness": "CURRENT", "generatedAt": "2026-08-13T09:14:22+05:30" },
  "data": {
    "totalCurrentValue": "2024518.75",
    "totalInvestedCost": "1811240.00",
    "totalUnrealisedPnlAmount": "213278.75",
    "holdingCount": 27,
    "excludedHoldingCount": 1
  }
}
```

`excludedHoldingCount` drives the note beneath the summary band. All three totals exclude the
same set of holdings — see §6.10 and §24.4.

### 15.3 `GET /api/v1/holdings`

```json
{
  "meta": { "asOfDate": "2026-08-13", "freshness": "CURRENT", "generatedAt": "2026-08-13T09:14:22+05:30" },
  "data": {
    "groups": [
      {
        "assetClass": "EQUITY",
        "holdingCount": 22,
        "groupCurrentValue": "1689430.25",
        "holdings": [
          {
            "isin": "INE002A01018",
            "securityName": "Reliance Industries Ltd",
            "tradingSymbol": "RELIANCE",
            "quantity": "150.0000",
            "currentValue": "434362.50",
            "unrealisedPnlAmount": "72787.50",
            "priceAvailable": true
          },
          {
            "isin": "INE123X01019",
            "securityName": "Example Suspended Ltd",
            "tradingSymbol": "EXSUSP",
            "quantity": "80.0000",
            "currentValue": null,
            "unrealisedPnlAmount": null,
            "priceAvailable": false
          }
        ]
      },
      { "assetClass": "ETF", "holdingCount": 5, "groupCurrentValue": "335088.50", "holdings": [] }
    ]
  }
}
```

`tradingSymbol` is present in the grid row purely so client-side search (FR-19) can match on
symbol without a second call. It is not rendered as a column (FR-10).

### 15.4 `GET /api/v1/holdings/{isin}`

```json
{
  "meta": { "asOfDate": "2026-08-13", "freshness": "CURRENT", "generatedAt": "2026-08-13T09:14:22+05:30" },
  "data": {
    "isin": "INE002A01018",
    "securityName": "Reliance Industries Ltd",
    "tradingSymbol": "RELIANCE",
    "assetClass": "EQUITY",
    "sector": "Energy",
    "quantity": "150.0000",
    "averageCost": "2410.50",
    "investedCost": "361575.00",
    "currentPrice": "2895.75",
    "currentValue": "434362.50",
    "unrealisedPnlAmount": "72787.50",
    "unrealisedPnlPercent": "20.13",
    "portfolioWeightPercent": "21.46",
    "priceAvailable": true,
    "lots": [
      { "lotSequence": 1, "buyDate": "2024-11-19", "quantity": "100.0000", "buyPrice": "2380.00", "investedCost": "238000.00" },
      { "lotSequence": 2, "buyDate": "2025-03-04", "quantity": "50.0000",  "buyPrice": "2471.50", "investedCost": "123575.00" }
    ]
  }
}
```

Price-unavailable variant: `priceAvailable` is `false` and `currentPrice`, `currentValue`,
`unrealisedPnlAmount`, `unrealisedPnlPercent` and `portfolioWeightPercent` are all `null`.
`quantity`, `averageCost`, `investedCost` and `lots` remain fully populated — BR-12 requires the
holding be displayed, not hidden.

### 15.5 `GET /api/v1/movers`

```json
{
  "meta": { "asOfDate": "2026-08-13", "freshness": "CURRENT", "generatedAt": "2026-08-13T09:14:22+05:30" },
  "data": {
    "topGainers": [
      { "isin": "INE002A01018", "securityName": "Reliance Industries Ltd", "tradingSymbol": "RELIANCE", "unrealisedPnlPercent": "20.13", "unrealisedPnlAmount": "72787.50" }
    ],
    "topLosers": [
      { "isin": "INE467B01029", "securityName": "Tata Consultancy Services Ltd", "tradingSymbol": "TCS", "unrealisedPnlPercent": "-4.31", "unrealisedPnlAmount": "-9888.00" }
    ],
    "excludedFromRankingCount": 1
  }
}
```

`excludedFromRankingCount` lets the panel explain a shortfall rather than appear arbitrarily
truncated.

### 15.6 `GET /api/v1/snapshots`

Query parameters `from` and `to`, both optional, both `YYYY-MM-DD`. Default window: the 90 days
ending at the current As-Of date.

```json
{
  "meta": { "asOfDate": "2026-08-13", "freshness": "CURRENT", "generatedAt": "2026-08-13T09:14:22+05:30" },
  "data": {
    "points": [
      { "asOfDate": "2026-08-12", "totalCurrentValue": "2018440.10" },
      { "asOfDate": "2026-08-13", "totalCurrentValue": "2024518.75" }
    ],
    "sufficientForTrend": false,
    "windowFrom": "2026-05-15",
    "windowTo": "2026-08-13"
  }
}
```

`sufficientForTrend` is `false` until at least 30 points fall inside the window. The server makes
this determination rather than the client, so the FR-26 insufficient-data state cannot be
implemented inconsistently across future clients.

### 15.7 `GET /api/v1/exports/holdings.csv`

Response `text/csv` with:

```
Content-Disposition: attachment; filename="portgate-holdings-2026-08-13.csv"
X-PortGate-As-Of: 2026-08-13
```

Body carries three comment lines and then the full detail set:

```
# PortGate Holdings Export
# As Of,2026-08-13
# Freshness,CURRENT
securityName,tradingSymbol,isin,assetClass,sector,quantity,averageCost,currentPrice,currentValue,investedCost,unrealisedPnlAmount,unrealisedPnlPercent,portfolioWeightPercent,priceAvailable
Reliance Industries Ltd,RELIANCE,INE002A01018,EQUITY,Energy,150.0000,2410.50,2895.75,434362.50,361575.00,72787.50,20.13,21.46,true
Example Suspended Ltd,EXSUSP,INE123X01019,EQUITY,Unclassified,80.0000,1120.00,,,89600.00,,,,false
```

Three requirements are satisfied literally:

- **FR-29** — every field available in the security detail modal, not merely the visible grid
  columns.
- **FR-30** — the As-Of date appears in both the file content and the filename.
- **§12.4** — values are the same pre-rounded strings served by the JSON endpoints, so the
  export and the screen cannot disagree.

Empty cells rather than `null` for a price-unavailable holding, so the file opens cleanly in
Excel.

---

## 16. Error Structure, Error Code Catalogue and HTTP Status Mapping

### 16.1 Structure

**RFC 9457 Problem Details**, served as `application/problem+json`, with two extension members.

```json
{
  "type": "https://portgate.internal/problems/session-expired",
  "title": "Session expired",
  "status": 401,
  "detail": "The session ended after 5 minutes of inactivity.",
  "instance": "/api/v1/dashboard",
  "errorCode": "PG-AUTH-401-03",
  "traceId": "e2b41c95-08fa-4d63-b7a2-11c9f4e60d38"
}
```

| Member | Purpose |
|---|---|
| `type`, `title`, `status`, `detail`, `instance` | RFC 9457 standard members |
| `errorCode` | **The stable identifier clients branch on.** `type` and `title` are for humans and may be reworded |
| `traceId` | Correlates to the structured log entry |

**Why `traceId` is not optional.** HLD §12 records that R1 has no metrics and no dashboards.
Structured logs are the only diagnostic surface, and without a correlation identifier there is
no way to find the log line for a specific customer complaint.

**Why RFC 9457 rather than a custom envelope.** It is an IETF standard with first-class OpenAPI
3.1 support, and `express-openapi-validator` emits it by default — a custom shape would mean
overriding the library's own error output and maintaining two error paths.

### 16.2 Error Code Format

`PG-<DOMAIN>-<HTTP STATUS>-<SEQUENCE>`

| Domain | Meaning |
|---|---|
| `AUTH` | Authentication and session |
| `VAL` | Request validation |
| `RES` | Resource resolution |
| `SRV` | Server and platform |

### 16.3 Catalogue

| Code | HTTP | Title | Raised when | Client action |
|---|---|---|---|---|
| `PG-AUTH-401-01` | 401 | Invalid credentials | Username or password wrong at login | Show inline error, retain username, clear password |
| `PG-AUTH-401-02` | 401 | No active session | Request carries no valid session cookie | Redirect to login |
| `PG-AUTH-401-03` | 401 | Session expired | Session ended through the 5-minute idle timeout | Redirect to login with the session-expired message |
| `PG-VAL-400-01` | 400 | Request validation failed | A path, query or body parameter failed schema validation | Developer error; show generic failure |
| `PG-VAL-400-02` | 400 | Invalid date range | `from` is later than `to` on `/snapshots` | Developer error; show generic failure |
| `PG-RES-404-01` | 404 | Holding not found | ISIN not held in the authenticated customer's portfolio | Close the modal, refresh the grid |
| `PG-RES-404-02` | 404 | Resource not found | Unknown route | Show generic not-found |
| `PG-SRV-500-01` | 500 | Internal server error | Unhandled exception | Show generic failure with the `traceId` |
| `PG-SRV-503-01` | 503 | No data loaded | No successful batch load has ever completed | Show the cold-start message; direct to Operations |

### 16.4 Status Mapping Decisions

**Stale data is `200`, never an error.** BRD FR-36 forbids blocking dashboard access due to
stale data, and FR-32 requires the last successful load to keep serving. Staleness is expressed
as `meta.freshness: "STALE"` on a successful response. Returning `503` for staleness would fail
two Must-priority requirements.

**`503` is reserved for genuine cold start** — no successful load has *ever* completed, so there
is no book of record to serve. This is distinct from stale data and is expected only before the
first daily run in a new environment.

**Distinguishing `PG-AUTH-401-02` from `PG-AUTH-401-03`** matters to the customer: "you were
never signed in" and "you were signed out after five minutes" call for different messages, and
NFR-08 is one of the eight named edge-case scenarios in HLD §14.5.

**Customer isolation failures do not have an error code.** A request for an ISIN held by a
different customer returns `PG-RES-404-01`, identical to an ISIN that does not exist. Returning
`403` would confirm the holding exists in someone else's portfolio. Isolation is enforced in the
application layer (HLD §6.4, GATE-07) and §28.4 specifies how.

---

## 17. Search, Filtering and CSV Export Contract

### 17.1 Search — Client-Side

BRD FR-19 requires free-text search on security name, trading symbol and ISIN. FR-20 requires
it to filter without a full page reload.

**No search endpoint exists.** `GET /holdings` returns the complete bounded set (§14.2), and the
SPA filters it in memory (§30.5).

Consequences, stated so they are chosen rather than discovered:

- Search is instant, with no debounce, no loading state and no network dependency.
- Every field searched is already present in the grid-row payload — `securityName`,
  `tradingSymbol` and `isin` are all returned by `/holdings` for exactly this reason.
- A Phase 2 mobile client that chooses not to hold the full set in memory would need a
  server-side search endpoint. That is an additive `/holdings?q=` parameter, not a breaking
  change. Recorded in §39.

Matching rule: case-insensitive substring match on any of the three fields. Not fuzzy, not
prefix-only, not tokenised — FR-19 asks for free-text search, and anything cleverer would need
agreeing with the business owner.

### 17.2 Filtering and Sorting

**Not implemented.** BRD FR-21 places column sorting, gain/loss filters, sector filters and saved
views out of scope, and OOS-12 excludes per-user preferences. No query parameter for any of them
appears in the contract.

Grouping is fixed to asset class (FR-07, FR-08) and is applied server-side in the
`/holdings` response structure, not client-side, so every client groups identically.

### 17.3 CSV Export

| Aspect | Decision |
|---|---|
| Generated | **Server-side**, in the BFF module, using `csv-stringify` |
| Trigger | `GET /api/v1/exports/holdings.csv` |
| Content | Full detail set — every field in the security detail modal (FR-29) |
| Scope | **The entire portfolio**, not the current search filter — see below |
| Filename | `portgate-holdings-<as-of-date>.csv` (FR-30) |
| In-file As-Of | Comment lines before the header row (FR-30) |
| Performance | Must complete within 5 seconds for a 200-holding portfolio (NFR-04) |
| Audit | **None in R1** (NFR-14). GATE-03 and TODO-01 before real data |

**Why the export ignores the search filter.** BRD FR-28 says "export of holdings", FR-29 says
"the full detail set". Neither mentions the visible or filtered set. Exporting only the filtered
rows would produce a file whose contents depend on transient UI state, with nothing in the file
recording what the filter was. If the business owner later wants a filtered export, that is an
explicit requirement with an explicit filter record in the file header.

**Why server-side and not client-side.** The client holds only the minimal grid columns; FR-29
requires the full detail set including average cost, portfolio weight and P&L percent. A
client-side export would need to fetch all 200 detail records first. Server-side generation also
guarantees the export uses the same pre-rounded values as the API (§12.4).

---

## 18. OpenAPI 3.1 Specification

The complete specification is **`openapi.yaml`, in this folder**. It is authored before
implementation and is the authoritative definition of the contract (HLD ADR-03, §7.2).

### 18.1 Validation

```
npx @redocly/cli lint specifications/LLD/openapi.yaml
```

Must pass with zero errors and zero warnings. This is a review gate for any change to the
contract.

### 18.2 Runtime Enforcement

`express-openapi-validator` is mounted with **both** request and response validation:

```
validateRequests: true
validateResponses: true
```

Request validation replaces hand-written parameter checks for anything the schema can express —
ISIN format, date format, enum membership, required fields — and emits RFC 9457 automatically
with `PG-VAL-400-01`.

**Response validation is the more valuable half.** HLD ADR-03 accepted that contract conformance
would be verified at design review only, and RSK-11 records that a mismatched SPA and back-end
pair could reach UAT undetected. With response validation on, a handler that returns an
undeclared field or omits a required one fails in Dev, not in front of the business owner.

This is a **partial mitigation of RSK-11**, recorded in §38. It does not close it: the SPA is
still versioned independently (HLD §13.7) and its generated client is not verified at runtime.

### 18.3 Client Generation

The Angular API client is generated from `openapi.yaml`, not hand-written. Regenerating it is a
required step whenever the contract changes, and the generated client is committed so a diff is
visible in review.

### 18.4 Contract Change Procedure

1. Amend `openapi.yaml` first.
2. Lint clean.
3. Regenerate the Angular client; review the diff.
4. Implement the handler change.
5. Response validation in Dev confirms the implementation matches.

Amending the implementation before the contract inverts ADR-03 and is a review rejection.

---

## 19. API to BRD Functional Requirement Traceability

| BRD Ref | Requirement | Served by |
|---|---|---|
| FR-01 | Total portfolio current value | `/portfolio/summary`, `/dashboard` → `summary.totalCurrentValue` |
| FR-02 | Total invested cost | `summary.totalInvestedCost` |
| FR-03 | Total absolute unrealised gain/loss | `summary.totalUnrealisedPnlAmount` |
| FR-04 | "As Of" date in the summary band | `meta.asOfDate` |
| FR-05 | Gain and loss visually distinguished | Sign carried in the value string; presentation in §32 |
| FR-06 | Percentage, day's change, XIRR, benchmark out of scope | **No field exists.** Absence is the design |
| FR-07 | Grouped by asset class, expandable | `/holdings` → `data.groups[]` |
| FR-08 | Grouping fixed | No grouping parameter exists |
| FR-09, FR-10 | Minimal default columns | `HoldingRow` carries exactly the required fields plus `tradingSymbol` for search |
| FR-11 | Row clickable to open the modal | `/holdings/{isin}` |
| FR-12 | 200 holdings without degradation | Full set returned unpaginated (§14.2) |
| FR-13, FR-14 | Modal with full security detail | `/holdings/{isin}` → name, ISIN, symbol, asset class, sector |
| FR-15 | Modal valuation figures | `averageCost`, `currentPrice`, `currentValue`, `investedCost`, `unrealisedPnlAmount`, `unrealisedPnlPercent`, `portfolioWeightPercent` |
| FR-16 | Lot-wise FIFO breakdown | `data.lots[]` |
| FR-17 | Dismissible without losing scroll or search | Client behaviour, §32.3 |
| FR-18 | Transaction history, price charts out of scope | **No field exists** |
| FR-19, FR-20 | Free-text search without reload | Client-side over the full set (§17.1) |
| FR-21 | Sorting and filters out of scope | No parameter exists |
| FR-22 | Asset allocation donut | `/allocations/asset-class` |
| FR-23 | Sector allocation | `/allocations/sector` |
| FR-24 | Portfolio value trend | `/snapshots` |
| FR-25 | Top gainers / losers | `/movers` |
| FR-26 | Trend empty / insufficient-data state | `data.sufficientForTrend` |
| FR-27 | Unclassified sector bucket | `label: "Unclassified"` in sector allocation |
| FR-28, FR-29, FR-30 | CSV export, full detail set, As-Of in content and filename | `/exports/holdings.csv` |
| FR-31 | PDF and scheduled email out of scope | No endpoint exists |
| FR-32 | Last successful data continues to serve | `200` with `meta.freshness: "STALE"` (§16.4) |
| FR-33 | Visible banner with effective As-Of date | `meta.freshness` + `meta.asOfDate` |
| FR-34 | Automated Operations alert | Batch concern, §26.5 |
| FR-35 | Stale data never displayed silently | Freshness in the envelope on every endpoint (§12.3) |
| FR-36 | Access not blocked by stale data | Staleness is `200`, never an error status (§16.4) |
| NFR-07 | Password-only authentication | `/auth/login` |
| NFR-08 | 5-minute idle timeout | Sliding session; `idleTimeoutSeconds` in the payload (§13.2) |
| NFR-11 | Read-only | No mutating endpoint on portfolio data (§14.3) |
| NFR-13 | Login/logout audit | `auth_audit` writes on both (§13.4) |

---

# Part E — Back-End Design

## 20. Module Decomposition and Internal Interface Contracts

### 20.1 Directory Structure

One codebase, two entrypoints. HLD ADR-01 requires module boundaries enforced by interface
rather than by network, and warns that the R2 decomposition path degrades if that discipline
lapses.

```
src/
  entrypoints/
    serve.js                  serving-mode entrypoint  → Express app
    batch.js                  batch-mode entrypoint    → daily run
    migrate.js                migration invocation (OI-01, §9.3)
  modules/
    ingestion/                file reading, parsing, validation, archive
    securitymaster/           ISIN-keyed reference set
    lots/                     FIFO lot engine
    valuation/                pricing, P&L, weight
    aggregation/              allocations, movers, summary
    snapshot/                 daily valuation snapshot
    freshness/                As-Of and CURRENT/STALE state
    bor/                      Book-of-Record read API handlers
    bff/                      session, auth, CSV assembly, response shaping
    alerting/                 SMTP alerts
  shared/
    money/                    Decimal wrapper, rounding, formatting (§25)
    db/                       pool, transaction helper, NUMERIC type guards
    errors/                   exception taxonomy, RFC 9457 mapping (§27)
    logging/                  pino configuration, correlation IDs (§29)
    config/                   environment loading and validation
```

### 20.2 Module Responsibilities and Runtime Mode

Mirrors HLD §5.1. The runtime column is binding: a module marked `Batch` must not be reachable
from an HTTP handler.

| Module | Responsibility | Runs in |
|---|---|---|
| `ingestion` | Read, parse, validate, archive inbound files; write reject entries | Batch |
| `securitymaster` | Serve and upsert ISIN-keyed reference attributes | Both |
| `lots` | Rebuild the full FIFO lot set; apply corporate-action exclusions; derive average cost | Batch |
| `valuation` | Apply previous-close prices; compute current value, P&L, weight; handle missing prices | Batch |
| `aggregation` | Pre-compute asset and sector allocation, movers, portfolio summary | Batch |
| `snapshot` | Persist one valuation record per As-Of date; replace, never append | Batch |
| `freshness` | Own the As-Of date and CURRENT/STALE determination | Both |
| `bor` | Serve persisted holdings, lots, valuations, aggregates, snapshots. **No calculation** | Serving |
| `bff` | Session and idle timeout, authentication, CSV assembly, response shaping | Serving |
| `alerting` | SMTP alerts on ingestion failure; support the external watchdog | Batch |

### 20.3 The Batch / Serving Contract — Binding

HLD §5.2 calls this the single most consequential rule in the design:

> **The batch writes derived state. The serving process only reads it. No calculation of a
> displayed figure happens on the request path.**

Enforcement in this codebase:

| Rule | Mechanism |
|---|---|
| `bor` and `bff` may not import `lots`, `valuation`, `aggregation` or `ingestion` | ESLint `no-restricted-imports`, failing the build |
| `bor` handlers issue no `SUM`, `AVG`, `COUNT` or arithmetic in SQL | Code review; every figure is a stored column (§6) |
| A new derived figure is added to the batch, never to a handler | ADR-04 consequence, restated here |

The last rule is the one most likely to be violated under delivery pressure — "it's just one
`SUM`" — and the cost is that NFR-01 stops being a retrieval problem.

### 20.4 Internal Interfaces

Modules expose named functions from an `index.js` barrel. Nothing reaches into another module's
internals.

```
lots.rebuildForAccount({ dematAccountId, asOfDate, tx })      → { lotsBuilt, excludedIsins }
valuation.valueHoldings({ dematAccountId, asOfDate, tx })     → { valued, excluded }
aggregation.computeAll({ dematAccountId, asOfDate, tx })      → { summary, allocations, movers }
snapshot.persist({ dematAccountId, asOfDate, totalValue, tx })→ void
freshness.publish({ asOfDate, batchRunId, tx })               → void
freshness.current({ db })                                     → { asOfDate, freshness }
```

Every batch-side function takes an explicit `tx` (transaction client) rather than acquiring its
own connection. This is what makes the single-transaction guarantee in §23.3 possible — a module
that grabbed its own pool connection would commit independently and silently break
all-or-nothing.

---

## 21. Domain Model and Key Class Design

Plain JavaScript with JSDoc annotations under `// @ts-check`. No class framework, no ORM. Queries
are hand-written SQL through `pg`.

### 21.1 `Money` — the central abstraction

Every monetary, price and percentage value passes through this type. It exists so that control
MC-01 (§4.4) is achievable rather than aspirational.

```
shared/money/Money.js

  Money.of(value)              from string | Decimal. Throws on a JS number  ← deliberate
  Money.fromNumeric(pgValue)   from a pg NUMERIC string; throws on non-string ← catches MC-02 breaches
  Money.zero()

  .plus(other)  .minus(other)  .times(other)  .dividedBy(other)
  .isZero()  .isNegative()  .comparedTo(other)

  .toStorage()                 4dp string, for writing to NUMERIC(19,4)
  .toApi()                     2dp string, ROUND_HALF_UP, for JSON and CSV  ← single rounding authority
  .toDecimal()                 escape hatch, used only inside shared/money
```

Three design points worth stating:

- **`Money.of` throws when handed a JavaScript `number`.** This is the enforcement point for
  MC-01. A developer who writes `Money.of(currentValue * quantity)` gets an immediate,
  unambiguous failure rather than a silently imprecise result.
- **`Money.fromNumeric` throws when handed a non-string.** If `pg-types` is ever
  misconfigured and starts returning floats (MC-02), every read fails loudly on the first row
  instead of quietly losing precision across the whole portfolio.
- **`.toApi()` is the only place rounding happens.** §25 depends on this being true.

### 21.2 Domain Records

Plain objects, JSDoc-typed. No behaviour beyond construction and validation.

| Type | Fields |
|---|---|
| `SecurityRef` | `isin`, `securityName`, `tradingSymbol`, `assetClass`, `sector` |
| `Lot` | `lotSequence`, `buyDate`, `quantity: Money`, `buyPrice: Money`, `investedCost: Money` |
| `HoldingValuation` | `isin`, `quantity`, `investedCost`, `averageCost`, `priceAvailable`, `currentPrice?`, `currentValue?`, `unrealisedPnlAmount?`, `unrealisedPnlPercent?`, `portfolioWeightPercent?`, `excludedFromRanking` |
| `PortfolioTotals` | `totalCurrentValue`, `totalInvestedCost`, `totalUnrealisedPnlAmount`, `holdingCount`, `excludedHoldingCount` |
| `AllocationSlice` | `label`, `currentValue`, `percent`, `holdingCount` |
| `Mover` | `isin`, `securityName`, `tradingSymbol`, `unrealisedPnlPercent`, `unrealisedPnlAmount` |
| `FreshnessState` | `asOfDate`, `freshness`, `lastSuccessfulRunId` |

### 21.3 Engines

| Class / module | Key functions |
|---|---|
| `lots/FifoEngine` | `buildLots(transactions, heldQuantity)`, `deriveAverageCost(lots)` |
| `valuation/ValuationEngine` | `valueHolding(lots, quantity, price)`, `computeWeights(holdings, totalValued)` |
| `aggregation/AllocationBuilder` | `byAssetClass(holdings)`, `bySector(holdings, securityRefs)` |
| `aggregation/MoverSelector` | `select(holdings)` → `{ gainers, losers, excludedCount }` |
| `ingestion/FileValidator` | `validate(parsedFile, fileType, context)` → `ValidationResult` |
| `ingestion/PipeFileParser` | `parse(stream)` → `{ header, details[], trailer }` |
| `freshness/FreshnessService` | `current()`, `publish()`, `markStale()` |

`FifoEngine`, `ValuationEngine`, `AllocationBuilder` and `MoverSelector` are **pure** — they take
data and return data, touching neither the database nor the clock. This is what makes the golden
data set in §35 able to test them directly, which is what closes RSK-12.

---

## 22. Sequence Diagrams

### 22.1 Login

```mermaid
sequenceDiagram
    participant B as Browser (SPA)
    participant P as Reverse proxy
    participant A as Express app (BFF)
    participant D as PostgreSQL

    B->>P: POST /api/v1/auth/login
    P->>A: proxied
    A->>A: express-openapi-validator validates request
    A->>D: SELECT app_user WHERE lower(username)=$1
    D-->>A: user row (or none)
    A->>A: argon2.verify(hash, password)
    alt credentials valid
        A->>D: INSERT session
        A->>D: INSERT auth_audit (LOGIN_SUCCESS)
        A->>D: SELECT system_state (freshness)
        A-->>B: 200 + Set-Cookie + {meta, data}
    else invalid
        A->>D: INSERT auth_audit (LOGIN_FAILURE, username_attempted)
        A-->>B: 401 problem+json PG-AUTH-401-01
    end
```

Note the audit write on the failure branch. Without it, a login attempt against an unknown
username leaves no trace at all.

### 22.2 Dashboard Load

```mermaid
sequenceDiagram
    participant B as Browser (SPA)
    participant A as Express app (BFF)
    participant R as bor module
    participant D as PostgreSQL

    B->>A: GET /api/v1/dashboard
    A->>A: session valid? slide idle window
    A->>R: assembleDashboard(dematAccountId)
    R->>D: SELECT system_state
    alt published_as_of_date IS NULL
        R-->>A: cold start
        A-->>B: 503 problem+json PG-SRV-503-01
    else
        par single round trip, parallel reads
            R->>D: SELECT portfolio_summary
            R->>D: SELECT holding_valuation JOIN security_master
            R->>D: SELECT allocation_aggregate
            R->>D: SELECT mover_ranking JOIN security_master
            R->>D: SELECT portfolio_valuation_snapshot (90d window)
        end
        R->>R: group by asset class, then Money.toApi() on every value
        R-->>A: DashboardData
        A->>A: express-openapi-validator validates response
        A-->>B: 200 {meta:{asOfDate,freshness}, data:{...}}
    end
```

**Every query is a plain `SELECT` with no aggregation.** That is ADR-04 working: the 2-second
P95 target (NFR-01) is a retrieval problem, not a computation problem.

### 22.3 Security Detail Modal

```mermaid
sequenceDiagram
    participant B as Browser (SPA)
    participant A as Express app
    participant D as PostgreSQL

    B->>A: GET /api/v1/holdings/INE002A01018
    A->>A: validate ISIN format (openapi schema)
    A->>D: SELECT holding_valuation JOIN security_master<br/>WHERE demat_account_id=$1 AND isin=$2 AND as_of_date=$3
    alt not held by this customer
        A-->>B: 404 PG-RES-404-01
    else
        A->>D: SELECT fifo_lot ORDER BY lot_sequence
        A->>A: Money.toApi() on every value
        A-->>B: 200 {meta, data:{...,lots:[...]}}
    end
```

The `demat_account_id` predicate comes from the **session**, never from the request. §28.4
explains why that distinction is the whole of GATE-07.

### 22.4 CSV Export

```mermaid
sequenceDiagram
    participant B as Browser (SPA)
    participant A as Express app (BFF)
    participant D as PostgreSQL

    B->>A: GET /api/v1/exports/holdings.csv
    A->>D: SELECT system_state
    A->>D: SELECT holding_valuation JOIN security_master (full set)
    A->>A: csv-stringify using the same Money.toApi() values as JSON
    A-->>B: 200 text/csv<br/>Content-Disposition: filename="portgate-holdings-2026-08-13.csv"<br/>X-PortGate-As-Of: 2026-08-13
```

No audit write. That is deliberate and gated (BRD NFR-14, TODO-01, GATE-03).

### 22.5 Daily Batch Run

```mermaid
sequenceDiagram
    participant C as OS cron (06:00 IST)
    participant X as batch.js
    participant F as Filesystem
    participant D as PostgreSQL
    participant M as SMTP

    C->>X: docker compose run batch
    X->>D: INSERT batch_run (RUNNING, trace_id)
    X->>D: BEGIN
    X->>F: read HOLDINGS, PRICES, SECMASTER, CAEXCL
    X->>X: validate VR-01..VR-22
    alt any FATAL failure
        X->>D: ROLLBACK
        X->>D: UPDATE batch_run (FAILED, stage, reason)
        X->>D: UPDATE system_state SET freshness='STALE'
        Note over D: published_as_of_date unchanged<br/>previous load keeps serving (FR-32)
        X->>F: move file to REJECT_DIR
        X->>M: SMTP alert to Operations (FR-34)
    else all valid
        X->>D: upsert security_master
        X->>D: insert security_price
        X->>D: DELETE + INSERT daily_position
        X->>D: DELETE + rebuild fifo_lot from historical_transaction
        X->>D: DELETE + INSERT holding_valuation
        X->>D: DELETE + INSERT portfolio_summary, allocation_aggregate, mover_ranking
        X->>D: DELETE snapshot for as_of_date, then INSERT
        X->>D: UPDATE system_state (published_as_of_date, freshness='CURRENT')
        X->>D: DELETE + INSERT data_quality_log
        X->>D: COMMIT
        X->>D: UPDATE batch_run (SUCCESS)
        X->>F: move files to ARCHIVE_DIR
    end
```

---

## 23. Batch Job Design

### 23.1 Stages

| # | Stage | Module | Reads | Writes |
|---|---|---|---|---|
| 1 | `ACQUIRE` | ingestion | Inbound directory | — |
| 2 | `PARSE` | ingestion | Files | — |
| 3 | `VALIDATE` | ingestion | Parsed records | `data_quality_log` (buffered) |
| 4 | `LOAD_REFERENCE` | securitymaster | Security master file | `security_master`, `security_price` |
| 5 | `LOAD_POSITIONS` | ingestion | Holdings file | `daily_position` |
| 6 | `REBUILD_LOTS` | lots | `historical_transaction`, exclusions | `fifo_lot` |
| 7 | `VALUE` | valuation | `fifo_lot`, `daily_position`, `security_price` | `holding_valuation` |
| 8 | `AGGREGATE` | aggregation | `holding_valuation` | `portfolio_summary`, `allocation_aggregate`, `mover_ranking` |
| 9 | `SNAPSHOT` | snapshot | `portfolio_summary` | `portfolio_valuation_snapshot` |
| 10 | `PUBLISH` | freshness | — | `system_state` |
| 11 | `LOG` | ingestion | Buffered entries | `data_quality_log` |
| 12 | `ARCHIVE` | ingestion | — | Filesystem |

### 23.2 Ordering Constraints

- Stage 4 precedes 5, 6 and 7 — the security master must exist before any ISIN is referenced.
- Stage 6 precedes 7 — valuation needs invested cost from the lots.
- Stage 7 precedes 8 — aggregation needs valued holdings.
- Stage 8 precedes 9 — the snapshot records the summary total.
- **Stage 10 is last among database writes.** Publishing the As-Of date before the derived data
  is complete would expose a half-built portfolio as current.
- Stage 12 is outside the transaction — filesystem moves are not transactional. An archive
  failure after a successful commit is logged as a WARN and does not fail the run; the data is
  correct and re-archiving is an Operations action.

### 23.3 Transaction Boundary — Single Transaction

**Stages 4 to 11 execute inside one transaction, committed once.**

This implements BRD DR-04 literally: a file that fails validation is not loaded, and the previous
successful load is retained. A failure at any stage rolls back everything, and readers never
observe a partial state — PostgreSQL MVCC serves them the previous committed snapshot
throughout.

Alternatives and why they were rejected:

| Rejected | Why |
|---|---|
| Per-stage transactions with a progress table | A mid-run failure leaves new lots against yesterday's positions — a mixed state DR-04 forbids |
| Per-customer transactions | A partially loaded business day where some customers see today and others yesterday, under a single As-Of date claiming otherwise. Violates DR-16 |
| Autocommit | No rollback at all. Contradicts DR-04 and HLD §6.1 |

Volume makes this safe: 50 accounts × 200 holdings is ~10,000 valuation rows and ~50,000 lots.
Isolation level is PostgreSQL default `READ COMMITTED`; nothing in the batch reads its own
uncommitted writes across a boundary that would need `REPEATABLE READ`.

### 23.4 Idempotency

HLD §8.3 and §14.5 both single this out as the highest-probability correctness defect in the
design, and one invisible to inspection.

**Rule: a re-run for a given As-Of date replaces that date's derived state. It never appends.**

| Table | Mechanism |
|---|---|
| `daily_position`, `fifo_lot`, `holding_valuation`, `portfolio_summary`, `allocation_aggregate`, `mover_ranking` | `DELETE` all rows for the account, then `INSERT` |
| `portfolio_valuation_snapshot` | `DELETE WHERE demat_account_id = $1 AND as_of_date = $2`, then `INSERT` |
| `security_price` | `INSERT ... ON CONFLICT (isin, price_date) DO UPDATE` |
| `security_master` | `INSERT ... ON CONFLICT (isin) DO UPDATE` |
| `data_quality_log` | Deleted for the prior run, reinserted |

The `UNIQUE (demat_account_id, as_of_date)` constraint on `portfolio_valuation_snapshot` (§6.13)
is the backstop: if the delete is ever omitted, the run aborts on a constraint violation instead
of silently doubling the trend chart.

Test case TC-BATCH-01 (§36) runs the batch twice against identical inputs and asserts every table
is row-for-row identical, and that the snapshot count is unchanged.

### 23.5 Failure Handling

| Failure | Behaviour |
|---|---|
| File missing | Not an error condition per DR-04. `freshness = STALE`, previous load retained, SMTP alert |
| FATAL validation rule | Rollback, `batch_run = FAILED`, file to reject directory, `freshness = STALE`, SMTP alert |
| Database error mid-run | Rollback, `batch_run = FAILED` with `failure_stage`, `freshness = STALE`, SMTP alert |
| SMTP unreachable | Logged as ERROR; the batch outcome is unaffected. The watchdog (§26.4) is the independent backstop |

**In every case, `published_as_of_date` is left unchanged and the dashboard keeps serving**
(BRD FR-32, FR-36).

---

## 24. Calculation Algorithms

Every algorithm here operates on `Money`, never on JavaScript numbers (MC-01). All are pure
functions, testable without a database — which is what makes the golden data set in §35 able to
close RSK-12.

### 24.1 Inputs and the Corporate-Action Exclusion

Before any lot is built, ISINs listed in the corporate-action exclusion file (§10.3) are removed
from consideration and written to `data_quality_log` with category
`CORPORATE_ACTION_EXCLUSION` (BRD DR-11, DR-12).

An excluded ISIN that nonetheless appears in the SOD holdings file is loaded to
`daily_position` — the customer does hold it — but produces no lots, so `invested_cost` is zero,
`excluded_from_ranking` is true, and §24.7 governs its presentation.

### 24.2 FIFO Lot Construction (BR-01, BR-05)

```
buildLots(transactions, heldQuantity):
    buys ← transactions
             .filter(t => t.type = 'BUY')
             .sortBy(t => (t.transactionDate, t.sourceLineNumber))    ← total ordering

    remaining ← heldQuantity
    lots ← []
    seq ← 1

    for each buy in buys:                                  ← oldest first = FIFO
        if remaining.isZero(): break
        take ← min(buy.quantity, remaining)
        lots.push({
            lotSequence:  seq++,
            buyDate:      buy.transactionDate,
            quantity:     take,
            buyPrice:     buy.price,
            investedCost: take.times(buy.price)             ← BR-02
        })
        remaining ← remaining.minus(take)

    if remaining.isPositive():
        log WARN 'HOLDING_EXCEEDS_HISTORY' with the shortfall
        # lots cover only the documented portion; invested cost is understated

    return lots
```

Two points that matter:

- **Sorting includes `sourceLineNumber` as a tiebreak.** Two buys on the same date with no
  secondary key would order non-deterministically, producing different lot sequences on
  different runs of the same data — and lot order is displayed in the modal (FR-16).
- **The `remaining.isPositive()` branch is real.** The SOD file is authoritative for quantity
  (DR-14) while the historical file is a one-time load (DR-13), so a holding can legitimately
  exceed its documented history. It is logged rather than silently truncated, because it means
  invested cost is understated and the customer's P&L is overstated. This case is not named in
  the BRD; recorded in §38.

### 24.3 Cost Basis (BR-02, BR-03)

```
investedCost  = Σ lot.investedCost                      over open lots        (BR-02)
averageCost   = investedCost ÷ quantity                 quantity > 0          (BR-03)
```

`averageCost` is computed and stored at 4dp; rounded to 2dp only at `.toApi()` (§25).

### 24.4 Valuation and P&L (BR-04, BR-08 to BR-12)

```
for each holding:
    price ← security_price[isin, asOfDate]

    if price is absent:                                                    ← BR-12
        priceAvailable          ← false
        currentPrice            ← null
        currentValue            ← null
        unrealisedPnlAmount     ← null
        unrealisedPnlPercent    ← null
        portfolioWeightPercent  ← null
        excludedFromRanking     ← true
        log WARN 'PRICE_UNAVAILABLE'
        continue

    priceAvailable      ← true
    currentPrice        ← price
    currentValue        ← quantity.times(price)                            ← BR-09
    unrealisedPnlAmount ← currentValue.minus(investedCost)                 ← BR-04

    if investedCost.isZero():                                              ← §11.2 VR-23
        unrealisedPnlPercent ← null
        excludedFromRanking  ← true
        log WARN 'ZERO_INVESTED_COST'
    else:
        unrealisedPnlPercent ← unrealisedPnlAmount.dividedBy(investedCost).times(100)   ← BR-04

# totals — over VALUED holdings only
totalCurrentValue   = Σ currentValue        where priceAvailable          ← BR-10
totalInvestedCost   = Σ investedCost        where priceAvailable          ← see note
totalUnrealisedPnl  = totalCurrentValue − totalInvestedCost               ← BR-04
excludedHoldingCount = count where NOT priceAvailable

# weight
for each holding where priceAvailable:
    portfolioWeightPercent = currentValue ÷ totalCurrentValue × 100        ← BR-11
```

> **The `totalInvestedCost` line closes a gap in the BRD.** BR-12 excludes a price-unavailable
> holding from "valuation totals" but says nothing about its invested cost. Retaining the cost
> while removing the value understates total unrealised P&L by exactly that holding's invested
> cost — on a large holding, enough to show a loss on a portfolio that is actually gaining.
> All three totals therefore exclude the same set, the counts are surfaced as
> `excludedHoldingCount`, and the holding still appears in the grid with a price-unavailable
> indicator as BR-12 requires. Recorded in §38.

> **The `investedCost.isZero()` branch prevents a total daily outage.** PostgreSQL raises
> `division_by_zero` (SQLSTATE 22012) on `NUMERIC / 0`, and the batch is a single all-or-nothing
> transaction (§23.3) — one such holding would abort the entire load for every pilot user.
> `Decimal.div(0)` would instead yield `Infinity`, which would rank first in the top gainers
> panel. Neither is acceptable.

Because weights are computed over the same valued set, they sum to 100.00 (subject to the
rounding note in §25.4).

### 24.5 Allocations (FR-22, FR-23, FR-27)

```
byAssetClass:  group valued holdings by security_master.asset_class
bySector:      group valued holdings by COALESCE(security_master.sector, 'Unclassified')   ← FR-27

for each group:
    currentValue = Σ member.currentValue
    percent      = currentValue ÷ totalCurrentValue × 100
    holdingCount = count(members)
```

Price-unavailable holdings are excluded from both allocations, consistently with the summary
band. Including them would require a value they do not have.

### 24.6 Movers (BR-14 to BR-17)

```
candidates ← holdings where NOT excludedFromRanking          ← excludes zero-cost and no-price

sortDesc ← candidates.sortBy(
             -unrealisedPnlPercent,
             -unrealisedPnlAmount,                            ← tiebreak 1
             isin ASC                                         ← tiebreak 2, total ordering
           )

gainers ← sortDesc.take(5)                                    ← BR-14
losers  ← sortDesc.reverse().take(5)                          ← BR-15

# fewer than 5 candidates → all are returned                  ← BR-17
# fewer than 10 candidates → a holding may appear in both     ← BR-14/BR-15 literal reading

excludedFromRankingCount ← count where excludedFromRanking
```

Three rules here are **not in the BRD** and were added at design time. Each closes a real defect:

| Rule | Defect it prevents |
|---|---|
| Exclude zero invested cost | Division by zero aborting the whole batch, or `Infinity%` topping the gainers list |
| Exclude price-unavailable | A holding footnoted "excluded, price unavailable" in the summary band simultaneously headlining as the worst performer |
| Tie-break by amount then ISIN | PostgreSQL guarantees no ordering for equal sort keys, so the panel would reorder between page loads on identical data. Synthetic data makes ties **more** likely, not less — generated portfolios cluster on round numbers |

All three are recorded in §38.

### 24.7 Presentation of Corporate-Action-Excluded Holdings

A holding whose ISIN was excluded from the historical load has quantity but no lots, so invested
cost is zero. It therefore:

- appears in the holdings grid with quantity and current value (it can still be priced),
- shows `investedCost: "0.00"`, `averageCost: "0.00"` and `unrealisedPnlPercent: null` in the
  modal,
- is excluded from the movers panel by the zero-cost rule,
- is included in `totalCurrentValue` but contributes nothing to `totalInvestedCost`.

That last line makes total unrealised P&L overstated for that holding by its full current value.
This is a **known consequence of BRD DR-11 and RSK-02** — R1 has no corporate-action adjustment
logic — and it is why the exclusion is written to the data quality log and reported to
Operations. Recorded in §38 as LR-04.

---

## 25. Numeric Precision, Rounding and Calculation Edge Cases

### 25.1 Precision Chain

| Stage | Precision |
|---|---|
| Inbound file | As supplied, up to 4dp |
| Stored | `NUMERIC(19,4)` money and price; `NUMERIC(18,4)` quantity; `NUMERIC(9,4)` percent |
| In-memory | `decimal.js` at 28 significant digits (library default), no intermediate rounding |
| API and CSV | **2dp** money and percent, **4dp** quantity |

**Rounding happens exactly once**, in `Money.toApi()` (§21.1). No other code rounds.

### 25.2 Rounding Mode

`ROUND_HALF_UP` (`Decimal.ROUND_HALF_UP`), configured once at module load in
`shared/money/index.js`.

Chosen over banker's rounding (`ROUND_HALF_EVEN`) because it is what a retail investor expects
and what they will get if they check the arithmetic by hand. Banker's rounding is
statistically preferable across large sample sets, but this is a customer-facing display of a
single portfolio, not an accounting aggregation, and an unexplained ₹0.01 difference from the
customer's own calculation costs more trust than it saves in bias.

### 25.3 Why Store 4dp and Present 2dp

Rounding each lot to 2dp before summing introduces cumulative error. Across a 200-lot security
the drift is material and, worse, produces a total that does not equal the sum of the displayed
lot values.

Storing at 4dp and rounding once at the boundary means the displayed total is the correctly
rounded true total.

### 25.4 The Consequence to Accept, and Communicate

Because each lot's invested cost is rounded independently for display, **the sum of the displayed
lot values may differ from the displayed security invested cost by up to ₹0.01 per lot.**

This is inherent to displaying rounded components alongside a rounded total and cannot be
removed without either showing 4dp on screen or making the total wrong. The security detail
modal must not present the lot table as arithmetic that ties exactly to the total.

The same applies to portfolio weights, which may sum to 99.99 or 100.01.

Recorded in §38 as LR-05 and named as a UAT talking point so that it is explained rather than
raised as a defect.

### 25.5 Edge Case Register

| Case | Handling | Ref |
|---|---|---|
| Price unavailable for a held ISIN | Excluded from value, cost, weight, allocations and movers; row still displayed with an indicator | BR-12, §24.4 |
| Invested cost is zero | P&L percent `null`; excluded from movers; logged `ZERO_INVESTED_COST` | VR-23, §24.4 |
| Quantity is zero | Cannot occur — `CHECK (quantity > 0)` on `daily_position`, and a zero-quantity record fails VR-16 | §6.7 |
| Sector is null | Presented as `Unclassified`, never omitted | FR-27, §24.5 |
| Held quantity exceeds documented buy history | Lots cover the documented portion; WARN logged; invested cost understated | §24.2 |
| ISIN held but absent from the security master | Record skipped with WARN `ISIN_NOT_IN_MASTER`; the file still loads | VR-15 |
| Fewer than 5 movers | All qualifying returned | BR-17, §24.6 |
| Fewer than 10 holdings | A holding may appear in both movers lists | §24.6 |
| Tied P&L percent | Broken by amount then ISIN | §24.6 |
| Negative portfolio value | Impossible — prices and quantities are constrained positive |
| Single snapshot at go-live | `sufficientForTrend: false`; client renders the empty state | FR-26, §15.6 |

---

## 26. Freshness State Machine, Scheduling, Watchdog and Alerting

### 26.1 State Machine

```mermaid
stateDiagram-v2
    [*] --> COLD_START : environment provisioned
    COLD_START --> CURRENT : first batch run succeeds
    COLD_START --> COLD_START : batch fails, nothing ever published

    CURRENT --> CURRENT : batch succeeds for a new As-Of date
    CURRENT --> STALE   : file missing, validation fails, or batch errors
    STALE   --> CURRENT : a later run succeeds
    STALE   --> STALE   : subsequent runs also fail
```

| State | `published_as_of_date` | `freshness` | API behaviour |
|---|---|---|---|
| `COLD_START` | `NULL` | `STALE` | **503** `PG-SRV-503-01` — nothing to serve |
| `CURRENT` | Set | `CURRENT` | **200**, no banner |
| `STALE` | Set, unchanged from the last success | `STALE` | **200** with `meta.freshness: "STALE"` — banner rendered, access not blocked |

The distinction between `COLD_START` and `STALE` is what makes BRD FR-32 and FR-36 satisfiable.
Stale data must keep serving; a cold start has nothing to serve.

### 26.2 Freshness Is Server-Determined

`freshness` is read from `system_state`, written by the batch, and returned in `meta` on every
response. **The client never infers staleness** by comparing `asOfDate` to today's date.

Client-side inference would produce a false `STALE` banner on every weekend and public holiday,
when no file is expected and the data is correctly the previous business day's. It would also
make FR-35 depend on client logic, which HLD §8.4 explicitly moves into the contract.

### 26.3 Scheduling

| Aspect | Value |
|---|---|
| Scheduler | OS cron on the host (HLD §8.1) |
| Batch schedule | **06:00 IST daily** |
| Service window | 09:00–18:00 IST, weekdays |
| Invocation | `docker compose run --rm batch` |

The three-hour gap is a constraint on Operations, not an assumption (HLD §8.1, HA-04). Batch and
serving containers are co-located on one VM in R1 and share CPU, memory and disk; separating the
window is what keeps that co-location safe.

Cron provides no retry, no dependency chaining and no run history. Re-run is a documented shell
invocation in the Operations runbook (HLD §12).

### 26.4 Watchdog — closes OI-03

| Aspect | Value |
|---|---|
| Cut-off | **08:00 IST daily** |
| Check | Does a `batch_run` row exist for today with `status = 'SUCCESS'`? |
| On failure | SMTP alert to Operations |
| Implementation | Separate cron entry invoking the batch image with a `--watchdog` flag |

08:00 is one hour before the service window opens, so Operations has time to investigate and
re-run before any customer arrives.

**Why the watchdog is independent of the batch's own alerting.** The two mechanisms fail
differently (HLD §8.5). The application SMTP alert covers "the batch ran and found a problem".
The watchdog covers "the batch never ran at all" — cron did not fire, the container failed to
start, or the host was down. Mechanism one is silent in exactly the branch BRD flow 9.1
identifies as its primary failure case.

### 26.5 Alerting

| Trigger | Channel | Content |
|---|---|---|
| FATAL validation failure | SMTP | As-Of date, file, failed rule, `trace_id`, `batch_run.id` |
| File missing at run time | SMTP | Expected filename, As-Of date, previous successful As-Of date |
| Database error mid-run | SMTP | Failure stage, error message, `trace_id` |
| Watchdog: no success by 08:00 | SMTP | Last successful As-Of date, current freshness |
| Data quality WARN entries | SMTP, appended to the run summary | Count by category |

The data-quality summary rides on the existing alert rather than generating its own, so a
recurring WARN is visible without anyone querying the database — and without creating an alert
Operations learns to ignore.

SMTP failure is logged as ERROR but never fails the batch. A successful load with an
undeliverable email is still a successful load.

---

# Part F — Cross-Cutting Design

## 27. Exception Taxonomy, Validation Layers and Error Handling

### 27.1 Validation Layers

Four layers, each catching what the one below cannot express.

| Layer | Mechanism | Catches |
|---|---|---|
| 1. Contract | `express-openapi-validator` against `openapi.yaml` | Types, formats, enums, required fields, ISIN pattern, date format |
| 2. Domain | `joi` schemas plus hand-written guards | Cross-field rules — `from` ≤ `to`; business invariants |
| 3. Persistence | PostgreSQL `CHECK`, `UNIQUE`, `FOREIGN KEY` | Anything reaching the database that layers 1–2 missed |
| 4. File | `ingestion/FileValidator`, rules VR-01…VR-23 | Inbound file structure, control totals, referential integrity |

Layer 3 is not redundant. It is what makes the `price_available` / `current_price` invariant
(§6.9) and snapshot idempotency (§6.13) impossible to violate from application code, including
from a future R2 code path nobody has written yet.

### 27.2 Exception Taxonomy

```
AppError                     base; carries errorCode, httpStatus, isOperational
├── AuthenticationError      → 401  PG-AUTH-401-01 / -02 / -03
├── ValidationError          → 400  PG-VAL-400-01 / -02
├── NotFoundError            → 404  PG-RES-404-01 / -02
├── NoDataLoadedError        → 503  PG-SRV-503-01
├── BatchError               batch-only; carries failureStage
│   ├── FileValidationError       FATAL rule breach → reject file
│   ├── FileMissingError          expected file absent
│   └── DataIntegrityError        constraint violation mid-run
└── (anything else)          → 500  PG-SRV-500-01
```

`isOperational` distinguishes expected conditions (bad password, unknown ISIN) from programmer
errors. Operational errors are logged at `warn`; everything else at `error` with a full stack.

### 27.3 Central Error Handler

Express error middleware, mounted last:

1. Assign or reuse the request `traceId`.
2. Log the full error with `traceId`, route, `dematAccountId` and stack.
3. Map to RFC 9457 using the taxonomy above.
4. **Never leak internals** — `detail` is a curated message. Stack traces, SQL text and driver
   errors never reach the client, only the log.
5. Emit `application/problem+json`.

An unmapped exception becomes `PG-SRV-500-01` with the generic detail *"An unexpected error
occurred. Quote the traceId when contacting support."* — and, because R1 has no metrics or
dashboards (HLD §12), that `traceId` is the only way anyone will find the log line.

### 27.4 Batch Error Handling

The batch never emits HTTP. On any `BatchError`:

1. Roll back the transaction (§23.3).
2. Write `batch_run` with `FAILED`, `failure_stage`, `failure_reason`.
3. Set `system_state.freshness = 'STALE'`, leaving `published_as_of_date` unchanged.
4. Move the file to the reject directory.
5. Send the SMTP alert.
6. Exit with a non-zero code so cron records the failure.

Step 3 is the one that matters most and is easiest to get wrong: **the previous As-Of date must
survive the failure** (BRD FR-32).

---

## 28. Security Design

### 28.1 R1 Posture

Restated from HLD §9.1 so this document is self-contained. Every relaxation is justified solely
by the synthetic-data constraint (BRD DR-05, AS-05) and is gated.

| Control | R1 position | Gate before real data |
|---|---|---|
| Authentication | Username and password only | GATE-01 — two-factor |
| Session | Sliding 5-minute idle, server-side | — |
| Masking | None | GATE-02 — mask BO account number and PAN |
| Transport | TLS terminated at the reverse proxy | — |
| Write capability | None on portfolio data | — |
| Audit | Login and logout only | GATE-03 — export and ingestion audit |
| Isolation | Application-layer filtering | GATE-07 — database-enforced or equivalent |
| Secrets | Inline in environment files | GATE-06 — externalised secret management |

### 28.2 Password Storage

Argon2id via the `argon2` library. Parameters: `memoryCost` 19456 KiB, `timeCost` 2,
`parallelism` 1 — the OWASP baseline.

Hashed even though the credentials are synthetic. A plaintext password column would be copied
into the R2 codebase by whoever extends this table for GATE-01, and by then the data is real.

Login failures return `PG-AUTH-401-01` with an identical message and comparable timing whether
the username exists or not, so the endpoint does not enumerate valid usernames.

### 28.3 Session Security

| Attribute | Value | Reason |
|---|---|---|
| `HttpOnly` | true | Keeps the cookie out of reach of script |
| `Secure` | true | TLS only (BRD NFR-10) |
| `SameSite` | `Strict` | Same-origin SPA behind the reverse proxy; no cross-site flow exists |
| `maxAge` | 300000 ms | BRD NFR-08 |
| `rolling` | true | Sliding idle expiry |
| `name` | `portgate.sid` | Not the framework default, which advertises the stack |
| Store | `connect-pg-simple` | Survives an application restart; expired rows pruned |

Session identifiers are regenerated on successful login to prevent session fixation.

### 28.4 Customer Isolation — GATE-07

**Every customer-scoped query filters on `demat_account_id` taken from the session. The
identifier is never read from a request parameter, header or body.**

Implementation:

- A single `requireSession` middleware resolves `req.context.dematAccountId` from the session
  and is the only place that value is ever set.
- Every repository function in `bor` takes `dematAccountId` as a **required first argument**. A
  query without it does not compile past `// @ts-check`.
- No route exposes an account or customer identifier in its path or query. `/holdings/{isin}` is
  scoped implicitly by the session — which is why an ISIN held by another customer returns
  `404`, not `403` (§16.4).

HLD §6.4 is explicit that a single omitted filter predicate could expose one customer's
portfolio to another, and that this is unacceptable against real data. The controls above reduce
the likelihood; they do not change the fact that isolation is enforced in the application layer.
**GATE-07 remains open.**

### 28.5 Read-Only Enforcement

- No `POST`, `PUT`, `PATCH` or `DELETE` route exists on portfolio data (§14.3).
- The batch is invoked by the host scheduler, not through the application, so operational
  control creates no write path into a read-only system (HLD §9.3).
- The security master arrives as a file, not through an endpoint (§10.5).

The serving application uses a database role with `SELECT` on all portfolio tables and
`INSERT`/`UPDATE`/`DELETE` only on `session` and `auth_audit`. The batch uses a separate role
with write access. This makes read-only a database-enforced property of the serving process
rather than an application convention — cheap, and it survives a future code change that
forgets the rule.

### 28.6 Transport and Headers

TLS terminated at the reverse proxy (HLD §10.5). The application additionally sets:

| Header | Value |
|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Content-Security-Policy` | `default-src 'self'` — no external origin is permitted, consistent with on-premise-only operation (BRD NFR-16) |
| `Referrer-Policy` | `no-referrer` |

### 28.7 Not Implemented

| Absent | Reason |
|---|---|
| Rate limiting, account lockout | Not required by the BRD. Recorded as LR-02 in §38 |
| CSRF tokens | `SameSite=Strict` plus no cross-origin flow; the only state-changing endpoints are login and logout |
| Field-level encryption | No real personal data exists (DR-05) |
| Secret management | GATE-06 |

---

## 29. Logging, Audit and Batch Run Observability

### 29.1 Log Format

`pino`, structured JSON to stdout, collected by the container runtime (HLD §12). No file
appenders, no rotation inside the container.

```json
{
  "level": "info",
  "time": "2026-08-13T09:14:22.104+05:30",
  "traceId": "6f1c2a8e-9b3d-4f10-9a77-2c4e8f0b1d33",
  "component": "bor",
  "route": "GET /api/v1/dashboard",
  "dematAccountId": 1,
  "durationMs": 84,
  "msg": "dashboard assembled"
}
```

### 29.2 Correlation

A `traceId` (UUID v4) is generated per request in the serving process and per run in the batch.
It appears in every log line for that request or run, and in the `traceId` member of every RFC
9457 error response (§16.1).

This is the single thread connecting a customer's report to a log line. R1 has no metrics and no
dashboards, so there is nothing else.

### 29.3 Log Levels

| Level | Used for |
|---|---|
| `error` | Unhandled exceptions, batch failures, SMTP failures |
| `warn` | Operational errors — bad password, unknown ISIN, data quality WARN entries |
| `info` | Request completion, batch stage transitions, freshness publication |
| `debug` | Query text and timings. Off by default; enabled per environment |

### 29.4 Never Logged

Passwords, password hashes, session identifiers, full request bodies on `/auth/login`, and
`Set-Cookie` header values.

Customer name and BO account number **are** logged at `debug` only, and only because the data is
synthetic. GATE-02 covers this before real data.

### 29.5 Audit

`auth_audit` records `LOGIN_SUCCESS`, `LOGIN_FAILURE` and `LOGOUT` (BRD NFR-13).

**Not audited in R1** (BRD NFR-14): dashboard views, CSV exports, search executions, ingestion
runs. Export audit is TODO-01 and GATE-03 — the explicitly committed R2 item and a mandatory
prerequisite for real customer data.

### 29.6 Batch Run Observability

`batch_run` is the observability surface for the batch, and it is what the watchdog inspects
(§26.4):

| Question | Answered by |
|---|---|
| Did today's run happen? | `SELECT ... WHERE as_of_date = today` |
| Did it succeed? | `status` |
| Where did it fail? | `failure_stage`, `failure_reason` |
| How much was loaded? | `positions_loaded`, `lots_built` |
| Where are the logs? | `trace_id` |

`data_quality_log` answers "what was wrong with the data", and is regenerated per run rather
than accumulated (§11.3) — Operations must read it as current state, not as a ledger.

### 29.7 Not Implemented

No metrics, no dashboards, no distributed tracing, no log aggregation beyond the container
runtime (HLD §12). Structured logs plus `batch_run` are the whole of R1 observability. Recorded
as an accepted limitation, not an omission.

---

# Part G — Front-End Design

## 30. SPA Architecture

### 30.1 Structure

Angular 17 standalone components, no NgModules.

```
src/app/
  core/
    api/                generated OpenAPI client + PortGateApiService wrapper
    auth/               AuthService, authGuard, idle timer
    interceptors/       auth401.interceptor.ts, traceId.interceptor.ts
    state/              PortfolioStore (Signals)
  features/
    login/              LoginPage
    dashboard/          DashboardPage + region components
    security-detail/    SecurityDetailModal
  shared/
    formatting/         INR formatter, signed-value pipe, date pipe
    components/         StaleBanner, EmptyState, ValueWithSign
```

### 30.2 Routing

| Route | Component | Guard |
|---|---|---|
| `/login` | `LoginPage` | Redirects to `/dashboard` if a session exists |
| `/dashboard` | `DashboardPage` | `authGuard` |
| `**` | Redirect to `/dashboard` | — |

Two routes. The security detail modal is **not** a route — it is an overlay over
`/dashboard`, because FR-17 requires dismissal to return to the grid without loss of scroll
position or search state. Routing the modal would unmount the grid and destroy both.

### 30.3 State — Angular Signals

A single injectable `PortfolioStore` holding Signals. No NgRx.

```
PortfolioStore
  // source signals
  dashboard      = signal<DashboardData | null>(null)
  searchTerm     = signal<string>('')
  selectedIsin   = signal<string | null>(null)
  loading        = signal<boolean>(false)
  error          = signal<ProblemDetails | null>(null)

  // computed
  freshness         = computed(() => dashboard()?.meta.freshness ?? null)
  asOfDate          = computed(() => dashboard()?.meta.asOfDate ?? null)
  isStale           = computed(() => freshness() === 'STALE')
  filteredGroups    = computed(() => filterGroups(dashboard(), searchTerm()))     // §30.5
  hasSearchResults  = computed(() => filteredGroups().some(g => g.holdings.length > 0))
```

NgRx was rejected as disproportionate: the entire application state is one API response on one
read-only screen, with no mutations, no optimistic updates and no cross-feature coordination.
The Redux ceremony would buy time-travel debugging for a screen that cannot change.

`freshness` and `isStale` being **computed from the API response** rather than stored
independently is what makes it structurally impossible to render the grid while forgetting the
banner (BRD FR-35).

### 30.4 API Client and Interceptors

The client is generated from `openapi.yaml` (§18.3), wrapped by a thin `PortGateApiService`.

| Interceptor | Behaviour |
|---|---|
| `traceId` | Reads `traceId` from any RFC 9457 error body and surfaces it in the error display, so a customer can quote it |
| `auth401` | On any `401`, clears the store, stops the idle timer and navigates to `/login` with the reason derived from `errorCode` — `PG-AUTH-401-03` shows the session-expired message, `-02` shows nothing |

`withCredentials: true` is set globally so the session cookie is sent.

**No retry interceptor.** A `401` must not be retried, a `503` cold start will not resolve on
retry, and a `500` retry would double any side effect. Retrying would only obscure the failure.

### 30.5 Search — Client-Side

```
filterGroups(dashboard, term):
    if term is blank: return dashboard.holdings.groups

    needle ← term.trim().toLowerCase()
    return groups.map(g => ({
        ...g,
        holdings: g.holdings.filter(h =>
            h.securityName.toLowerCase().includes(needle) ||
            h.tradingSymbol.toLowerCase().includes(needle) ||
            h.isin.toLowerCase().includes(needle))
    }))
```

Case-insensitive substring match on the three fields BRD FR-19 names. Executed as a `computed`
signal, so it re-evaluates synchronously on keystroke with no debounce, no loading state and no
network call — satisfying FR-20's "without a full page reload" in the strongest available sense.

Empty groups are retained rather than removed, so the group headers stay visible and the user
can see that a group has no matches rather than wondering where it went.

### 30.6 Data Loading

`DashboardPage` calls `GET /api/v1/dashboard` once on init. The generic resources exist in the
contract for a Phase 2 mobile client and are not called by the SPA.

There is no polling and no refresh timer. The data changes once per day, outside the service
window (§26.3), so polling would consume resources to re-fetch identical bytes.

A manual refresh control is deliberately absent — it would suggest live data, which BRD DR-18
forbids the product from implying.

---

## 31. Component Hierarchy and Specifications

### 31.1 Hierarchy

```
AppShell
├── SidebarRail                     collapsed by default; collapsed / expanded / mobile
├── TopBar                          greeting, As-Of chip, search input, customer name, logout
└── <router-outlet>
    ├── LoginPage
    │   ├── LoginForm               username, password, submit
    │   └── LoginMessage            invalid-credentials | session-expired
    └── DashboardPage
        ├── StaleBanner             *ngIf isStale()
        ├── SummaryBand
        │   ├── SummaryTile ×4      value, invested, P&L, As-Of
        │   └── ExcludedNote        *ngIf excludedHoldingCount > 0
        ├── TrendChart              populated | insufficient-data | empty
        ├── HoldingsGrid            p-table, rowGroupMode="subheader"
        │   ├── GroupHeader ×2      Equity, ETF
        │   ├── HoldingRow ×n       clickable
        │   └── NoResultsState      *ngIf !hasSearchResults()
        ├── InsightColumn
        │   ├── AssetAllocationChart
        │   ├── SectorAllocationChart
        │   └── MoversPanel         gainers, losers, excluded note
        └── SecurityDetailModal     p-dialog, *ngIf selectedIsin()
IdleWarningModal                    app-level, above the router outlet
```

### 31.2 Specifications

| Component | Data | Behaviour | Ref |
|---|---|---|---|
| `SidebarRail` | — | Collapsed by default. Three states: collapsed 72px, expanded 200px, mobile off-canvas | §5 of the UI/UX brief |
| `TopBar` | `asOfDate`, `customerName` | As-Of chip always visible; search binds to `searchTerm` | DR-17, FR-19 |
| `StaleBanner` | `asOfDate` | Rendered only when `isStale()`. Does not block content | FR-33, FR-36 |
| `SummaryTile` | value, label | Signed and arrowed for P&L | FR-01…FR-05 |
| `ExcludedNote` | `excludedHoldingCount` | "N holdings excluded from totals — price unavailable" | BR-12 |
| `TrendChart` | `points`, `sufficientForTrend` | Three states — see §33.3 | FR-24, FR-26 |
| `HoldingsGrid` | `filteredGroups()` | PrimeNG `p-table`, `rowGroupMode="subheader"`, sticky group headers, scroll region, row click sets `selectedIsin` | FR-07…FR-12 |
| `SecurityDetailModal` | `HoldingDetail` | Fetches on open; closes without unmounting the grid | FR-13…FR-17 |
| `MoversPanel` | gainers, losers, excluded count | Two adjacent ranked lists; overlap is expected below 10 holdings | FR-25, BR-14…BR-17 |
| `IdleWarningModal` | countdown | Appears at 4:30; "Stay signed in" / "Log out" | NFR-08 |

### 31.3 Shared Formatting

| Utility | Behaviour |
|---|---|
| `inrFormat` | **Indian digit grouping** — `₹12,45,680.50`, not `₹1,245,680.50`. Uses `Intl.NumberFormat('en-IN')` |
| `signedValue` | Prefixes `+` or `−`, applies the gain/loss colour class, appends a directional arrow |
| `asOfDate` | `DD-MMM-YYYY` |
| `nullDash` | Renders `—` for any `null`, never `0.00` |

**The client performs no arithmetic on money.** Every value arrives pre-rounded as a string
(§12.4); these utilities format strings, they do not compute. `nullDash` matters because
rendering `0.00` for a price-unavailable holding would assert a value the system does not have.

---

## 32. Screen and Interaction Specifications

### 32.1 Stale-Data Banner (FR-32 to FR-36)

| Aspect | Specification |
|---|---|
| Trigger | `meta.freshness === 'STALE'` — never inferred client-side (§26.2) |
| Position | Full width, directly beneath the top bar, above the summary band |
| Content | Data is not current, plus the effective As-Of date |
| Dismissible | **No** |
| Blocking | **No** — the dashboard renders fully beneath it (FR-36) |

SU-03 makes demonstrating this flow an explicit acceptance criterion, so it will be shown to the
business owner deliberately. It is not an edge case.

### 32.2 Empty and Zero States

| State | Trigger | Treatment |
|---|---|---|
| Trend insufficient | `sufficientForTrend === false` and `points.length > 1` | Explanatory message plus the available points, muted |
| Trend empty | `points.length <= 1` | Designed empty state: "The value trend appears once several days of history have accumulated" |
| Search no results | `!hasSearchResults()` | Message inside the grid; group headers retained |
| Price unavailable row | `priceAvailable === false` | `—` in value and P&L columns, with an inline indicator |
| Unclassified sector | `label === 'Unclassified'` | Rendered as a normal slice, distinct colour, never hidden |

The trend empty state is called out because BRD RSK-03 records that an unstyled empty chart will
be perceived as a defect, and it is the state the business owner will see on the first
production day.

### 32.3 Modal Behaviour (FR-13, FR-17)

| Aspect | Specification |
|---|---|
| Open | Row click sets `selectedIsin`; modal fetches `/holdings/{isin}` |
| Loading | Skeleton inside the modal; the grid stays visible behind |
| Close | Escape, close control, or backdrop click |
| **On close** | `selectedIsin` set to `null`. **The grid is never unmounted**, so scroll position and `searchTerm` survive untouched — FR-17 satisfied structurally rather than by save-and-restore |
| Focus | Trapped while open; returned to the originating row on close |
| Price unavailable | `—` for price, value, P&L and weight, with an indicator. Quantity, average cost, invested cost and the lot table remain populated (BR-12) |

### 32.4 Session Expiry (NFR-08)

```mermaid
sequenceDiagram
    participant U as Customer
    participant S as SPA idle timer
    participant A as Server session

    U->>S: last interaction at T
    Note over S,A: both timers start
    S->>U: T+4:30 — warning modal, 30s countdown
    alt "Stay signed in"
        U->>A: GET /api/v1/auth/session ... plus any request
        Note over A: sliding window resets
        S->>S: timer resets
    else countdown expires or "Log out"
        S->>A: POST /api/v1/auth/logout
        A-->>S: 204
        S->>U: redirect to /login with session-expired message
    end
```

The client timer is a courtesy, not a control (§13.3). If the server has already expired the
session, the next request returns `PG-AUTH-401-03` and the `auth401` interceptor redirects with
the session-expired message.

> Note that "Stay signed in" must issue a request that **is not** `GET /auth/session`, because
> that endpoint deliberately does not extend the window (§13.2). It re-fetches
> `GET /api/v1/dashboard`, which both extends the session and refreshes the data.

---

## 33. Visualisation, Responsive and Accessibility Specifications

### 33.1 Charts

| Chart | Type | Data | Ref |
|---|---|---|---|
| Asset allocation | Doughnut | `assetAllocation.slices` | FR-22 |
| Sector allocation | Doughnut or horizontal bar, including `Unclassified` | `sectorAllocation.slices` | FR-23, FR-27 |
| Portfolio value trend | Line | `trend.points` | FR-24 |
| Top gainers / losers | **Not a chart** — two ranked lists | `movers` | FR-25 |

`ng2-charts` wrapping Chart.js 4. Movers is deliberately a list rather than a chart: it is
ranked text with two numbers per row, and a bar chart would add a rendering dependency without
adding information.

### 33.2 Chart Data Handling

- Percentages come pre-computed from the server (`slices[].percent`). The client does not
  recompute them, consistent with MC-01 and §31.3.
- Slice ordering is by `currentValue` descending, applied server-side, so ordering is stable
  across renders.
- Chart.js canvas output is not accessible; §33.5 requires a text alternative.

### 33.3 Trend Chart States

| State | Condition | Render |
|---|---|---|
| Populated | `sufficientForTrend === true` | Full line chart |
| Insufficient | `false` and `points.length > 1` | Muted line plus an explanatory caption |
| Empty | `points.length <= 1` | Designed empty state, no axes |

The server owns the `sufficientForTrend` determination (§15.6) so that a Phase 2 client cannot
implement the threshold differently.

### 33.4 Responsive Breakpoints

| Breakpoint | Width | Layout |
|---|---|---|
| Desktop | ≥ 1280px | Sidebar rail; 68/32 split; summary band four across |
| Tablet | 768–1279px | Insight column moves below the grid; summary band wraps 2×2 |
| Mobile | < 768px | Sidebar off-canvas; summary band stacks; grid becomes stacked cards; modal full-screen |

Responsive web is the only channel in R1 (BRD SC-04); native mobile is Phase 2 (OOS-06).

### 33.5 Accessibility Baseline

| Requirement | Implementation |
|---|---|
| Contrast | WCAG 2.1 AA for all text and data-bearing colour |
| **Gain/loss never colour-alone** | `signedValue` always emits `+`/`−` and an arrow alongside the colour class (§31.3) |
| Grid keyboard navigation | Arrow keys move rows; Enter or Space opens the modal |
| Modal | Focus trapped, Escape closes, focus returns to the originating row |
| Focus visibility | Visible focus ring on every interactive element |
| Charts | `aria-label` summarising the chart, plus a visually-hidden table of the slice values so a screen-reader user can reach the allocation percentages |
| Banner | `role="status"` so the stale-data banner is announced |

The colour-alone rule is the one with a requirement behind it: BRD FR-05 requires gain and loss
to be visually distinguished, and the same values are exported to CSV (FR-29) where colour does
not exist at all.

---

# Part H — Test Design

## 34. Test Approach and Coverage Map

### 34.1 Shape

Per HLD §14.1: **unit tests on calculation logic; automated fixtures on the negative path;
everything else manual.**

Automated coverage concentrates where correctness is least visible to the eye — FIFO lot
construction, cost basis, valuation, P&L, portfolio weight, mover selection — because a wrong
number there looks exactly like a right one.

### 34.2 Levels

| Level | Coverage | Automation | Tool |
|---|---|---|---|
| Unit — calculation | BR-01…BR-17 | **Automated** | `vitest` |
| Unit — golden data set | End-to-end arithmetic against signed expected results | **Automated** | `vitest` |
| Unit — file validation | VR-01…VR-23 | **Automated** | `vitest` |
| Negative path | Corrupt and missing file fixtures | **Automated** | `vitest` |
| Contract | Response conformance to `openapi.yaml` | **Automated at runtime** | `express-openapi-validator` |
| Integration | Batch end-to-end, API reads | Manual | — |
| UI / functional | All Must FRs in BRD §11 | Manual | — |
| Performance | NFR-01…NFR-06 | **Not tested** | — |
| UAT | Business owner acceptance | Manual | — |

### 34.3 Coverage Targets

| Module | Target | Rationale |
|---|---|---|
| `lots`, `valuation`, `aggregation`, `shared/money` | **95% line and branch** | Every branch here is a business rule; an untested branch is an untested rule |
| `ingestion` validation | 90% | Each VR rule has at least one pass and one fail case |
| `bor`, `bff` handlers | 70% | Thin; response shape is enforced at runtime by the contract validator |
| Angular components | Not targeted | Manual UI testing per HLD §14.1 |

### 34.4 Ownership

Developers test their own work; the business owner signs off UAT. There is no dedicated QA
resource in R1 (HLD §14.6).

**The golden data set is what makes this acceptable.** HLD §14.7 states that calculation
assurance has no independent oracle — the developer who misreads BR-01…BR-11 also writes the
test, so both embody the same misreading and the test passes. §35.2 supplies that oracle.

---

## 35. Unit Test Case Catalogue for BR-01 to BR-17

### 35.1 Rule Coverage

| TC | Rule | Assertion |
|---|---|---|
| TC-BR-01 | BR-01 | Lots are consumed oldest-first; a same-date pair is ordered by source line number |
| TC-BR-02 | BR-02 | `investedCost` = Σ(lot qty × lot price) across open lots, exact to 4dp |
| TC-BR-03 | BR-03 | `averageCost` = investedCost ÷ quantity; a non-terminating quotient rounds correctly |
| TC-BR-04a | BR-04 | `unrealisedPnlAmount` = currentValue − investedCost, including the negative case |
| TC-BR-04b | BR-04 | `unrealisedPnlPercent` = (pnl ÷ investedCost) × 100 |
| TC-BR-05 | BR-05, DR-11 | An ISIN on the corporate-action exclusion list produces no lots and is logged |
| TC-BR-06 | BR-06 | No realised P&L field exists on any output structure |
| TC-BR-08 | BR-08 | Previous close is applied identically to `EQUITY` and `ETF` |
| TC-BR-09 | BR-09 | `currentValue` = quantity × currentPrice |
| TC-BR-10 | BR-10 | `totalCurrentValue` = Σ currentValue over valued holdings only |
| TC-BR-11a | BR-11 | `portfolioWeightPercent` = currentValue ÷ totalCurrentValue × 100 |
| TC-BR-11b | BR-11 | Weights over valued holdings sum to 100.00 ± 0.02 (§25.4) |
| TC-BR-12a | BR-12 | A price-unavailable holding has null value, P&L and weight, but is present in the output |
| TC-BR-12b | BR-12 | It is excluded from `totalCurrentValue`, `totalInvestedCost` **and** `totalUnrealisedPnlAmount` |
| TC-BR-12c | BR-12 | `excludedHoldingCount` matches the number of such holdings |
| TC-BR-13 | BR-13 | Every monetary output is a 2dp string; no output is a JavaScript number |
| TC-BR-14 | BR-14 | Gainers are the top 5 by P&L percent, descending |
| TC-BR-15 | BR-15 | Losers are the bottom 5 by P&L percent, ascending |
| TC-BR-16 | BR-16 | No day's-change field exists on any output structure |
| TC-BR-17 | BR-17 | With 3 qualifying holdings, both lists return 3 entries, not padded |

### 35.2 Golden Data Set — the Independent Oracle

A fixed synthetic portfolio whose expected results are **calculated independently and signed off
by the business owner before implementation**, held as `test/golden/portfolio-a.json`.

| Property | Requirement |
|---|---|
| Holdings | 12 — 9 equity, 3 ETF |
| Lots | 28 across the 12 holdings, including multi-lot and single-lot securities |
| Must include | One loss position; one price-unavailable holding; one unclassified sector; one zero-invested-cost holding; one tied P&L percent pair; one holding whose quantity exceeds its documented history |
| Expected results | Invested cost, average cost, current value, P&L amount, P&L percent and weight per holding; all four portfolio totals; both allocation breakdowns; both mover lists in exact order |
| Signed by | Business Owner, before implementation begins |

Test `TC-GOLDEN-01` runs the full calculation chain against this input and asserts every expected
value exactly.

> **This is what closes RSK-12.** HLD §14.7 records that calculation correctness rests on
> developer unit tests with no independent oracle, and that a misreading of BR-01…BR-11 would be
> embodied in both the code and its test and would pass. A business-signed expected-results set
> is that oracle, because it is authored from the business rules rather than from the
> implementation. It also restores an effective mitigation to BRD RSK-04, which HLD §18 records
> as having none. Recorded in §38.

### 35.3 Money and Rounding Tests

| TC | Assertion |
|---|---|
| TC-MONEY-01 | `Money.of(123.45)` — a JavaScript number — **throws** (MC-01) |
| TC-MONEY-02 | `Money.fromNumeric(123.45)` — a float from the driver — **throws** (MC-02) |
| TC-MONEY-03 | `0.1 + 0.2` via `Money` yields exactly `0.30` |
| TC-MONEY-04 | `ROUND_HALF_UP`: `2.005` → `2.01`; `−2.005` → `−2.01` |
| TC-MONEY-05 | Summing 200 lots at 4dp then rounding once differs from rounding each lot first — asserting the §25.3 rationale holds |
| TC-MONEY-06 | `.toApi()` always yields 2dp with a trailing zero: `100` → `"100.00"` |

---

## 36. Negative-Path Fixtures, Edge Cases and Test Data

### 36.1 Negative-Path Fixtures

Maintained as committed files under `test/fixtures/negative/`. HLD §14.3 requires these to be
automated rather than produced by sabotaging a working environment during a demo, because SU-03
makes the stale-data flow an explicit acceptance criterion.

| Fixture | Breaks | Expected |
|---|---|---|
| `holdings-missing.psv` | File absent | `STALE`, previous load retained, SMTP alert |
| `holdings-no-trailer.psv` | VR-03 | Reject, previous load retained |
| `holdings-count-mismatch.psv` | VR-09 | Reject |
| `holdings-total-mismatch.psv` | VR-10 | Reject |
| `holdings-future-date.psv` | VR-11 | Reject |
| `holdings-older-than-published.psv` | VR-12 | Reject |
| `holdings-unknown-account.psv` | VR-13 | Reject |
| `holdings-bad-isin.psv` | VR-14 | Reject |
| `holdings-unknown-isin.psv` | VR-15 | Load with WARN; record skipped |
| `holdings-zero-quantity.psv` | VR-16 | Reject |
| `holdings-duplicate-isin.psv` | VR-20 | Reject |
| `prices-missing-isin.psv` | VR-21 | Load; `price_available = false` |
| `secmaster-empty-sector.psv` | VR-22 | Load; presented as `Unclassified` |
| `holdings-truncated-mid-record.psv` | VR-07 | Reject |
| `holdings-invalid-utf8.psv` | VR-08 | Reject |

Every reject fixture asserts the same four outcomes: transaction rolled back,
`published_as_of_date` **unchanged**, `freshness = STALE`, SMTP alert sent.

### 36.2 The Eight Named Edge Cases

HLD §14.5 names eight scenarios requiring agreed, documented test cases.

| # | Scenario | TC | Assertion |
|---|---|---|---|
| 1 | Missing previous close for a held ISIN | TC-EDGE-01 | Row displayed with quantity and indicator; excluded from all totals, allocations and movers (BR-12) |
| 2 | Security with no sector | TC-EDGE-02 | Appears under `Unclassified`, never omitted (FR-27) |
| 3 | Empty trend chart at go-live | TC-EDGE-03 | `sufficientForTrend: false`; empty state rendered (FR-26) |
| 4 | Fewer than five holdings for movers | TC-EDGE-04 | All qualifying returned, lists not padded (BR-17) |
| 5 | Security excluded for corporate action | TC-EDGE-05 | No lots; zero invested cost; logged; excluded from movers (DR-11, §24.7) |
| 6 | Portfolio at the 200-holding ceiling | TC-EDGE-06 | `/dashboard` returns all 200 grouped; payload under 100 KB gzipped (NFR-06) |
| 7 | **Batch re-run for the same As-Of date** | TC-BATCH-01 | See below |
| 8 | Session idle timeout at five minutes | TC-EDGE-08 | Warning at 4:30; `401 PG-AUTH-401-03` after 5:00; redirect with the correct message (NFR-08) |

**TC-BATCH-01 in full**, because HLD §14.5 singles it out as the highest-probability correctness
defect in the design and one that is invisible to inspection:

```
GIVEN a successful batch run for as_of_date D
WHEN the batch is re-run for the same date with identical inputs
THEN portfolio_valuation_snapshot has exactly one row for (account, D)
AND  the snapshot total_current_value is unchanged
AND  fifo_lot, holding_valuation, portfolio_summary, allocation_aggregate
     and mover_ranking are row-for-row identical
AND  batch_run has two SUCCESS rows
AND  no UNIQUE constraint violation occurs
```

If a re-run appends rather than replaces, the trend chart double-counts silently and nothing
else looks wrong.

### 36.3 Additional Cases from Design Decisions

These arise from decisions taken in this LLD rather than from the BRD.

| TC | Scenario | Assertion |
|---|---|---|
| TC-LLD-01 | Zero invested cost | Batch completes; holding excluded from movers; `ZERO_INVESTED_COST` logged; **no division-by-zero abort** |
| TC-LLD-02 | Tied P&L percent | Mover order identical across 10 consecutive requests |
| TC-LLD-03 | Fewer than 10 holdings | The same ISIN may appear in both mover lists without constraint violation |
| TC-LLD-04 | Held quantity exceeds buy history | Lots cover the documented portion; WARN logged; batch completes |
| TC-API-01 | Every endpoint response | `meta.asOfDate` and `meta.freshness` present |
| TC-API-02 | Stale state | Every endpoint returns `200`, not `503` (FR-36) |
| TC-API-03 | Aggregate consistency | `/dashboard` values are identical to the corresponding generic-resource values (§14.1) |
| TC-API-04 | Cold start | Every data endpoint returns `503 PG-SRV-503-01` |
| TC-SEC-01 | Cross-customer access | An ISIN held by another customer returns `404 PG-RES-404-01`, never `403` (§16.4) |
| TC-SEC-02 | Read-only role | The serving database role cannot write to any portfolio table (§28.5) |

### 36.4 Test Data Design

Separate data sets per environment (HLD §14.4). A shared set would be destroyed the first time
negative-path testing ran.

| Environment | Content |
|---|---|
| **Dev** | Churn set plus all §36.1 fixtures. **No snapshot backfill**, so FR-26's empty state is exercised in daily development |
| **UAT** | Frozen. ~30 holdings, ~60 backfilled snapshots (§9.5), the golden portfolio, and one holding of each edge-case type |

### 36.5 Synthetic Data Generation Rules

| Rule | Detail |
|---|---|
| Securities | Real ISINs and names for realism; **no real customer data ever** (DR-05, AS-05) |
| Customers | Indian names; 16-digit CDSL-format BO account numbers; clearly fictional |
| Portfolio size | ~₹20 lakh, 24–30 holdings; plus one 200-holding portfolio for TC-EDGE-06 |
| Mandatory inclusions | At least one losing position, one price-unavailable holding, one unclassified sector, one zero-invested-cost holding |
| Price movement | Backfilled snapshots follow a plausible random walk, not a straight line |
| Reproducibility | The generator is seeded, so a data set can be regenerated identically |

The mandatory inclusions matter: a portfolio of all gains with complete data exercises none of
the seven UI states in §32.2, and a mock or test run built on it would pass while leaving four
Must-priority behaviours untested.

---

# Part I — Closure

## 37. Traceability Matrix

### 37.1 BRD Functional Requirements

| BRD | LLD section | API | Test |
|---|---|---|---|
| FR-01…FR-04 | §6.10, §24.4, §31.2 | `/portfolio/summary`, `/dashboard` | TC-BR-10, TC-BR-12b |
| FR-05 | §31.3, §33.5 | Sign in the value string | Manual UI |
| FR-06 | §19 — no field exists | — | — |
| FR-07, FR-08 | §15.3, §31.2 | `/holdings` → `groups[]` | Manual UI |
| FR-09, FR-10 | §15.3 | `HoldingRow` | TC-API-03 |
| FR-11 | §22.3, §32.3 | `/holdings/{isin}` | Manual UI |
| FR-12 | §14.2 | Full set, unpaginated | TC-EDGE-06 |
| FR-13…FR-16 | §15.4, §32.3 | `/holdings/{isin}` | TC-BR-01, TC-BR-02 |
| FR-17 | §30.2, §32.3 | — | Manual UI |
| FR-18 | §19 — no field exists | — | — |
| FR-19, FR-20 | §17.1, §30.5 | Client-side | Manual UI |
| FR-21 | §17.2 — no parameter exists | — | — |
| FR-22, FR-23 | §24.5, §33.1 | `/allocations/*` | Manual UI |
| FR-24 | §15.6, §33.3 | `/snapshots` | TC-EDGE-03 |
| FR-25 | §24.6, §31.2 | `/movers` | TC-BR-14…17, TC-LLD-02, TC-LLD-03 |
| FR-26 | §15.6, §32.2, §33.3 | `sufficientForTrend` | TC-EDGE-03 |
| FR-27 | §6.4, §24.5 | `label: "Unclassified"` | TC-EDGE-02 |
| FR-28…FR-30 | §17.3, §22.4 | `/exports/holdings.csv` | Manual + NFR-04 |
| FR-31 | No endpoint exists | — | — |
| FR-32 | §11.2, §23.5, §27.4 | `200` + `STALE` | §36.1 fixtures |
| FR-33 | §12.3, §32.1 | `meta.freshness` | §36.1 fixtures |
| FR-34 | §26.5 | — | §36.1 fixtures |
| FR-35 | §12.3, §26.2 | Envelope on every endpoint | TC-API-01 |
| FR-36 | §16.4, §32.1 | Staleness is never an error status | TC-API-02 |

### 37.2 BRD Business Rules

| BRD | LLD section | Test |
|---|---|---|
| BR-01, BR-05 | §24.2 | TC-BR-01, TC-BR-05 |
| BR-02, BR-03 | §24.3 | TC-BR-02, TC-BR-03 |
| BR-04 | §24.4 | TC-BR-04a, TC-BR-04b |
| BR-06 | §14.3 — no field exists | TC-BR-06 |
| BR-07 | No override path exists (read-only) | TC-SEC-02 |
| BR-08…BR-11 | §24.4 | TC-BR-08…TC-BR-11b |
| BR-12 | §6.9, §6.10, §24.4 | TC-BR-12a/b/c, TC-EDGE-01 |
| BR-13 | §12.4, §31.3 | TC-BR-13 |
| BR-14…BR-17 | §24.6 | TC-BR-14…17, TC-LLD-02, TC-LLD-03 |

### 37.3 BRD Data and Non-Functional Requirements

| BRD | LLD section |
|---|---|
| DR-01…DR-04 | §10.2, §11, §23.5 |
| DR-05 | §28.1 |
| DR-06…DR-09 | §6.4, §10.5 |
| DR-10…DR-13 | §6.6, §10.3, §24.1 |
| DR-14…DR-18 | §12.3, §26.1, §26.2 |
| DR-19 | §6.13, §23.4 |
| NFR-01…NFR-04 | §20.3, §22.2 — retrieval-only read path. **Not load tested** (§38) |
| NFR-05, NFR-06 | §14.2, §8.2 |
| NFR-07 | §13.1, §28.2 |
| NFR-08 | §13.2, §32.4 |
| NFR-09 | §28.1 — GATE-02 |
| NFR-10 | §28.6 |
| NFR-11 | §14.3, §28.5 |
| NFR-12 | HLD §11 — explicitly not met |
| NFR-13, NFR-14 | §13.4, §29.5 |
| NFR-15, NFR-16 | §28.6 CSP `default-src 'self'`; no external dependency |

### 37.4 HLD Decisions

| HLD | Honoured by |
|---|---|
| ADR-01 modular monolith | §20.1, §20.3 |
| ADR-02 BFF as a module | §14.1, §20.2 |
| ADR-03 contract-first | §18 — **strengthened** by runtime response validation |
| ADR-04 compute on write | §20.3, §22.2, §23 |
| ADR-05 lots rebuilt from source | §8, §23.4, §24.2 |
| ADR-06 internal registry | Out of scope for this LLD (§2.3) |
| OI-01 | §9.3 — **closed** |
| OI-02 | §38 — **not closed**, Infrastructure |
| OI-03 | §26.4 — **closed**, 08:00 IST |
| OI-04 | §4 — **closed** |
| OI-05 | §38 — **not closed**, Infrastructure |

---

## 38. Residual Gaps, Deferred Items and Risk Changes

### 38.1 Go-Live Gates — All Seven Remain Open

No decision in this LLD satisfies, weakens or contradicts any gate. Restated unchanged:

| Ref | R1 position | Gate before real customer data | Source |
|---|---|---|---|
| GATE-01 | Password-only authentication | Two-factor authentication | BRD |
| GATE-02 | No on-screen masking | Mask demat/BO account number and PAN | BRD |
| GATE-03 | Login/logout audit only | CSV export and ingestion run audit logging | BRD |
| GATE-04 | DPDP obligations deferred | Consent capture, retention and purge policy | BRD |
| GATE-05 | Compliance, InfoSec, EA excluded as approvers | Formal sign-off from all three | BRD |
| GATE-06 | Credentials inline in environment files | Externalised secret management | HLD §13.3 |
| GATE-07 | Isolation enforced in the application layer only | Database-enforced isolation or equivalent | HLD §6.4 |

§28.4 reduces the likelihood of a GATE-07 breach; it does not close the gate.

### 38.2 Risk Changes Arising from This LLD

| Ref | Change | Justification |
|---|---|---|
| **RSK-12** | **High/Medium → Low/Low** | HLD §14.7 states calculation assurance has no independent oracle. The golden data set (§35.2) — expected results calculated from the business rules and signed by the business owner **before** implementation — is that oracle. Combined with `decimal.js` plus the MC-01…MC-04 controls (§4.4), the failure mode HLD §14.7 describes is directly addressed |
| **RSK-04** | **Mitigation restored** | HLD §18 records that BRD RSK-04's stated mitigation, "UAT reconciliation against source", is not being performed, leaving it with no effective mitigation. The golden data set restores one |
| **RSK-11** | **Partially mitigated, remains open** | `express-openapi-validator` with response validation (§18.2) turns the OpenAPI document into an enforced runtime gate, catching server-side contract drift in Dev. The SPA is still versioned independently and its generated client is not verified at runtime, so the risk is reduced, not closed |
| **RSK-03** | **Reduced for UAT only** | The ~60-snapshot UAT backfill (§9.5) means the business owner sees a populated trend chart. **On the first production day the chart will still show a single point** — this is expected behaviour per FR-26, not a regression |
| **RSK-02** | **Unchanged, consequence documented** | §24.7 states precisely how a corporate-action-excluded holding presents: current value counted, invested cost zero, P&L overstated by the full current value |

### 38.3 Gaps in the BRD Closed by This LLD

Each was found during design. Each would have produced a plausible but wrong number on a
customer screen. All require business owner acknowledgement.

| Ref | Gap | Resolution | Section |
|---|---|---|---|
| **LLD-GAP-01** | BR-12 excludes a price-unavailable holding from "valuation totals" but is silent on its **invested cost** | All three totals exclude the same set. Retaining cost while removing value would understate total unrealised P&L by exactly that holding's invested cost — enough on a large holding to show a loss on a gaining portfolio | §6.10, §24.4 |
| **LLD-GAP-02** | BR-14/BR-15 are silent on **zero invested cost** | Excluded from both mover lists and logged. `NUMERIC / 0` raises SQLSTATE 22012, which under the single-transaction batch would abort the entire daily load for every user; `Decimal.div(0)` would instead rank `Infinity%` first | §11.1 VR-23, §24.6 |
| **LLD-GAP-03** | BR-14/BR-15 are silent on **price-unavailable holdings** | Excluded from both lists. Otherwise a holding footnoted "excluded — price unavailable" in the summary band would simultaneously headline as the worst performer | §24.6 |
| **LLD-GAP-04** | BR-14/BR-15 are silent on **ties** | Broken by absolute P&L descending, then ISIN ascending. PostgreSQL guarantees no order for equal sort keys, so the panel would reorder between page loads on identical data — and synthetic data makes ties more likely, not less | §24.6 |
| **LLD-GAP-05** | Behaviour when **held quantity exceeds documented buy history** is unspecified | Lots cover the documented portion; a WARN is logged; invested cost is understated and P&L overstated. Arises legitimately because the SOD file is authoritative for quantity (DR-14) while history is a one-time load (DR-13) | §24.2 |

### 38.4 Risks Introduced by This LLD

| Ref | Risk | Impact | Likelihood | Mitigation |
|---|---|---|---|---|
| **LR-01** | Plain JavaScript has no language-level decimal type. Monetary correctness depends entirely on controls MC-01…MC-04 being enforced in code review | High | Medium | `Money.of` and `Money.fromNumeric` throw on a JavaScript number (§21.1); ESLint rule; `// @ts-check` on calculation modules; golden data set |
| **LR-02** | No login rate limiting or account lockout. Not required by the BRD, but the login endpoint is unthrottled | Low | Low | Accepted on synthetic data and a closed pilot group. Should be added with GATE-01 |
| **LR-03** | Response validation adds per-request cost, and NFR-01 is not load tested | Low | Low | 50 users, ~80 KB payloads. May be profiled out of a future production configuration; retained in R1 |
| **LR-04** | A corporate-action-excluded holding has current value but zero invested cost, so total unrealised P&L is overstated by its full current value | Medium | Medium | Consequence of DR-11 and RSK-02, not of this design. Logged to the data quality log, reported to Operations, documented in §24.7 |
| **LR-05** | Displayed lot values may not sum exactly to the displayed security total, and weights may sum to 99.99 or 100.01 | Low | Certain | Inherent to rounding components and totals independently (§25.4). Named as a UAT talking point so it is explained rather than raised as a defect |

### 38.5 Not Closed by This Document

| Ref | Item | Owner |
|---|---|---|
| **OI-02** | Backup schedule and retention for the database volume, file archive and registry | Infrastructure |
| **OI-05** | R1 VM sizing | Infrastructure |
| NFR-01…NFR-06 | Not load tested. They remain design targets, consistent with BRD §20 which states NFRs are not R1 acceptance gates (HLD §14.7) | Delivery |

---

## 39. Deferred Items and R2 Design Hooks

| R1 position | R2 path | Effort shape |
|---|---|---|
| `historical_transaction` constrained to `BUY` (§6.6) | Widen the `CHECK`; add sell handling to the FIFO engine | Contained; the first migration R2 needs |
| **Lots rebuilt from source each run** (ADR-05) | **Must change** to immutable lots plus append-only adjustment events once transaction capture exists | Significant — the one planned architectural sunset (HLD §16) |
| `demat_account.customer_id UNIQUE` (§6.3) | Drop the constraint. No table needs re-parenting | One-line migration |
| `security_master` overwritten in place | Effective-dated versioning | Data model change |
| Client-side search (§17.1) | Additive `/holdings?q=` parameter | Non-breaking |
| No export audit (§29.5) | `export_audit` table plus a write in the CSV handler | Contained — GATE-03, TODO-01 |
| Password-only auth (§13.1) | Extend `app_user` for a second factor | Contained — GATE-01 |
| No masking (§28.1) | Mask at the API boundary, not the client | Contained — GATE-02 |
| Application-layer isolation (§28.4) | PostgreSQL row-level security, or a per-customer role | Schema and role change — GATE-07 |
| Runtime response validation only (§18.2) | CI contract test in a pipeline | New capability — RSK-11 |
| No metrics (§29.7) | Prometheus endpoint plus dashboards | New capability |
| No pagination (§14.2) | Additive cursor parameter | Non-breaking |
| Cron (§26.3) | Enterprise scheduler with retry and run history | Contained |

The item requiring most attention remains ADR-05. Everything else on this list is additive; the
lot model is the one place where R2 must replace rather than extend.

---

## 40. Appendices

### Appendix A — Full DDL

The complete `CREATE TABLE`, constraint and index statements are held as the migration scripts
themselves, under `migrations/`:

| Script | Content |
|---|---|
| `0001_create_reference_tables.sql` | `customer`, `app_user`, `demat_account`, `security_master` |
| `0002_create_source_tables.sql` | `security_price`, `historical_transaction`, `daily_position` |
| `0003_create_derived_tables.sql` | `fifo_lot`, `holding_valuation`, `portfolio_summary`, `allocation_aggregate`, `mover_ranking`, `portfolio_valuation_snapshot` |
| `0004_create_operational_tables.sql` | `batch_run`, `data_quality_log`, `system_state`, `auth_audit`, `session` |
| `0005_seed_pilot_data.sql` | Pilot customers, initial security master, `system_state` singleton, UAT snapshot backfill |

The migration scripts are the single source of truth for the DDL. Column definitions,
constraints and index rationale are specified in §6 and §7 of this document; duplicating the
executable SQL here would create a second source that could drift.

**Acceptance:** the migration set must run clean against an empty PostgreSQL 16 database, and
running it twice must be a no-op.

### Appendix B — Configuration Parameter Catalogue

Supplied per environment through the environment file, injected at container start. Never baked
into an image (HLD §13.3). Files are excluded from source control.

| Parameter | Example | Notes |
|---|---|---|
| `NODE_ENV` | `production` | |
| `PORT` | `3000` | |
| `LOG_LEVEL` | `info` | `debug` enables query logging (§29.3) |
| `DATABASE_URL` | `postgres://portgate_app:...@db:5432/portgate` | **Serving role — read-only on portfolio tables** (§28.5) |
| `DATABASE_URL_BATCH` | `postgres://portgate_batch:...@db:5432/portgate` | Batch role, write access |
| `DB_POOL_MAX` | `10` | 50 concurrent users (NFR-05) |
| `SESSION_SECRET` | — | **Secret. GATE-06** |
| `SESSION_IDLE_MS` | `300000` | NFR-08. Surfaced to the client as `idleTimeoutSeconds` |
| `SESSION_COOKIE_NAME` | `portgate.sid` | |
| `INBOUND_DIR` | `/data/inbound` | §10.6 |
| `ARCHIVE_DIR` | `/data/archive` | §10.6 |
| `REJECT_DIR` | `/data/reject` | §10.6 |
| `BATCH_AS_OF_OVERRIDE` | — | Operations re-run of a specific date (§11.1 VR-12) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | — | **Secret. GATE-06.** HLD HA-02 |
| `OPS_ALERT_TO` | `portgate-ops@internal` | §26.5 |
| `WATCHDOG_CUTOFF` | `08:00` | OI-03, §26.4 |
| `TREND_DEFAULT_DAYS` | `90` | §15.6 |
| `TREND_SUFFICIENT_POINTS` | `30` | §15.6 |
| `VALIDATE_RESPONSES` | `true` | §18.2. LR-03 |

### Appendix C — Sample Files

Sample inbound files for all four feeds are given inline in §10.2 to §10.5. Full-size fixtures
for development and testing are held under `test/fixtures/`.

### Appendix D — Error Code Quick Reference

| Code | HTTP | Meaning |
|---|---|---|
| `PG-AUTH-401-01` | 401 | Invalid credentials |
| `PG-AUTH-401-02` | 401 | No active session |
| `PG-AUTH-401-03` | 401 | Session expired through idle timeout |
| `PG-VAL-400-01` | 400 | Request validation failed |
| `PG-VAL-400-02` | 400 | Invalid date range |
| `PG-RES-404-01` | 404 | Holding not found |
| `PG-RES-404-02` | 404 | Resource not found |
| `PG-SRV-500-01` | 500 | Internal server error |
| `PG-SRV-503-01` | 503 | No data loaded — cold start |

---

**End of Document**
