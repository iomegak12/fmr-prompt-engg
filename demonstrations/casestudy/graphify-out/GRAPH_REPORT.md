# Graph Report - .  (2026-08-14)

## Corpus Check
- 154 files · ~169,197 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 841 nodes · 1541 edges · 49 communities (46 shown, 3 thin omitted)
- Extraction: 96% EXTRACTED · 4% INFERRED · 0% AMBIGUOUS · INFERRED: 67 edges (avg confidence: 0.72)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Batch File Generator|Batch File Generator]]
- [[_COMMUNITY_Angular App Shell & Auth|Angular App Shell & Auth]]
- [[_COMMUNITY_BOR Repository & Envelope|BOR Repository & Envelope]]
- [[_COMMUNITY_UI Design Concepts|UI Design Concepts]]
- [[_COMMUNITY_Angular Build Config|Angular Build Config]]
- [[_COMMUNITY_Architecture Docs & Concepts|Architecture Docs & Concepts]]
- [[_COMMUNITY_Backend Dependencies|Backend Dependencies]]
- [[_COMMUNITY_Frontend Dependencies|Frontend Dependencies]]
- [[_COMMUNITY_Frontend API Models|Frontend API Models]]
- [[_COMMUNITY_Angular Workspace Config|Angular Workspace Config]]
- [[_COMMUNITY_Contract & OpenAPI Platform|Contract & OpenAPI Platform]]
- [[_COMMUNITY_Frontend Formatting Utils|Frontend Formatting Utils]]
- [[_COMMUNITY_Batch Ingestion Runner|Batch Ingestion Runner]]
- [[_COMMUNITY_Backend jsconfig|Backend jsconfig]]
- [[_COMMUNITY_Bootstrap & Shutdown|Bootstrap & Shutdown]]
- [[_COMMUNITY_Money Value Object|Money Value Object]]
- [[_COMMUNITY_Batch Metrics|Batch Metrics]]
- [[_COMMUNITY_HTTP App Wiring|HTTP App Wiring]]
- [[_COMMUNITY_Alerting & Ingestion Repo|Alerting & Ingestion Repo]]
- [[_COMMUNITY_BFF Auth & Session|BFF Auth & Session]]
- [[_COMMUNITY_Dashboard Charts|Dashboard Charts]]
- [[_COMMUNITY_Backend npm Scripts|Backend npm Scripts]]
- [[_COMMUNITY_Startup Banner & Migrate|Startup Banner & Migrate]]
- [[_COMMUNITY_FIFO & Valuation Engines|FIFO & Valuation Engines]]
- [[_COMMUNITY_Docker Compose Stack|Docker Compose Stack]]
- [[_COMMUNITY_Dashboard Page & Freshness|Dashboard Page & Freshness]]
- [[_COMMUNITY_Health Checks & DB|Health Checks & DB]]
- [[_COMMUNITY_Config Loading & Schema|Config Loading & Schema]]
- [[_COMMUNITY_Money Formatting|Money Formatting]]
- [[_COMMUNITY_Portgate API Service|Portgate API Service]]
- [[_COMMUNITY_Schema Smoke Tests|Schema Smoke Tests]]
- [[_COMMUNITY_Holdings Grid|Holdings Grid]]
- [[_COMMUNITY_Rate Limiter|Rate Limiter]]
- [[_COMMUNITY_Validation Unit Tests|Validation Unit Tests]]
- [[_COMMUNITY_Backend Package Metadata|Backend Package Metadata]]
- [[_COMMUNITY_Backend Dev Dependencies|Backend Dev Dependencies]]
- [[_COMMUNITY_Batch Idempotency Tests|Batch Idempotency Tests]]
- [[_COMMUNITY_API Integration Tests|API Integration Tests]]
- [[_COMMUNITY_Movers Panel|Movers Panel]]
- [[_COMMUNITY_Contract Sync Script|Contract Sync Script]]
- [[_COMMUNITY_ESLint Config|ESLint Config]]
- [[_COMMUNITY_Allocation Builder|Allocation Builder]]
- [[_COMMUNITY_Frontend Docker Entrypoint|Frontend Docker Entrypoint]]
- [[_COMMUNITY_Grafana Dashboard|Grafana Dashboard]]

## God Nodes (most connected - your core abstractions)
1. `Money` - 30 edges
2. `config` - 23 edges
3. `createApp()` - 19 edges
4. `BRD — Customer Portfolio Holdings Dashboard R1` - 19 edges
5. `childLogger()` - 18 edges
6. `HLD — Customer Portfolio Holdings Dashboard R1` - 17 edges
7. `getPool()` - 16 edges
8. `PortGate R1 - Wealth Portfolio Dashboard (Desktop HTML)` - 16 edges
9. `compilerOptions` - 15 edges
10. `scripts` - 14 edges

