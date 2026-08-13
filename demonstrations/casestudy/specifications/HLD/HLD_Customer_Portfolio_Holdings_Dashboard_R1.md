# High Level Design Document
## Customer Portfolio Holdings Dashboard — Release 1 (MVP)

---

## 1. Document Control

| Field | Detail |
|---|---|
| Document Title | HLD — Customer Portfolio Holdings Dashboard |
| Release | R1 (MVP / Pilot) |
| Version | 1.0 (Draft for Review) |
| Author | Ramkumar, Technical Architect |
| Date | 13-Aug-2026 |
| Status | Draft — Pending Review |
| Source Document | BRD — Customer Portfolio Holdings Dashboard R1, v1.0, 12-Aug-2026 |
| Approver | Business Owner / Product Head; Delivery Lead |
| Distribution | Business Owner, Product, Delivery Team, Operations |

### 1.1 Purpose and Level of Detail

This document translates the approved BRD into an architecture that can be built, deployed and tested. It is deliberately bounded to **high-level design**:

**In scope of this document** — architecture style, logical decomposition and component responsibilities, data architecture and storage type, integration style, batch and orchestration model, security posture, deployment topology, packaging and release model, test strategy, and the architecture decisions and risks arising.

**Explicitly out of scope of this document** — API endpoint paths and verbs, request and response contracts or payload schemas, database tables, columns, keys, indexes or entity relationships, class and sequence design, framework and library selection, and infrastructure sizing. These are the responsibility of the engineering team at Low Level Design.

### 1.2 Version History

| Version | Date | Author | Change Summary |
|---|---|---|---|
| 0.1 | 13-Aug-2026 | Ramkumar | Architecture option analysis |
| 1.0 | 13-Aug-2026 | Ramkumar | Consolidated draft following decision review |

---

## 2. Context and Architecture Drivers

### 2.1 What Is Being Built

R1 is a **greenfield, two-layer build**. No back-end service, positions store, security master or customer-facing view exists today (BRD Section 6). The release delivers a file-fed **Positions / Book-of-Record (BoR) service** and a **responsive web dashboard** that consumes it, operating exclusively on **synthetic data** for a pilot population under 50 users.

### 2.2 Drivers That Shaped This Architecture

The following BRD constraints did the most to determine design choices. Each is traced to the decision it drove.

| Driver | BRD Ref | Architectural consequence |
|---|---|---|
| Time-boxed MVP; must be demonstrable | BO-04, SU-01 | Modular monolith over microservices (ADR-01) |
| Data is immutable for a full business day | DR-14, DR-15, DR-16 | Compute-on-write; the batch produces answers, the API serves them (ADR-04) |
| No ongoing transaction capture | DR-13 | FIFO lots are a derived artefact, rebuilt each run, not a mutable ledger (ADR-05) |
| Synthetic data only | DR-05, AS-05 | Relaxed authentication, no masking, no export audit — all gated (Section 9) |
| API contract must survive a back-office swap and a mobile client | DR-02, RSK-07, OOS-06 | Contract-first API specification; stable read contract (ADR-03) |
| On-premise India, single data centre | SC-08, NFR-15, NFR-16 | Single-node containerised deployment; no HA/DR (Section 11) |
| Dashboard must never present stale data silently | FR-35, SU-03 | Freshness state is a first-class part of every response (Section 8) |

### 2.3 What This Architecture Deliberately Does Not Optimise For

Naming non-goals prevents them being read as oversights: high availability and disaster recovery, horizontal scale beyond pilot volumes, real-time or intraday data, multi-region or multi-jurisdiction operation, and production-grade data protection controls. Each is either excluded by the BRD or gated in Section 15.

---

## 3. Architecture Style

### 3.1 Decision

**A modular monolith with an explicit batch/serving split, exposed over synchronous REST.**

Three characteristics define it:

1. **One codebase, enforced internal module boundaries.** Ingestion, book-of-record, valuation, BFF and API modules are separated by interface, not by network. Cross-module access is through declared interfaces only.
2. **Two runtime modes from that codebase.** A long-running **serving** process and an externally scheduled **batch** process. They share domain logic; they do not share a process.
3. **Synchronous REST/JSON** between the browser and the back end.

### 3.2 Rationale

The workload has a natural seam that is *not* the seam microservices would cut. Everything expensive — file ingestion, FIFO lot reconstruction, valuation, aggregation, snapshot persistence — happens once per day in a batch window. Everything the customer touches is a read of data that will not change until tomorrow. Splitting along **batch versus serving** matches how the system actually behaves; splitting into per-domain services would add network hops, distributed failure modes and deployment overhead in exchange for independence that a 50-user pilot cannot use.

The modular monolith preserves the decomposition option. Module boundaries drawn now become service boundaries later; promoting a module to a service in R2 is a packaging change, not a redesign.

### 3.3 Deviation from BRD SC-06

BRD SC-06 states *"Custom microservices, built in-house."* This design deviates. See **ADR-01** for the full rationale, impact assessment and migration path. The deviation is functional-neutral — every requirement in BRD Section 11 is met identically — and requires business owner acknowledgement rather than re-approval of scope.

### 3.4 Front End Style

**Single Page Application with a Backend-for-Frontend module.** The SPA is a static bundle served from the edge. The BFF exists as a **module inside the monolith**, not as a separate deployable.

The BFF earns its place by owning three things the core BoR API should not: session state and the 5-minute idle timeout (NFR-08), authentication handling, and CSV export assembly (FR-28…FR-30). This keeps the BoR read API generic and client-agnostic, which is exactly what DR-02 and RSK-07 demand of it.

It is a module rather than a deployable because, in R1, it fronts a single back end. A separate BFF process would add a network hop on the critical path of NFR-01, a second artefact and runtime to operate, and duplicated mapping logic — for no fan-out benefit. Extraction remains available in R2 if native mobile needs a differently-shaped client contract. See **ADR-02**.

---

## 4. Logical View

### 4.1 System Context

```mermaid
flowchart LR
    C([Retail investor]) -->|HTTPS| S[Portfolio Holdings System]
    O([Operations]) -->|Files, security master| S
    S -->|Failure alerts| O
    F[/Daily SOD holdings file/] --> S
    H[/One-time historical<br/>transaction file/] --> S
    P[/Previous close price file/] --> S

    style S fill:#e8f0fe
```

### 4.2 Container View

```mermaid
flowchart TD
    B([Browser]) -->|HTTPS| RP[Reverse proxy<br/>TLS termination, static hosting]
    RP -->|Serves| SPA[SPA bundle<br/>separate image]
    RP -->|Proxies API calls| APP[Application container<br/>serving mode]

    CR([OS cron]) -->|Daily invocation| BAT[Batch container<br/>batch mode]
    CR -->|Watchdog check| BAT

    APP -->|Reads| DB[(Relational database<br/>container + host volume)]
    BAT -->|Writes| DB
    BAT -->|Reads| FS[/Host filesystem<br/>inbound files + archive/]
    BAT -->|SMTP alert| OPS([Operations mailbox])

    MIG[Migration one-shot<br/>runs before app and batch] -->|Schema| DB

    style APP fill:#e8f0fe
    style BAT fill:#e8f0fe
    style DB fill:#e6f4ea
```

Four long-lived containers — reverse proxy, SPA, application, database — plus two invoked containers: batch (scheduled) and migration (deploy-time). All are independently placeable; in R1 they are co-located on a single VM.

---

## 5. Component Responsibilities

### 5.1 Back End Modules

| Module | Responsibility | Runs in |
|---|---|---|
| **Ingestion** | Reads inbound files; validates structure, record counts and control totals (DR-03); rejects on failure without loading (DR-04); archives raw files; records rejects to the data quality log (DR-12) | Batch |
| **Security master** | Holds the static ISIN-keyed reference set — name, symbol, asset class, sector (DR-06…DR-09); supplies attributes the depository file does not carry | Both |
| **FIFO lot engine** | Rebuilds the complete lot set from the historical transaction file each run; applies corporate-action exclusions (DR-11); derives average cost and invested amount (BR-01…BR-03) | Batch |
| **Valuation engine** | Applies previous-close prices; computes current value, unrealised P&L, portfolio weight (BR-08…BR-11); handles missing prices (BR-12) | Batch |
| **Aggregation** | Pre-computes asset-class and sector allocation, and top/bottom 5 by unrealised P&L % (BR-14…BR-17) | Batch |
| **Snapshot** | Persists one portfolio valuation record per As-Of date (DR-19); replaces rather than appends on re-run | Batch |
| **Freshness** | Owns the As-Of date and the current/stale determination consumed by every read (DR-16, DR-17, FR-33) | Both |
| **BoR read API** | Serves persisted holdings, lots, valuations, aggregates and snapshots. No calculation | Serving |
| **BFF** | Session and idle timeout, authentication, CSV assembly, response shaping for the SPA | Serving |
| **Alerting** | Emits SMTP alerts on ingestion failure; supports the external watchdog (FR-34) | Batch |

### 5.2 The Batch/Serving Contract

The batch writes derived state; the serving process only reads it. **No calculation of a displayed figure happens on the request path.** This is the single most consequential rule in the design and is what makes NFR-01 a retrieval problem rather than a computation problem.

### 5.3 Front End Components

Summary band (FR-01…FR-05), holdings grid grouped by asset class (FR-07…FR-12), security detail modal with lot-wise FIFO breakdown (FR-13…FR-17), free-text search (FR-19, FR-20), four visualisations (FR-22…FR-27), CSV export trigger (FR-28…FR-30), and a stale-data banner rendered from the freshness state (FR-33).

---

## 6. Data Architecture

### 6.1 Database Type

**A single relational database instance.**

Chosen because the domain is inherently relational and set-oriented: holdings roll up to portfolios, lots roll up to holdings, securities join to a master on ISIN, and every aggregate in Section 11 of the BRD is a grouped sum. Referential integrity between lots, holdings and the security master is a correctness requirement for FIFO, not a convenience. Transactional load-or-reject semantics (DR-04) require ACID guarantees. The volumes — 200 holdings per customer, under 50 users — are trivially within reach of any relational engine, so no scale argument favours an alternative.