## Surprising Connections (you probably didn't know these)
- `PortGate R1 - Wealth Portfolio Dashboard (Desktop HTML)` --references--> `Portfolio Dashboard Desktop Screen`  [INFERRED]
  C:/000 - PROMPT ENGINEERING/Materials/demonstrations/casestudy/specifications/UIUX/stitch_portgate_r1_dashboard_design/portfolio_dashboard_desktop/code.html → C:/000 - PROMPT ENGINEERING/Materials/demonstrations/casestudy/specifications/UIUX/stitch_portgate_r1_dashboard_design/portfolio_dashboard_desktop/screen.png
- `Session Expiry Warning Modal Screen` --implements--> `Session Expiry Warning Modal (HTML)`  [INFERRED]
  C:/000 - PROMPT ENGINEERING/Materials/demonstrations/casestudy/specifications/UIUX/stitch_portgate_r1_dashboard_design/session_expiry_warning_modal/screen.png → C:/000 - PROMPT ENGINEERING/Materials/demonstrations/casestudy/specifications/UIUX/stitch_portgate_r1_dashboard_design/session_expiry_warning_modal/code.html
- `Login / Session Expired State Screen` --references--> `PortGate R1 Product`  [INFERRED]
  C:/000 - PROMPT ENGINEERING/Materials/demonstrations/casestudy/specifications/UIUX/stitch_portgate_r1_dashboard_design/login_session_expired_state/screen.png → C:/000 - PROMPT ENGINEERING/Materials/demonstrations/casestudy/specifications/UIUX/stitch_portgate_r1_dashboard_design/portfolio_dashboard_desktop/code.html
- `Session Expiry / Login State` --conceptually_related_to--> `Wealth Portfolio Dashboard`  [INFERRED]
  C:/000 - PROMPT ENGINEERING/Materials/demonstrations/casestudy/specifications/UIUX/stitch_portgate_r1_dashboard_design/login_session_expired_state/screen.png → C:/000 - PROMPT ENGINEERING/Materials/demonstrations/casestudy/specifications/UIUX/stitch_portgate_r1_dashboard_design/portfolio_dashboard_desktop/code.html
- `Portfolio Dashboard Mobile View Screen` --implements--> `PortGate R1 Design System`  [INFERRED]
  C:/000 - PROMPT ENGINEERING/Materials/demonstrations/casestudy/specifications/UIUX/stitch_portgate_r1_dashboard_design/portfolio_dashboard_mobile_view/screen.png → C:/000 - PROMPT ENGINEERING/Materials/demonstrations/casestudy/specifications/UIUX/stitch_portgate_r1_dashboard_design/portgate_r1/DESIGN.md

## Import Cycles
- None detected.

## Communities (49 total, 3 thin omitted)

### Community 0 - "Batch File Generator"
Cohesion: 0.06
Nodes (56): accountCount, accounts, args, BROKEN_RULES, businessDates, caExcludedIsins, caExclusionCount, dayCount (+48 more)

### Community 1 - "Angular App Shell & Auth"
Cohesion: 0.07
Nodes (18): AppComponent, appConfig, routes, authGuard(), loginGuard(), AuthService, ACTIVITY_EVENTS, IdleTimerService (+10 more)

### Community 2 - "BOR Repository & Envelope"
Cohesion: 0.06
Nodes (16): buildMeta(), envelope(), toOffsetIso(), AppError, BatchError, InvalidCredentialsError, InvalidDateRangeError, NoDataLoadedError (+8 more)

### Community 3 - "UI Design Concepts"
Cohesion: 0.08
Nodes (42): Security Detail Modal FIFO View (HTML), Session Expiry Warning Modal (HTML), Amber Warning Banner (Stale Market Data), Asset Allocation (Mobile Insights), Session Countdown Timer (SVG + JS), PortGate R1 Design System Color Tokens, FIFO Lot-wise Table Component, Holdings Grid Component (+34 more)

### Community 4 - "Angular Build Config"
Cohesion: 0.07
Nodes (35): build, extract-i18n, serve, test, builder, configurations, defaultConfiguration, options (+27 more)

### Community 5 - "Architecture Docs & Concepts"
Cohesion: 0.15
Nodes (27): OpenAPI Contract (backend/src/contracts/openapi.yaml), BRD — Customer Portfolio Holdings Dashboard R1, CLAUDE.md — Graphify Instructions, Daily Batch Pipeline, Backend-for-Frontend Module (ADR-02), Positions / Book-of-Record Service, Compute-on-Write (ADR-04), Contract-First API (ADR-03) (+19 more)