A document store was rejected because the access patterns are aggregate-heavy across entities rather than document-oriented. A separate time-series store for snapshots was rejected as disproportionate: one row per portfolio per day is not a time-series workload.

### 6.2 Logical Data Domains

| Domain | Nature | Lifecycle |
|---|---|---|
| Security master | Reference | Manually maintained; overwritten in place |
| Historical transactions | Source of record | Loaded once; immutable thereafter |
| FIFO lots | **Derived** | Rebuilt in full on every batch run |
| Positions and quantities | Source-fed | Replaced daily from the SOD file |
| Valuation and aggregates | **Derived** | Recomputed and replaced daily |
| Valuation snapshots | **Accumulating** | One record per As-Of date; append-and-grow |
| Data quality log | Operational | Regenerated per run |

Snapshots are the only store that grows without bound. All other operational data is replaced daily. At one record per portfolio per day this growth is immaterial for R1, but the differing lifecycle within a single schema is noted for R2 capacity planning.

### 6.3 Lots as a Derived Artefact

Because R1 has no ongoing transaction capture (DR-13), the lot set derives from exactly one immutable input and never changes during the release. Lots are therefore **rebuilt from source on every batch run** rather than mutated in place.

This makes batch re-runs naturally idempotent, gives Operations a genuine recovery path in BRD flow 9.1, and means a corrected historical file plus a re-run fully remediates RSK-04. The system of record is the historical file itself, which is retained and archived accordingly.

**This choice does not survive R2.** Once ongoing transaction capture exists, full rebuild from genesis stops being either correct or affordable, and the design must move to immutable lots with append-only adjustment events. Recorded as a planned architectural sunset in Section 16 and as **ADR-05**.

### 6.4 Data Isolation

Single schema with a customer identifier carried on every customer-scoped entity; isolation enforced in the application layer. Adequate for synthetic data. It means a single omitted filter predicate could expose one customer's portfolio to another, which is unacceptable against real data — carried as **GATE-07**.

### 6.5 Security Master Change Handling

The master is overwritten on update, not versioned by effective date. Consequence: historical snapshots are interpreted through today's classification, so a sector reclassification retroactively changes past allocation views. Acceptable at pilot scale; noted so it is not later mistaken for a defect.

### 6.6 File Retention

Raw inbound files are retained on the host filesystem indefinitely for R1, alongside the data quality log. Retention gives reproducibility — any As-Of date can be rebuilt from its source file — and is a prerequisite for the rebuild model in 6.3. A retention and purge policy becomes mandatory under DPDP before real data (GATE-04).

---

## 7. Integration and Interface Design

### 7.1 Interface Style

**Synchronous REST over JSON**, served over TLS. No asynchronous or event-driven interface exists between browser and back end, and none is warranted: the data changes once per day, so there is nothing to push.

### 7.2 Contract-First Specification

The API specification is authored **before** implementation and is the authoritative definition of the contract. This is the mechanism by which DR-02 is satisfied — the file feed must be replaceable by a production broking back-office without downstream change — and by which RSK-07 is addressed, since Phase 2 native mobile must consume the same contract.

The contract is designed to be **source-agnostic**: it exposes holdings, lots, valuations and freshness state, and reveals nothing about files, ingestion or batch scheduling. A production back-office replacing the file feed changes the ingestion module only.

### 7.3 Contract Verification — Residual Gap

Contract conformance is verified at **design review only**. No automated contract test gates the build. Combined with independent SPA versioning (Section 13) and manual deployment, the control against client/server drift is human discipline. Carried as **RSK-11**; automated contract testing is recommended for R2.

### 7.4 External Interfaces

| Interface | Direction | Mode |
|---|---|---|
| Daily SOD holdings file | Inbound | File drop to host filesystem, batch-consumed |
| One-time historical transaction file | Inbound | File drop, single load |
| Previous close price file | Inbound | File drop, batch-consumed |
| Security master | Inbound | Manual operational maintenance |
| Operations alerts | Outbound | SMTP |

---

## 8. Batch, Scheduling and Freshness

### 8.1 Batch Execution Model

The batch is the **same codebase** as the serving application, built as a **separate image**, and invoked as a **separate process** by an external scheduler. It does not share a process with the serving path, so batch resource consumption and batch failure cannot degrade or halt the dashboard — which is precisely what FR-32 and FR-36 require.

**Scheduler: OS cron.** Proportionate to one job per day. It provides no retry, no dependency chaining and no run history; Operations re-run in BRD flow 9.1 is a documented shell invocation. An enterprise scheduler is an R2 candidate.

**Scheduling constraint:** the batch must be scheduled outside the pilot service window (09:00–18:00 IST, weekdays). In R1 the batch and serving containers are co-located on one VM and therefore share CPU, memory and disk. Separating the window is what keeps that co-location safe. This is a constraint on operations, not an assumption.

### 8.2 Daily Sequence

```mermaid
flowchart TD
    A([Cron trigger]) --> B{Files present?}
    B -- No --> S[Retain previous load]
    B -- Yes --> C{Validation passes?}
    C -- No --> S
    C -- Yes --> D[Rebuild FIFO lots from history]
    D --> E[Load positions from SOD file]
    E --> F[Value at previous close]
    F --> G[Compute aggregates and top/bottom 5]
    G --> H[Replace snapshot for As-Of date]
    H --> I[Publish As-Of as current]
    S --> T[Freshness state = stale]
    T --> U[SMTP alert to Operations]
    I --> V([Complete])
    U --> V

    W([Watchdog, post-cutoff]) --> X{Successful run<br/>recorded today?}
    X -- No --> U
    X -- Yes --> V
```

### 8.3 Idempotency

A re-run for a given As-Of date must **replace** that date's derived state, never append. Snapshot append-on-rerun would silently double-count the portfolio value trend (FR-24) — a defect invisible to inspection. This is a named test scenario in Section 14.

### 8.4 Freshness as First-Class State

The As-Of date and a current/stale flag are produced by the batch and returned with every read. The SPA renders the banner from that state rather than inferring staleness itself. This makes FR-35 — stale data never displayed silently — a property of the data contract rather than a UI behaviour that could be missed.

### 8.5 Operations Alerting

Two independent mechanisms, because they fail differently:

1. **Application SMTP alert** on validation failure or missing file — covers the case where the batch runs and detects a problem.
2. **External watchdog** at a defined cut-off time, checking whether a successful run was recorded — covers the case where the batch *never ran at all*: cron did not fire, the container failed to start, or the host was down.

Mechanism 1 alone would be silent in exactly the scenario BRD flow 9.1 identifies as a branch — file non-arrival with no successful run. Mechanism 2 closes it.

---

## 9. Security Architecture

### 9.1 R1 Posture

| Control | R1 position | BRD ref |
|---|---|---|
| Authentication | Username and password only | NFR-07 |
| Session | 5-minute idle timeout, owned by the BFF module | NFR-08 |
| Data masking | None | NFR-09 |
| Transport | TLS terminated at the reverse proxy | NFR-10 |
| Write capability | None — the system is read-only end to end | NFR-11 |
| Audit | Login and logout events only | NFR-13 |
| Isolation | Application-layer filtering on customer identifier | Section 6.4 |
| Credentials | Environment files per environment, secrets inline | Section 13 |

### 9.2 Why This Is Acceptable and Where It Stops

Every relaxation above is justified solely by the synthetic-data constraint (DR-05, AS-05) and the closed pilot group. The architecture contains **no personal data and no production credentials**, so the residual risk of each relaxation is bounded by the value of the data, which is nil.

That justification collapses entirely the moment real data is introduced. Section 15 lists the gates. Two are added by this design beyond the BRD's original five.

### 9.3 Read-Only Enforcement

No state-mutating endpoint is exposed to the customer channel. Batch execution is invoked by the scheduler at the host level, not through the application, so operational control does not create a write path into a read-only system. This is a deliberate rejection of an admin-trigger endpoint.

---

## 10. Deployment Architecture

### 10.1 Environment

**On-premise, India-located data centre. No public cloud.** Satisfies SC-08, NFR-15, NFR-16 and CR-03 without qualification. No component, service or dependency of this architecture resides outside the organisation's own network — including the container registry.

### 10.2 Runtime Model

**Containers on virtual machines, orchestrated with Docker Compose.** Containers give reproducible builds and environment parity; Compose is proportionate to six containers and two environments. Kubernetes was rejected as disproportionate for pilot scale and for the learning curve it would impose on a time-boxed delivery.

### 10.3 Topology

**Container-per-concern, co-located on a single VM in R1, individually relocatable.**

| Container | Role | Lifetime |
|---|---|---|
| Reverse proxy | TLS termination, static hosting, API proxying | Long-running |
| SPA | Static bundle | Long-running |
| Application | Serving mode — API and BFF | Long-running |
| Batch | Batch mode | Invoked daily |
| Database | Relational store, host-mounted volume | Long-running |
| Migration | Schema migration | Invoked at deploy |

Co-location keeps R1 to one VM. Because each concern is already its own container, moving any of them to a separate VM later requires configuration change only.

**Two constraints make relocatability real rather than notional:**

1. **No hardcoded localhost.** All inter-container addressing is configuration-driven. Without this, "relocatable" is a claim that cannot be cashed.
2. **Database persistence on a host-mounted volume**, with a documented backup job. A container-resident database on an anonymous volume is one careless teardown away from losing the entire book of record.

### 10.4 Environments

**Two: Dev and UAT.** Dev absorbs churn. UAT is frozen, demo-ready and holds its own data set.

Two environments are the minimum consistent with SU-01, SU-02 and SU-03. Business owner acceptance requires an instance not being redeployed underneath it, and demonstrating the stale-data flow requires deliberately breaking ingestion — which cannot be done on the same instance a business owner is accepting against. Because both environments are the same Compose stack with a different environment file, the second environment costs configuration, not engineering.