### Community 6 - "Backend Dependencies"
Cohesion: 0.07
Nodes (30): dependencies, argon2, chalk, connect-pg-simple, csv-parse, csv-stringify, decimal.js, dotenv (+22 more)

### Community 7 - "Frontend Dependencies"
Cohesion: 0.07
Nodes (28): dependencies, @angular/animations, @angular/cdk, @angular/common, @angular/compiler, @angular/core, @angular/forms, @angular/platform-browser (+20 more)

### Community 8 - "Frontend API Models"
Cohesion: 0.12
Nodes (21): AllocationSlice, DashboardData, Envelope, ERROR_CODES, FifoLot, HoldingDetail, HoldingGroup, HoldingsData (+13 more)

### Community 9 - "Angular Workspace Config"
Cohesion: 0.07
Nodes (27): cli, analytics, packageManager, prefix, projectType, root, schematics, sourceRoot (+19 more)

### Community 10 - "Contract & OpenAPI Platform"
Cohesion: 0.12
Nodes (16): IGNORED_PREFIXES, log, contractViolations, CONTRACT_PATH, createDocsRouter(), loadContract(), log, EXEMPT_PREFIXES (+8 more)

### Community 11 - "Frontend Formatting Utils"
Cohesion: 0.18
Nodes (18): asOfDate(), Direction, directionArrow(), directionOf(), groupDecimalString(), groupIndianDigits(), inrFormat(), MONTHS (+10 more)

### Community 12 - "Batch Ingestion Runner"
Cohesion: 0.16
Nodes (14): executeOnce(), acquire(), log, moveFiles(), run(), toIso(), isPositiveDecimal(), toDate() (+6 more)

### Community 13 - "Backend jsconfig"
Cohesion: 0.10
Nodes (20): //2, //3, compilerOptions, allowJs, allowSyntheticDefaultImports, checkJs, esModuleInterop, forceConsistentCasingInFileNames (+12 more)

### Community 14 - "Bootstrap & Shutdown"
Cohesion: 0.18
Nodes (15): log, startService(), hooks, installShutdownHandlers(), log, onShutdown(), registerHttpServer(), resetShutdownHooks() (+7 more)

### Community 16 - "Batch Metrics"
Cohesion: 0.12
Nodes (15): batchFailedRunsGauge, batchLastDurationGauge, batchLastRowsGauge, batchLastRunGauge, cache, dataFreshnessGauge, dataQualityFindings, log (+7 more)

### Community 17 - "HTTP App Wiring"
Cohesion: 0.24
Nodes (14): createApp(), securityHeaders(), createBffRouter(), createBorRouter(), contractErrorHandler(), createContractValidator(), createHealthRouter(), createMetricsRouter() (+6 more)

### Community 18 - "Alerting & Ingestion Repo"
Cohesion: 0.15
Nodes (6): alertDataQuality(), alertFailure(), getTransporter(), log, send(), summariseFindings()

### Community 19 - "BFF Auth & Session"
Cohesion: 0.21
Nodes (11): audit(), createAuthRouter(), log, requireSession(), EXPORT_COLUMNS, log, createSessionMiddleware(), log (+3 more)

### Community 20 - "Dashboard Charts"
Cohesion: 0.23
Nodes (7): AllocationData, AssetAllocationChartComponent, PALETTE, InsightColumnComponent, SectorAllocationChartComponent, EmptyStateComponent, InrPipe

### Community 21 - "Backend npm Scripts"
Cohesion: 0.14
Nodes (14): scripts, batch, contract:check, contract:sync, dev, gen:data, gen:files, lint (+6 more)

### Community 22 - "Startup Banner & Migrate"
Cohesion: 0.24
Nodes (12): ENV_STYLE, flag(), frameLine(), printBanner(), renderBanner(), renderFiglet(), row(), section() (+4 more)

### Community 23 - "FIFO & Valuation Engines"
Cohesion: 0.26
Nodes (9): byPerformanceDesc(), select(), buildLots(), byDateThenLine(), deriveAverageCost(), computeTotals(), computeWeights(), valueHolding() (+1 more)

### Community 24 - "Docker Compose Stack"
Cohesion: 0.23
Nodes (14): Backend Service, Batch Service, Batch Scheduler Service, Frontend Service (NGINX+Angular), Grafana Service, Mailpit Service, Migrate Service, OTEL Collector Service (+6 more)

### Community 25 - "Dashboard Page & Freshness"
Cohesion: 0.19
Nodes (7): Freshness, PortfolioSummary, SummaryBandComponent, TrendChartComponent, DashboardPageComponent, StaleBannerComponent, AsOfDatePipe

### Community 26 - "Health Checks & DB"
Cohesion: 0.21
Nodes (7): log, readinessChecks, registerReadinessCheck(), log, OID, ping(), registerDatabaseReadiness()