### 10.5 Edge

A reverse proxy serves the SPA bundle, terminates TLS and proxies API traffic, giving a single controlled ingress. No load balancer; there is one application instance.

---

## 11. Availability and Resilience Posture

This section exists to state non-goals explicitly. **The BRD records a 99.9% availability target (NFR-12) that this architecture does not meet and is not designed to meet.**

| Property | R1 position |
|---|---|
| Redundancy | None. Single VM, single application instance, single database instance |
| Failover | None |
| Disaster recovery | None. No secondary site, no replication |
| RPO / RTO | Not committed. Recovery is restore-from-backup, duration undefined |
| Backup | Database volume and raw file archive, scheduled; restore procedure documented |
| Realistic availability | Business hours, weekdays, best effort |

RSK-01 in the BRD is closed by this design **as a constraint, not as a solution**: 99.9% is unachievable on a single on-premise data centre without HA and DR infrastructure, neither of which is in R1 scope or budget. The architect's recommendation remains renegotiation to a business-hours target. The business owner has elected to retain 99.9% as a stated target; this section records that the architecture does not deliver it, so the position is visible rather than assumed.

Mitigating context: data is start-of-day and static for the business day, the pilot population is under 50 users, and the data is synthetic. An outage has no financial or regulatory consequence in R1.

---

## 12. Observability and Operations

| Concern | R1 approach |
|---|---|
| Application logging | Structured logs to container stdout, collected by the container runtime |
| Batch run outcome | Success/failure and As-Of date recorded to the database — this is what the watchdog checks |
| Data quality | Rejected records and excluded securities written to the data quality log (DR-12) and reported to Operations |
| Alerting | SMTP on ingestion failure, plus watchdog on non-execution (Section 8.5) |
| Audit | Login and logout only (NFR-13); export and ingestion audit deferred to R2 |
| Metrics and dashboards | None in R1 |

**Operational runbook items** that must exist at go-live: batch re-run for a given As-Of date, database backup and restore, security master update, environment file rotation, and rollback to a previous image tag.

The data quality log is **regenerated per run**, not accumulated. Operations must understand it as a current-state snapshot rather than a ledger.

---

## 13. Packaging, Build and Release

### 13.1 Releasable Units

Three images, built from source, plus one invoked image:

| Image | Source | Versioning |
|---|---|---|
| Application (serving mode) | Back-end codebase | Versioned together with batch |
| Batch (batch mode) | Same back-end codebase | Versioned together with application |
| SPA bundle | Front-end codebase | **Versioned independently** |
| Migration | Back-end codebase, migration invocation | With application |

**Binding rule:** the application and batch images are built **from the same commit and carry the same tag**. They share the FIFO and valuation domain code, so divergence would mean the batch computes on different logic than the API describes — a defect that produces plausible but wrong numbers. Same commit, same tag, always.

### 13.2 Registry and Promotion

A **private container registry inside the organisation's network**, serving both Dev and UAT.

Promotion is **pull, not rebuild**: the tag accepted in UAT is bit-for-bit the artefact tested in Dev. Under a manual release process this is the strongest available guarantee that what the business owner accepts is what was tested.

**Tags are immutable.** A version tag is never re-pushed. If a tag means something different in UAT than it did in Dev, promotion-by-pull is fiction and rollback targets are unreliable. `latest` is used nowhere.

The registry holds the only copies of rollback artefacts and is therefore an infrastructure dependency requiring the same backup treatment as the database volume.

### 13.3 Configuration and Secrets

Per-environment configuration files supply both configuration and credentials, injected at container start. Configuration is never baked into an image, so the same artefact runs unchanged in Dev and UAT.

**Mandatory hygiene:** environment files are excluded from source control and are never copied into an image. Secrets held inline is acceptable only against synthetic data and no production credentials — carried as **GATE-06**.

### 13.4 Schema Migration

Migrations are versioned and executed as a **separate one-shot step**, run to completion before the application and batch containers start.

Auto-running migrations at container startup was rejected. Both the application and batch images carry the same migration scripts, so both would attempt to migrate, producing non-deterministic startup ordering and lock contention; and the daily cron-invoked batch would re-check migrations every morning on the critical path of the only job that matters. A deliberate step also makes migration failure a visible deploy failure rather than a confusing startup hang.

### 13.5 Build and Deploy Process

**Scripted manual.** Human-triggered, not human-remembered: a single build script tags all back-end images from one commit, and a single deploy script pulls, migrates and starts in sequence. There is no CI/CD pipeline in R1.

Acceptable for a two-environment pilot. It means no automated gate catches a bad build, which is a factor in RSK-11.

### 13.6 Rollback

Redeploy the previous image tag. The schema is **forward-only**, so migrations must be backward-compatible — expand-contract: add, never drop or rename in the same release as the code that stops using the old shape. Otherwise rolling the application back leaves prior code facing a newer schema.

Because the registry is internal, rollback works with no external network dependency.

### 13.7 SPA Versioning — Accepted Risk