### Community 27 - "Config Loading & Schema"
Cohesion: 0.27
Nodes (9): buildConfig(), ConfigError, deepFreeze(), describeDatabaseUrl(), HERE, loadConfig(), resolveFromRoot(), crossFieldIssues() (+1 more)

### Community 28 - "Money Formatting"
Cohesion: 0.38
Nodes (7): inrFormat(), nullDash(), signedPercent(), MoneyTypeError, ONE_HUNDRED, sum(), ZERO

### Community 29 - "Portgate API Service"
Cohesion: 0.32
Nodes (4): DashboardResponse, HoldingDetailResponse, SessionResponse, PortGateApiService

### Community 30 - "Schema Smoke Tests"
Cohesion: 0.20
Nodes (10): actualIndexes, actualTables, EXPECTED_INDEXES, EXPECTED_TABLES, expectRejection(), missingIndexes, missingTables, pool (+2 more)

### Community 31 - "Holdings Grid"
Cohesion: 0.25
Nodes (7): AssetClass, HoldingRow, Money, ASSET_CLASS_LABEL, GridRow, HoldingsGridComponent, QuantityPipe

### Community 32 - "Rate Limiter"
Cohesion: 0.20
Nodes (4): SlidingWindowCounter, counter, evicted, results

### Community 33 - "Validation Unit Tests"
Cohesion: 0.27
Nodes (8): buildFile(), computeControlTotal(), expectFinding(), findingsFor(), KNOWN_ACCOUNTS, KNOWN_ISINS, NOW, validHoldings()

### Community 34 - "Backend Package Metadata"
Cohesion: 0.22
Nodes (8): description, engines, node, main, name, private, type, version

### Community 35 - "Backend Dev Dependencies"
Cohesion: 0.22
Nodes (9): devDependencies, eslint, @eslint/js, globals, pino-pretty, @types/express, @types/node, typescript (+1 more)

### Community 36 - "Batch Idempotency Tests"
Cohesion: 0.31
Nodes (6): BACKEND, generateBrokenFiles(), generateGoodFiles(), HERE, run(), runBatch()

### Community 37 - "API Integration Tests"
Cohesion: 0.25
Nodes (4): call(), ENVELOPE_ENDPOINTS, ROOT, SecurityDetailModalComponent

### Community 38 - "Movers Panel"
Cohesion: 0.32
Nodes (4): Mover, MoversPanel, MoversPanelComponent, ValueWithSignComponent

### Community 39 - "Contract Sync Script"
Cohesion: 0.33
Nodes (4): APP_ROOT, HERE, SOURCE, TARGET

### Community 41 - "ESLint Config"
Cohesion: 0.50
Nodes (3): BATCH_ONLY, MONEY_PATHS, SERVING_PATHS

### Community 42 - "Allocation Builder"
Cohesion: 0.83
Nodes (3): buildSlices(), byAssetClass(), bySector()

## Knowledge Gaps
- **274 isolated node(s):** `MONEY_PATHS`, `SERVING_PATHS`, `BATCH_ONLY`, `//`, `//2` (+269 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `createSessionMiddleware()` connect `BFF Auth & Session` to `HTTP App Wiring`, `Portgate API Service`?**
  _High betweenness centrality (0.165) - this node is a cross-community bridge._
- **Why does `PortGateApiService` connect `Portgate API Service` to `Frontend API Models`, `Dashboard Page & Freshness`?**
  _High betweenness centrality (0.117) - this node is a cross-community bridge._
- **Why does `getPool()` connect `BFF Auth & Session` to `Batch File Generator`, `BOR Repository & Envelope`, `Batch Ingestion Runner`, `Batch Metrics`, `Startup Banner & Migrate`, `Health Checks & DB`, `Schema Smoke Tests`?**
  _High betweenness centrality (0.101) - this node is a cross-community bridge._
- **Are the 2 inferred relationships involving `BRD — Customer Portfolio Holdings Dashboard R1` (e.g. with `Implementation Plan — PortGate R1` and `UIUX Login Session Expired State (HTML mockup)`) actually correct?**
  _`BRD — Customer Portfolio Holdings Dashboard R1` has 2 INFERRED edges - model-reasoned connections that need verification._
- **What connects `MONEY_PATHS`, `SERVING_PATHS`, `BATCH_ONLY` to the rest of the system?**
  _274 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Batch File Generator` be split into smaller, more focused modules?**
  _Cohesion score 0.05961538461538462 - nodes in this community are weakly interconnected._
- **Should `Angular App Shell & Auth` be split into smaller, more focused modules?**
  _Cohesion score 0.06509803921568627 - nodes in this community are weakly interconnected._