The SPA is versioned and released independently of the back end, with compatibility managed by **manual release discipline**. There is no automated contract test (7.3), no pipeline gate (13.5) and no runtime compatibility check. A mismatched pair can therefore reach UAT undetected, and what it would break is Must-priority function during business owner acceptance. Carried as **RSK-11**. A minimum-compatible-version declaration or a CI contract test is recommended for R2.

---

## 14. Test Strategy

### 14.1 Shape

**Unit tests on calculation logic; everything else manual.** Automated coverage concentrates where correctness is least visible to the eye — FIFO lot construction, cost basis, valuation, P&L, portfolio weight, top/bottom-5 selection. UI behaviour, navigation and visual rendering are tested manually, on the basis that a 50-user pilot with a fixed feature set does not repay UI automation within the release window.

### 14.2 Test Levels

| Level | Coverage | Automation |
|---|---|---|
| Unit | BR-01…BR-17 calculation rules | Automated |
| Negative path | Ingestion failure scenarios | **Automated fixtures** |
| Integration | Batch end-to-end, API reads | Manual |
| UI / functional | All Must FRs in BRD Section 11 | Manual |
| Performance | None | Not tested |
| UAT | Business owner acceptance | Manual |

### 14.3 Negative Path Testing

Deliberately corrupted and missing files are maintained as **automated fixtures**. FR-32 to FR-36 is five Must requirements and SU-03 makes the stale-data flow an explicit acceptance criterion, so it must be demonstrable on demand rather than by sabotaging a working environment during a demo.

### 14.4 Test Data

**Separate data sets for Dev and UAT.** The UAT set is frozen and holds the state the business owner accepts against; the Dev set absorbs churn, corrupted-file fixtures and edge-case generation. A shared set would be destroyed by 14.3 the first time negative-path testing ran.

### 14.5 Named Edge Case Scenarios

All eight are in scope and require agreed, documented scenarios:

| Scenario | Requirement |
|---|---|
| Missing previous close for a held ISIN | BR-12 |
| Security with no sector — "Unclassified" bucket | FR-27 |
| Empty trend chart at go-live | FR-26 |
| Fewer than five holdings for gainers/losers | BR-17 |
| Security excluded for corporate action | DR-11 |
| Portfolio at the 200-holding ceiling | NFR-06 |
| **Batch re-run for the same As-Of date — idempotency** | DR-19 |
| Session idle timeout at five minutes | NFR-08 |

The batch re-run scenario deserves emphasis: it is the highest-probability correctness defect in the design and it is undetectable by inspection. If a re-run appends rather than replaces, the trend chart double-counts silently.

### 14.6 Ownership

Developers test their own work; the business owner signs off UAT. There is no dedicated QA resource and no independent test function in R1.

### 14.7 Stated Assurance Gaps

Two are recorded deliberately rather than left implicit.

**Calculation assurance has no independent oracle.** Correctness of FIFO and valuation rests on developer unit tests. The developer who implements the rule also writes the test, so both can embody the same misreading of BR-01…BR-11 and the test will pass. Unit tests catch regression, not misinterpretation. **BRD RSK-04 names "UAT reconciliation against source" as its mitigation; that reconciliation is not being performed.** RSK-04 therefore has no effective mitigation in R1. A golden data set with pre-agreed expected results, or business spreadsheet reconciliation, would close it and is recommended for R2. Carried as **RSK-12**.

**Non-functional requirements are unverified.** NFR-01 through NFR-06 — the 2-second P95 target, modal open time, export time, 50 concurrent users, 200 holdings — are not load tested. They remain design targets. This is consistent with BRD Section 20, which states that NFRs are not R1 acceptance gates. The compute-on-write model makes a breach unlikely at pilot volumes, but "unlikely" is an argument, not evidence.

---

## 15. Go-Live Gates Before Real Customer Data

The BRD carries five gates. This design adds two, both arising from architecture rather than requirements.

| Ref | R1 position | Gate before real data | Source |
|---|---|---|---|
| GATE-01 | Password-only authentication | Two-factor authentication | BRD |
| GATE-02 | No on-screen masking | Mask demat/BO account number and PAN | BRD |
| GATE-03 | Login/logout audit only | CSV export and ingestion run audit logging | BRD |
| GATE-04 | DPDP obligations deferred | Consent capture, retention and purge policy | BRD |
| GATE-05 | Compliance, InfoSec, EA excluded as approvers | Formal sign-off from all three | BRD |
| **GATE-06** | **Credentials inline in environment files** | **Externalised secret management** | **HLD 13.3** |
| **GATE-07** | **Isolation enforced in the application layer only** | **Database-enforced isolation or equivalent control** | **HLD 6.4** |

---

## 16. Forward Compatibility for R2

| R1 position | R2 path | Effort shape |
|---|---|---|
| Modular monolith | Promote modules to services along existing boundaries | Packaging, not redesign |
| BFF as module | Extract to a deployable if mobile needs a different contract | Contained |
| Lots rebuilt from source | **Must change** to immutable lots plus adjustment events once transaction capture exists | Significant — planned sunset |
| Full-history rebuild each run | Incremental processing | Follows from the above |
| Container-per-concern, one VM | Relocate containers to separate VMs | Configuration only |
| No HA/DR | Add redundancy and a secondary site | New infrastructure |
| Cron | Enterprise scheduler with retry and run history | Contained |
| Manual build and deploy | CI/CD with contract tests | New capability |
| Independent SPA versioning, manual discipline | Automated compatibility enforcement | Contained |
| Security master overwritten | Effective-dated versioning | Data model change |

The architectural item requiring most attention is 6.3. Everything else on this list is additive; the lot model is the one place where R2 must replace rather than extend.

---

## 17. Architecture Decision Records

### ADR-01 — Modular monolith instead of microservices

**Context.** BRD SC-06 specifies custom microservices. The release is time-boxed, must be demonstrable for business owner acceptance, and serves under 50 pilot users.

**Decision.** Build a modular monolith with enforced internal module boundaries and a batch/serving runtime split.

**Rationale.** Microservices would impose distributed transaction, deployment and failure-handling overhead in exchange for independent scaling and deployment that pilot volumes cannot use. Module boundaries drawn now become service boundaries later at packaging cost.

**Consequences.** Deviates from a signed BRD scope line and requires business owner acknowledgement. Functionally neutral — every requirement in BRD Section 11 is met identically. Decomposition discipline must be enforced in code review, or the R2 migration path degrades.

**Status.** Accepted, deviation logged.

### ADR-02 — BFF as a module, not a deployable

**Context.** The SPA needs session handling, authentication and CSV assembly; the BoR API must stay generic to satisfy DR-02 and RSK-07.

**Decision.** Implement the BFF as a module within the monolith.

**Rationale.** A separate BFF process fronting a single back end adds a network hop on the NFR-01 critical path, a second artefact and runtime, and duplicated mapping, with no fan-out to justify it.

**Consequences.** One API contract to maintain rather than two. Extraction remains available in R2. The BFF boundary must be respected in code or the benefit is lost.

**Status.** Accepted.

### ADR-03 — Contract-first API specification without automated enforcement

**Context.** DR-02 and RSK-07 require the API contract to survive a back-office replacement and a future mobile client.

**Decision.** Author the specification before implementation and treat it as authoritative. Verify conformance at design review; do not add a CI contract gate in R1.

**Rationale.** Contract-first delivers the design benefit. Automated enforcement was assessed at roughly one day of pipeline work but was not adopted for R1.

**Consequences.** Drift between specification and implementation is detectable only by human review. Combined with independent SPA versioning and manual deployment, this is the basis of RSK-11.

**Status.** Accepted with known residual risk.

### ADR-04 — Compute on write

**Context.** Quantities are start-of-day and prices are previous close, aligned to a single As-Of date. Data is immutable for the business day.

**Decision.** The batch computes and persists all derived values — lots, valuations, weights, allocations, top/bottom-5. Read APIs perform no calculation.

**Rationale.** Read-time computation would recompute identical results on every page load all day. Compute-on-write is free because the batch window already exists, and it converts NFR-01 from a computation problem into a retrieval problem.

**Consequences.** Batch duration grows; the serving path becomes near-trivial. Any new derived figure must be added to the batch, not to the API. Idempotency of the batch becomes correctness-critical.

**Status.** Accepted.

### ADR-05 — FIFO lots rebuilt from source each run

**Context.** No ongoing transaction capture exists in R1 (DR-13). The lot set derives from one immutable historical file.

**Decision.** Rebuild the full lot set on every batch run rather than mutating lots in place.

**Rationale.** Mutable lots solve a change-over-time problem that R1 does not have, and would imply a sell feed that does not exist. Rebuild makes re-runs naturally idempotent and makes RSK-04 remediable by correcting the file and re-running.

**Consequences.** Lots are derived state; the historical file is the system of record and must be retained. **Does not survive R2** — planned sunset once transaction capture exists.

**Status.** Accepted, with sunset recorded.

### ADR-06 — Internal container registry, no public cloud

**Context.** Public and cloud-hosted registries were considered for image storage.

**Decision.** Use a private registry inside the organisation's network.

**Rationale.** A public registry would expose proprietary cost-basis logic, depository parsing assumptions and migration scripts, and would transmit artefacts outside India in conflict with NFR-16. A cloud registry in an India region resolves disclosure and residency but introduces a hybrid deviation from SC-08, makes rollback dependent on external egress, adds IAM credentials to plaintext environment files, and adds an account, billing and firewall dependency not present in the BRD.

**Consequences.** Zero deviation from SC-08, NFR-15 and NFR-16. Rollback works with no external dependency. The registry becomes an internal infrastructure dependency requiring backup.

**Status.** Accepted.

---

## 18. Risk Register — Architecture-Originated

BRD risks RSK-01 to RSK-09 remain as recorded. Three are added or materially changed by this design.

| Ref | Description | Impact | Likelihood | Mitigation |
|---|---|---|---|---|
| RSK-01 *(carried)* | 99.9% availability unachievable on single on-premise DC | High | High | Closed by design constraint, not solution — Section 11 records explicit non-goals |
| RSK-04 *(changed)* | Inaccurate historical file produces incorrect P&L | High | Medium | **BRD mitigation "UAT reconciliation against source" is not being performed.** No independent oracle exists — see RSK-12 |
| RSK-07 *(carried)* | Web-only R1 may constrain mobile if backend is not genuinely API-first | Medium | Medium | Contract-first specification; source-agnostic contract; design review verification only |
| **RSK-10** | Container registry holds sole copies of rollback artefacts; loss removes the rollback path | Medium | Low | Registry included in the backup regime alongside the database volume |
| **RSK-11** | SPA and back end versioned independently with no automated contract test, pipeline gate or runtime compatibility check; a mismatched pair can reach UAT undetected and break Must-priority function during acceptance | Medium | Medium | Manual release discipline — deploying engineer confirms compatibility before promotion. Automated enforcement recommended for R2 |
| **RSK-12** | Calculation correctness rests on developer unit tests with no independent oracle; a misreading of BR-01…BR-11 would be embodied in both code and test and would pass | High | Medium | None effective in R1. Golden data set or business reconciliation recommended for R2 |

---

## 19. Assumptions and Open Items

### 19.1 Assumptions Carried from the BRD

AS-01 to AS-09 apply unchanged. AS-05 — synthetic data throughout the release lifecycle — is load-bearing for the entire security posture in Section 9.

### 19.2 Assumptions Introduced by This Design

| Ref | Assumption |
|---|---|
| HA-01 | An internal container registry is available or can be provisioned within the organisation's network |
| HA-02 | An SMTP relay reachable from the batch container is available for Operations alerting |
| HA-03 | Host-level scheduling (cron) and a host-mounted persistent volume are permitted on the provisioned VM |
| HA-04 | The batch can be scheduled outside the 09:00–18:00 IST service window |

### 19.3 Open Items for Low Level Design

| Ref | Item |
|---|---|
| OI-01 | Whether the migration step runs as a distinct image or as an alternate invocation of the application image |
| OI-02 | Backup schedule and retention for the database volume, file archive and registry |
| OI-03 | Watchdog cut-off time for the batch non-execution check |
| OI-04 | Language, framework and relational engine selection |
| OI-05 | Sizing of the R1 VM |

---

## 20. Traceability — BRD to HLD

| BRD requirement | Addressed by |
|---|---|
| SC-06 microservices | **ADR-01 — deviation**, modular monolith with migration path |
| SC-08, NFR-15, NFR-16, CR-03 | Section 10.1 — on-premise India, internal registry, no external dependency |
| DR-01 to DR-04 | Section 5.1 ingestion module; Section 8.2 |
| DR-02 | Section 7.2 — source-agnostic contract-first specification |
| DR-05 | Section 9.2 — synthetic-data justification for the security posture |
| DR-06 to DR-09 | Sections 5.1, 6.5 — security master module and change handling |
| DR-10 to DR-13 | Section 6.3, ADR-05 — lots as derived artefact |
| DR-14 to DR-18 | Section 8.4 — freshness as first-class state |
| DR-19 | Sections 6.2, 8.3 — snapshot store and idempotency |
| FR-01 to FR-31 | Sections 5.3, 6.1 — pre-computed and served |
| FR-32 to FR-36 | Sections 8.1, 8.4, 8.5, 14.3 |
| FR-34 | Section 8.5 — dual alerting including non-execution |
| BR-01 to BR-17 | Sections 5.1, 5.2, ADR-04 — computed in batch, served as data |
| NFR-01 to NFR-06 | ADR-04 addresses; **Section 14.7 — unverified** |
| NFR-07 to NFR-11 | Section 9.1 |
| NFR-12 | **Section 11 — explicitly not met** |
| NFR-13, NFR-14 | Sections 9.1, 12 |
| CR-01, CR-02 | Section 15 — GATE-04, GATE-05 |
| SU-01 to SU-04 | Section 10.4 — frozen UAT environment; Section 14 |
| RSK-01 | Section 11 |
| RSK-04 | **Section 14.7, RSK-12 — mitigation not performed** |
| RSK-07 | Section 7.2, 7.3, ADR-03 |
| TODO-01 | Section 15 — GATE-03 |

---

## 21. Summary of Mandatory Decisions

| Area | Decision |
|---|---|
| **Architecture style** | Modular monolith, batch/serving split, SPA with BFF module, synchronous REST |
| **Database type** | Single relational instance; derived data computed on write; lots rebuilt from source |
| **Deployment environment** | On-premise India data centre; containers on VMs via Docker Compose; container-per-concern co-located on one VM; Dev and UAT |
| **Packaging style** | Container images from an internal private registry; three images plus migration; immutable tags; promotion by pull; scripted manual build and deploy; rollback by previous tag |
| **Test strategy** | Unit tests on calculation logic, automated negative-path fixtures, manual UI and integration, separate Dev/UAT data sets, eight named edge cases, no performance testing, developer-executed with business owner UAT sign-off |

---

**End of Document**
