# Business Requirements Document
## Customer Portfolio Holdings Dashboard — Release 1 (MVP)

---

## 1. Document Control

| Field | Detail |
|---|---|
| Document Title | BRD — Customer Portfolio Holdings Dashboard |
| Release | R1 (MVP / Pilot) |
| Version | 1.0 (Draft for Review) |
| Author | Ramkumar, Business Analyst |
| Date | 12-Aug-2026 |
| Status | Draft — Pending Business Owner Review |
| Approver | Business Owner / Product Head |
| Distribution | Business Owner, Product, Delivery Team |

### Version History

| Version | Date | Author | Change Summary |
|---|---|---|---|
| 0.1 | 12-Aug-2026 | Ramkumar | Initial requirement elicitation |
| 1.0 | 12-Aug-2026 | Ramkumar | Consolidated draft for business owner review |

---

## 2. Executive Summary

This document defines the business requirements for a **Customer Portfolio Holdings Dashboard**, a self-service web capability enabling retail investors to view their equity and ETF holdings held in a demat account, along with cost basis and unrealised profit or loss.

The engagement is **greenfield**. No back-end services exist today. Consequently, R1 delivers **two** things together:

1. A **Positions / Book-of-Record (BoR) service** that ingests a daily holdings file and a one-time historical transaction file, and serves as the authoritative source for holdings, lots and valuation.
2. A **responsive web dashboard** that consumes the BoR service through published APIs.

R1 is explicitly a **pilot on synthetic data**. It is intended to prove the capability, secure business owner acceptance in UAT, and establish an API contract that a production broking back-office can later supply without any change to the front end.

---

## 3. Business Objectives

| Ref | Objective |
|---|---|
| BO-01 | Provide retail investors a single, self-service view of their equity and ETF holdings. |
| BO-02 | Present accurate invested cost, current value and unrealised gain/loss using FIFO cost basis. |
| BO-03 | Establish a reusable, API-first Book-of-Record service decoupled from the presentation layer. |
| BO-04 | Demonstrate the capability to business owners to secure funding and approval for R2. |
| BO-05 | Reduce dependency on manual statements and servicing queries for holdings information. |

---

## 4. Project Scope

### 4.1 In Scope

| Ref | Item | Decision |
|---|---|---|
| SC-01 | Primary user | Retail investor / end customer (self-service, direct) |
| SC-02 | Account type | Brokerage / Demat (taxable) accounts only |
| SC-03 | Asset classes | Equities and ETFs only |
| SC-04 | Channel | Responsive Web only |
| SC-05 | Geography | India only |
| SC-06 | Back end | Custom microservices, built in-house, file-fed Book-of-Record |
| SC-07 | Data | Synthetic data only |
| SC-08 | Deployment | On-premise data centre, India |

### 4.2 Out of Scope

All of the following are **explicitly excluded from R1**:

| Ref | Excluded Item | Rationale |
|---|---|---|
| OOS-01 | Mutual funds, bonds, derivatives, alternatives, cash/money market | Asset class scope limited to equity and ETF |
| OOS-02 | Trading / order placement from the dashboard | Dashboard is read-only |
| OOS-03 | Corporate action auto-adjustment (splits, bonus, dividends) | Deferred; see BR-05 and RSK-02 |
| OOS-04 | Advisor, relationship manager and back-office views | Single persona in R1 |
| OOS-05 | Tax reports and capital gains statements | Separate capability |
| OOS-06 | Native mobile applications (iOS / Android) | Planned for Phase 2 |
| OOS-07 | Real-time quantity updates and live/intraday pricing | No OMS event source exists |
| OOS-08 | Held-away / externally aggregated accounts | Not applicable to R1 |
| OOS-09 | Retirement and managed/advisory portfolios | Not applicable to R1 |
| OOS-10 | Scheduled email delivery of statements, PDF statements | CSV export only |
| OOS-11 | Realised P&L | Unrealised P&L only |
| OOS-12 | Saved filter views, configurable grouping, per-user preferences | Fixed grouping in R1 |
| OOS-13 | Benchmark comparison (Nifty 50 / Sensex), XIRR / annualised return | Not in summary band |
| OOS-14 | Day's change (₹ and %) | Not available under previous-close valuation |
| OOS-15 | Multi-jurisdiction support, US/EMEA regulatory coverage | India only |

---

## 5. Stakeholders and Approvers

| Role | Responsibility | Approval Required |
|---|---|---|
| Business Owner / Product Head | Requirement ownership, scope decisions, UAT acceptance | **Yes** |
| Business Analyst (Ramkumar) | Requirement elicitation, BRD authoring, traceability | No |
| Delivery / Engineering | Build of BoR service and web dashboard | No |
| Operations | Daily file delivery and ingestion monitoring | No |

> **Note:** Compliance & Risk, Information Security, and Enterprise Architecture are **not** R1 approvers, on the basis that R1 uses synthetic data on-premise. Their sign-off becomes **mandatory** before any real customer data is loaded. See Section 15.

---

## 6. Current State and Problem Statement

**Current state:** No portfolio holdings capability exists. There is no back-end service, no positions store, no security master and no customer-facing holdings view.

**Problems:**

| Ref | Problem |
|---|---|
| PS-01 | Investors have no consolidated digital view of their equity and ETF holdings. |
| PS-02 | Invested cost and unrealised gain/loss are not computed or presented anywhere. |
| PS-03 | Holdings information is dependent on manual statements and servicing intervention. |
| PS-04 | No authoritative internal book of record exists for positions or lots. |

---

## 7. Proposed Solution Overview

A two-layer solution built together in R1:

**Layer 1 — Positions / Book-of-Record Service (back end)**
- Ingests a **daily start-of-day holdings file** in depository format.
- Ingests a **one-time historical transaction file** to construct FIFO lots.
- Maintains a **static security master** (ISIN → name, sector, asset class).
- Computes cost basis, current value and unrealised P&L.
- Persists a **daily portfolio valuation snapshot** for trend reporting.
- Exposes read APIs consumed by the dashboard.

**Layer 2 — Customer Portfolio Holdings Dashboard (front end)**
- Responsive web, read-only.
- Summary band, holdings grid, security detail modal, visualisations, CSV export.

**Design principle:** the API contract between the two layers is authoritative. The file feed in R1 must be replaceable by a production broking back-office, and native mobile in Phase 2 must consume the same APIs, without change to the dashboard or the contract.

---

## 8. Solution Architecture Context (Book-of-Record Service)

```mermaid
flowchart LR
    A[Daily SOD Holdings File<br/>Depository Format] --> C[Ingestion & Validation]
    B[One-Time Historical<br/>Transaction File] --> C
    D[Static Security Master<br/>ISIN / Name / Sector / Asset Class] --> E
    C --> E[Positions / Book-of-Record Service]
    F[Previous Close Price File] --> E
    E --> G[FIFO Lot & Cost Basis Engine]
    G --> H[Valuation & P&L Engine]
    H --> I[(Daily Valuation<br/>Snapshot Store)]
    H --> J[Holdings APIs]
    J --> K[Responsive Web Dashboard]
    I --> J
    C -.validation failure.-> L[Ops Alert + Stale Data Banner]

    style E fill:#e8f0fe
    style K fill:#e6f4ea
    style L fill:#fce8e6
```

> **Note:** This diagram is provided as **business process context only**. Technical design, component specification and infrastructure sizing are the responsibility of the engineering team and are out of scope for this BRD.

---

## 9. Business Process Flows

### 9.1 Daily Data Ingestion and Availability

```mermaid
flowchart TD
    A([Start of Day]) --> B{Daily holdings<br/>file received?}
    B -- No --> F[Retain previous day's data]
    B -- Yes --> C{File passes<br/>validation?}
    C -- No --> F
    C -- Yes --> D[Load positions & revalue portfolio]
    D --> E[Persist daily valuation snapshot]
    E --> G[Dashboard shows current 'As Of' date]
    F --> H[Display stale-data banner to customer]
    H --> I[Auto-alert Operations team]
    I --> J([Ops investigates and re-runs])
    G --> K([End])
    J --> K
```

### 9.2 Customer Viewing Portfolio Holdings

```mermaid
flowchart TD
    A([Customer navigates to dashboard]) --> B[Authenticate with username & password]
    B --> C{Credentials valid?}
    C -- No --> D[Display error and re-prompt]
    D --> B
    C -- Yes --> E[Log login event]
    E --> F[Retrieve holdings, lots and valuation]
    F --> G{Data current?}
    G -- No --> H[Display stale-data banner]
    G -- Yes --> I[Display 'As Of' timestamp]
    H --> J[Render summary band]
    I --> J
    J --> K[Render holdings grid grouped by asset class]
    K --> L[Render visualisations]
    L --> M{Customer action}
    M -- Search --> N[Filter grid by name / symbol / ISIN]
    M -- Click row --> O[Open security detail modal<br/>with FIFO lot breakdown]
    M -- Export --> P[Generate CSV with full detail set]
    M -- Idle 5 min --> Q[Terminate session]
    N --> M
    O --> M
    P --> M
    Q --> R([Session ended])
```

### 9.3 One-Time Historical Load and FIFO Lot Construction

```mermaid
flowchart TD
    A([Project initiation]) --> B[Receive one-time historical<br/>transaction file]
    B --> C{Security had a corporate action<br/>within the history period?}
    C -- Yes --> D[Exclude security from historical load]
    C -- No --> E[Construct FIFO lots<br/>buy date, quantity, price]
    D --> F[Record exclusion in data quality log]
    E --> G[Derive average cost & invested amount]
    G --> H[Store lots in Book-of-Record]
    F --> I([Load complete])
    H --> I
```

---

## 10. Data Requirements

### 10.1 Data Sources and Ingestion

| Ref | Requirement |
|---|---|
| DR-01 | The system shall ingest a **daily start-of-day holdings file** in depository format as the authoritative source of holding quantities. |
| DR-02 | The file feed shall be architecturally replaceable by a production broking back-office without change to downstream APIs. |
| DR-03 | Ingestion shall validate file structure, record counts and control totals before load. |
| DR-04 | A file that fails validation shall not be loaded; the previous successful load shall be retained. |
| DR-05 | R1 shall operate on **synthetic data only**. No real customer data shall be loaded. |

### 10.2 Security Master

| Ref | Requirement |
|---|---|
| DR-06 | A **static security master** shall be maintained, keyed on ISIN. |
| DR-07 | Attributes shall include, at minimum: ISIN, security name, trading symbol, asset class (Equity / ETF), sector classification. |
| DR-08 | The security master is required because the depository file carries ISIN and quantity only; sector and asset class are not supplied by the source. |
| DR-09 | Maintenance of the security master shall be a manual/operational process in R1. |

### 10.3 Historical Transaction Load

| Ref | Requirement |
|---|---|
| DR-10 | A **one-time historical transaction file** shall be loaded to establish FIFO lots (buy date, quantity, price) per security. |
| DR-11 | Securities that experienced a corporate action within the history period shall be **excluded** from the historical load, as no corporate action adjustment logic exists in R1. |
| DR-12 | Excluded securities shall be recorded in a data quality log and reported to Operations. |
| DR-13 | Ongoing transaction capture is out of scope; the historical file is a one-time load. |

### 10.4 Data Freshness and "As Of" Convention

| Ref | Requirement |
|---|---|
| DR-14 | Holding **quantities** shall reflect the most recent successfully loaded start-of-day file. |
| DR-15 | **Valuation prices** shall be the **previous close** for equities and ETFs. |
| DR-16 | Quantity and price freshness shall be **aligned to a single "As Of" date**. Mismatched freshness is not permitted. |
| DR-17 | Every screen and every export shall carry a clearly visible **"As Of \<date\>"** label. |
| DR-18 | The dashboard shall not represent any figure as live, real-time or intraday. |
| DR-19 | The system shall **persist a daily portfolio valuation snapshot** to support the portfolio value trend chart. |

---

## 11. Functional Requirements

### 11.1 Portfolio Summary Band

| Ref | Requirement | Priority |
|---|---|---|
| FR-01 | The dashboard shall display **total portfolio current value**. | Must |
| FR-02 | The dashboard shall display **total invested cost**. | Must |
| FR-03 | The dashboard shall display **total absolute unrealised gain/loss (₹)**. | Must |
| FR-04 | The summary band shall display the **"As Of" date**. | Must |
| FR-05 | Gain and loss shall be visually distinguished (e.g. by colour and sign). | Should |
| FR-06 | Gain/loss %, day's change, XIRR and benchmark comparison are **out of scope** for R1. | — |

### 11.2 Holdings Grid

| Ref | Requirement | Priority |
|---|---|---|
| FR-07 | The grid shall display holdings **grouped by asset class** (Equity, ETF), expandable. | Must |
| FR-08 | Grouping is **fixed** in R1; customer-configurable grouping is out of scope. | — |
| FR-09 | The grid shall display a **minimal column set** by default. Full detail is presented in the security detail modal. | Must |
| FR-10 | Minimum default columns: security name, quantity, current value, unrealised P&L (₹). | Must |
| FR-11 | Each row shall be clickable to open the security detail modal. | Must |
| FR-12 | The grid shall render without degradation for portfolios of **up to 200 holdings**. | Must |

> **Note:** The asset-class grouping yields only two groups in R1 (Equity, ETF). This structure is retained deliberately so that mutual funds and other asset classes can be added in a later release without redesigning the grid.

### 11.3 Security Detail Modal (FIFO Lot Breakdown)

| Ref | Requirement | Priority |
|---|---|---|
| FR-13 | Clicking a holdings row shall open a **modal dialog** presenting full detail for that security. | Must |
| FR-14 | The modal shall display: security name, ISIN, trading symbol, asset class, sector. | Must |
| FR-15 | The modal shall display: total quantity, average cost, current price, current value, invested cost, unrealised P&L (₹ and %), portfolio weight (%). | Must |
| FR-16 | The modal shall display a **lot-wise FIFO breakdown**: buy date, quantity, buy price, invested cost per lot. | Must |
| FR-17 | The modal shall be dismissible and shall return the customer to the grid without loss of scroll position or search state. | Should |
| FR-18 | Transaction history, price charts and corporate action history within the modal are **out of scope** for R1. | — |

### 11.4 Grouping, Search and Navigation

| Ref | Requirement | Priority |
|---|---|---|
| FR-19 | The grid shall support **free-text search** on security name, trading symbol and ISIN. | Must |
| FR-20 | Search shall filter the grid without a full page reload. | Should |
| FR-21 | Column sorting, gain/loss filters, sector filters and saved views are **out of scope** for R1. | — |

### 11.5 Visualisations

| Ref | Requirement | Priority |
|---|---|---|
| FR-22 | **Asset allocation donut** — portfolio split by asset class (Equity vs ETF), by current value. | Must |
| FR-23 | **Sector allocation chart** — portfolio split by sector, sourced from the security master. | Must |
| FR-24 | **Portfolio value trend line** — total portfolio value over time, sourced from persisted daily valuation snapshots. | Must |
| FR-25 | **Top gainers / losers panel** — top 5 and bottom 5 holdings by **unrealised P&L %**. | Must |
| FR-26 | The trend chart shall display an appropriate empty/insufficient-data state until sufficient daily snapshots have accumulated. | Must |
| FR-27 | Securities lacking a sector classification in the security master shall be grouped under "Unclassified" rather than omitted. | Should |

> **Note:** FR-24 will show no meaningful trend at go-live. The system starts with a single snapshot, and the chart becomes useful only after approximately 30 daily snapshots have accumulated. This has been accepted by the business.

### 11.6 CSV Export

| Ref | Requirement | Priority |
|---|---|---|
| FR-28 | The dashboard shall allow export of holdings to **CSV**. | Must |
| FR-29 | The export shall contain the **full detail set** — every field available in the security detail modal — not merely the visible grid columns. | Must |
| FR-30 | The export shall include the **"As Of" date** in the file content and filename. | Must |
| FR-31 | PDF statements and scheduled email delivery are **out of scope** for R1. | — |

### 11.7 Data Unavailability Handling

| Ref | Requirement | Priority |
|---|---|---|
| FR-32 | Where the daily file has not arrived or has failed validation, the dashboard shall continue to display the last successfully loaded data. | Must |
| FR-33 | A **visible banner** shall inform the customer that data is not current and shall state the effective "As Of" date. | Must |
| FR-34 | An **automated alert** shall be raised to the Operations team on file non-arrival or validation failure. | Must |
| FR-35 | Stale data shall **never** be displayed silently or presented as current. | Must |
| FR-36 | Dashboard access shall not be blocked due to stale data. | Must |

---

## 12. Business Rules

### 12.1 FIFO Cost Basis and Unrealised P&L

| Ref | Rule |
|---|---|
| BR-01 | Cost basis shall be computed **in-house** using **FIFO** (First In, First Out) against the loaded buy-side transaction history. |
| BR-02 | Invested cost per security = sum of (lot quantity × lot buy price) across open FIFO lots. |
| BR-03 | Average cost per security = invested cost ÷ total quantity held. |
| BR-04 | Unrealised P&L (₹) = current value − invested cost. Unrealised P&L (%) = (unrealised P&L ÷ invested cost) × 100. |
| BR-05 | FIFO accuracy is dependent on complete buy-side history. Securities with corporate actions in the history period are excluded (DR-11). |
| BR-06 | Realised P&L is not computed in R1. |
| BR-07 | Customer override of cost basis is not permitted. |

### 12.2 Valuation Rules

| Ref | Rule |
|---|---|
| BR-08 | Current price = **previous close** for both equities and ETFs. |
| BR-09 | Current value per security = quantity × current price. |
| BR-10 | Total portfolio value = sum of current value across all holdings. |
| BR-11 | Portfolio weight (%) per security = (current value ÷ total portfolio value) × 100. |
| BR-12 | Where a previous close price is unavailable for a held ISIN, the holding shall be displayed with quantity and a clear "price unavailable" indicator, and shall be excluded from valuation totals with a corresponding note. |
| BR-13 | All monetary values shall be presented in **Indian Rupees (INR)**. |

### 12.3 Top Gainers and Losers Definition

| Ref | Rule |
|---|---|
| BR-14 | "Top gainers" = the **top 5 holdings by unrealised P&L %**, descending. |
| BR-15 | "Top losers" = the **bottom 5 holdings by unrealised P&L %**, ascending. |
| BR-16 | The basis is unrealised P&L %, **not** day's change, as day's change is not available under previous-close valuation. |
| BR-17 | Where fewer than five holdings qualify, all qualifying holdings shall be shown. |

---

## 13. Non-Functional Requirements

### 13.1 Performance

| Ref | Requirement |
|---|---|
| NFR-01 | Dashboard full render (summary band, grid, visualisations) shall complete within **2 seconds at P95** — contractual target. |
| NFR-02 | An internal engineering goal of **1 second at P95** shall be pursued, but 2 seconds is the committed NFR. |
| NFR-03 | Security detail modal shall open within 1 second. |
| NFR-04 | CSV export shall complete within 5 seconds for a 200-holding portfolio. |

### 13.2 Scalability and Volumetrics

| Ref | Requirement |
|---|---|
| NFR-05 | The system shall support **up to 50 concurrent users** at peak (pilot scale). |
| NFR-06 | The system shall support portfolios of **up to 200 holdings** per customer without performance degradation. |

### 13.3 Security and Authentication

| Ref | Requirement |
|---|---|
| NFR-07 | Authentication shall be **username and password only** in R1. |
| NFR-08 | Session idle timeout shall be **5 minutes**, after which the session terminates. |
| NFR-09 | No on-screen data masking is required in R1 (demat account number, PAN, portfolio value, customer name shown in full). |
| NFR-10 | All traffic shall be served over encrypted transport. |
| NFR-11 | The dashboard shall be **read-only**; no transactional capability shall be exposed. |

> **⚠️ Release-Scoped Decision:** NFR-07, NFR-08 and NFR-09 are acceptable **only** because R1 operates exclusively on synthetic data. They are **not** acceptable for real customer data. See Section 15.

### 13.4 Availability and SLA

| Ref | Requirement |
|---|---|
| NFR-12 | The business target for availability is **99.9%** (approximately 8.7 hours downtime per year). |

> **⚠️ Feasibility Caveat:** 99.9% availability is recorded as a **stated business target**, not a committed SLA. It is not achievable on a single on-premise data centre without high-availability and disaster-recovery infrastructure, neither of which is in R1 scope or budget. Given the data is start-of-day and the pilot population is under 50 users, the analyst recommendation is a **business-hours availability target (09:00–18:00 IST, weekdays)**. The business owner has elected to retain 99.9% as the stated target. This is carried as **RSK-01**.

### 13.5 Audit and Logging

| Ref | Requirement |
|---|---|
| NFR-13 | The system shall log **login and logout events** with user identifier and timestamp. |
| NFR-14 | Logging of dashboard views, CSV exports, search executions and ingestion runs is **out of scope for R1**. |

> **⚠️ Release-Scoped Decision:** NFR-14 is acceptable only on synthetic data. **CSV export audit logging is a mandatory gate before any real customer data is loaded** — see TODO-01 in Section 16.

### 13.6 Data Residency and Hosting

| Ref | Requirement |
|---|---|
| NFR-15 | The application and all data shall be hosted **on-premise in an India-located data centre**. |
| NFR-16 | No data shall be transmitted or stored outside India. |

---

## 14. Compliance and Regulatory Considerations

| Ref | Consideration | R1 Position |
|---|---|---|
| CR-01 | **DPDP Act 2023** — consent capture, retention/purge policy, right to access, breach notification | **Deferred.** Justified for R1 on the basis that no personal data is processed; the release uses synthetic data exclusively. |
| CR-02 | **SEBI** intermediary and investor-portal expectations, including two-factor authentication | **Deferred.** Justified for R1 on the basis of synthetic data and a closed pilot user group. |
| CR-03 | **Data localisation** | **Met.** On-premise, India-only hosting (NFR-15, NFR-16). |
| CR-04 | Accuracy of financial information presented to customers | **Met.** Mandatory "As Of" labelling (DR-17) and stale-data banner (FR-33) prevent misrepresentation. |

> **Critical constraint:** The compliance deferrals at CR-01 and CR-02 are conditional on R1 remaining on synthetic data. The moment real customer data is introduced, both must be satisfied in full and Compliance, Risk and Information Security become mandatory approvers.

---

## 15. Release-Scoped Decisions and Go-Live Gates

The following decisions were taken **specifically for R1** and are valid **only while the system operates on synthetic data**. Each must be revisited and closed before real customer data is loaded.

| Ref | R1 Decision | Gate Before Real Data |
|---|---|---|
| GATE-01 | Password-only authentication (NFR-07) | Implement two-factor authentication (password + OTP) |
| GATE-02 | No on-screen masking (NFR-09) | Mask demat/BO account number and PAN |
| GATE-03 | Login/logout audit logging only (NFR-13) | Implement CSV export audit logging (who, when, what) and ingestion run logging |
| GATE-04 | DPDP obligations deferred (CR-01) | Implement consent capture and data retention/purge policy |
| GATE-05 | Compliance, InfoSec and Enterprise Architecture excluded from approvers (Section 5) | Obtain formal sign-off from all three functions |

---

## 16. TODO Items Deferred to R2

| Ref | Item | Notes |
|---|---|---|
| TODO-01 | **CSV export audit logging** | Explicitly committed to R2. Mandatory prerequisite for real customer data. |
| TODO-02 | R2 scope definition | To be agreed with the business owner in a dedicated scoping session. Not yet defined. |
| TODO-03 | Candidate R2 items for discussion | Native mobile apps; mutual funds; corporate action auto-adjustment; two-factor authentication; PII masking; real-time quantity and live pricing; column sorting and advanced filters; PDF statements. Indicative only — not committed. |

---

## 17. Assumptions

| Ref | Assumption |
|---|---|
| AS-01 | A daily start-of-day holdings file in depository format will be made available and delivered reliably. |
| AS-02 | A one-time historical transaction file with complete buy-side history will be made available. |
| AS-03 | Previous close prices for all held ISINs will be available at no licensing cost. |
| AS-04 | Security master content (name, sector, asset class) will be sourced and maintained manually by Operations. |
| AS-05 | R1 will operate exclusively on synthetic data throughout the release lifecycle. |
| AS-06 | The pilot user population will remain under 50 concurrent users. |
| AS-07 | Customer identity and account onboarding are handled outside this scope; the dashboard consumes an existing customer identifier. |
| AS-08 | On-premise infrastructure in India will be provisioned and available. |
| AS-09 | No corporate actions occurred in the history period for securities included in the historical load. |

---

## 18. Dependencies

| Ref | Dependency | Owner |
|---|---|---|
| DP-01 | Provision of the daily holdings file in depository format | Operations |
| DP-02 | Provision of the one-time historical transaction file | Operations |
| DP-03 | Provision of previous close price data | Operations |
| DP-04 | Security master data sourcing and ongoing maintenance | Operations |
| DP-05 | Synthetic data set generation for pilot and UAT | Business / Delivery |
| DP-06 | On-premise infrastructure provisioning (India DC) | Infrastructure |
| DP-07 | Business owner availability for UAT and acceptance | Business Owner |
| DP-08 | R2 scoping session to close TODO-02 | Business Owner |

---

## 19. Risks and Issues (RAID Log)

| Ref | Type | Description | Impact | Likelihood | Mitigation |
|---|---|---|---|---|---|
| RSK-01 | Risk | 99.9% availability target is not achievable on single on-premise DC without HA/DR | High | High | Recorded as stated target with feasibility caveat; recommend renegotiation to business-hours SLA |
| RSK-02 | Risk | Corporate actions occurring after the historical load will corrupt FIFO lots and P&L | High | Medium | R1 excludes affected securities; auto-adjustment is a candidate R2 item (TODO-03) |
| RSK-03 | Risk | Portfolio value trend chart is empty at go-live and may be perceived as a defect | Medium | High | Explicit empty-state design (FR-26); communicated to business owner and accepted |
| RSK-04 | Risk | Incomplete or inaccurate historical transaction file produces incorrect P&L | High | Medium | Validation on ingestion; data quality log; UAT reconciliation against source |
| RSK-05 | Risk | Security master gaps cause holdings to be missing from sector allocation | Medium | Medium | "Unclassified" bucket (FR-27); Operations maintenance process |
| RSK-06 | Risk | Password-only authentication blocks any future move to real data | High | Certain if data changes | Recorded as GATE-01; scope of R1 restricted to synthetic data |
| RSK-07 | Risk | Web-only R1 may constrain the mobile build if the backend is not genuinely API-first | Medium | Medium | API-first mandate stated in Section 7 and DR-02; verified in design review |
| RSK-08 | Risk | Absence of CSV export logging leaves no trace of data extraction | Medium | Low (synthetic data) | Recorded as TODO-01 and GATE-03 |
| RSK-09 | Risk | R2 scope undefined, creating uncertainty on architectural forward-compatibility | Medium | Medium | R2 scoping session scheduled (DP-08) |
| IS-01 | Issue | Greenfield build means the "dashboard" project carries substantial back-end scope; effort will exceed a front-end-only expectation | High | Open | Framing stated in Sections 2 and 7; effort must be estimated across both layers |

---

## 20. Success Criteria and Acceptance

| Ref | Criterion |
|---|---|
| SU-01 | **Primary:** The dashboard demo is formally accepted by the business owner in UAT. |
| SU-02 | All "Must" priority functional requirements in Section 11 are demonstrated working. |
| SU-03 | The stale-data handling flow (FR-32 to FR-36) is demonstrated. |
| SU-04 | The BRD is approved by the business owner. |

> Reconciliation accuracy targets, performance test certification, pilot user feedback scoring and R2 funding approval were **not** selected as R1 success criteria by the business owner. NFRs in Section 13 remain design targets but are not acceptance gates for R1.

---

## 21. Glossary

| Term | Definition |
|---|---|
| **BoR** | Book of Record — the authoritative internal store of positions, lots and valuations |
| **BRD** | Business Requirements Document |
| **Demat** | Dematerialised account holding securities in electronic form |
| **DPDP Act 2023** | Digital Personal Data Protection Act, 2023 (India) |
| **ETF** | Exchange Traded Fund |
| **FIFO** | First In, First Out — cost basis method where earliest-acquired units are deemed sold first |
| **ISIN** | International Securities Identification Number |
| **Lot** | A discrete purchase tranche of a security, with its own buy date, quantity and price |
| **MVP** | Minimum Viable Product |
| **NFR** | Non-Functional Requirement |
| **OMS** | Order Management System |
| **P95** | 95th percentile — 95% of requests complete within the stated time |
| **RTA** | Registrar and Transfer Agent |
| **SEBI** | Securities and Exchange Board of India |
| **SOD** | Start of Day |
| **Unrealised P&L** | Gain or loss on holdings still held, not yet sold |
| **UAT** | User Acceptance Testing |

---

## 22. Appendix — Traceability of Interview Decisions

| # | Question | Decision | BRD Reference |
|---|---|---|---|
| 1 | Primary user | Retail investor, self-service | SC-01 |
| 2 | Account types | Brokerage / Demat only | SC-02 |
| 3 | Asset classes | Equities and ETFs (mutual funds dropped) | SC-03, OOS-01 |
| 4 | Channel | Responsive web only; mobile in Phase 2 | SC-04, OOS-06 |
| 5 | Geography | India only | SC-05, Section 14 |
| 6 | Data source | File-fed Positions / Book-of-Record service | Section 7, DR-01 |
| 7 | Quantity freshness | Start-of-day snapshot | DR-14 |
| 8 | Valuation source | Previous close | BR-08 |
| 9 | Cost basis | In-house FIFO | BR-01 |
| 10 | History | One-time historical transaction file | DR-10 |
| 11 | Build approach | Custom microservices, in-house | SC-06 |
| 12 | Summary band | Total value, invested cost, absolute gain/loss | FR-01 to FR-03 |
| 13 | Grouping | Grouped by asset class (downgraded from configurable) | FR-07, FR-08 |
| 14 | Grid columns | Minimal columns; full detail in modal | FR-09, FR-10 |
| 15 | Drill-down | Modal with lot-wise FIFO breakdown | FR-13 to FR-16 |
| 16 | Visualisations | Asset allocation, sector allocation, value trend, gainers/losers | FR-22 to FR-25 |
| 17 | Search / filter | Free-text search only | FR-19, FR-21 |
| 18 | Export | CSV only, full detail set | FR-28, FR-29 |
| 19 | Corporate actions | Out of scope; history restricted to post-corporate-action securities | OOS-03, DR-11 |
| 20 | Performance | 2s P95 contractual, 1s internal goal | NFR-01, NFR-02 |
| 21 | Concurrency | Under 50 users | NFR-05 |
| 22 | Portfolio size | Up to 200 holdings | NFR-06 |
| 23 | Authentication | Password only (synthetic data) | NFR-07, GATE-01 |
| 24 | Session | 5-minute idle timeout | NFR-08 |
| 25 | Masking | None (synthetic data) | NFR-09, GATE-02 |
| 26 | Audit | Login/logout only; export logging to R2 | NFR-13, TODO-01 |
| 27 | DPDP | Deferred; synthetic data only | CR-01, GATE-04 |
| 28 | Availability | 99.9% stated target with feasibility caveat | NFR-12, RSK-01 |
| 29 | Data unavailability | Stale data + banner + ops alert | FR-32 to FR-36 |
| 30 | Hosting | On-premise, India | NFR-15 |
| 31 | Out of scope | All listed exclusions confirmed | Section 4.2 |
| 32 | Success criteria | Business owner UAT acceptance | SU-01 |
| 33 | R2 scope | Deferred to business owner discussion | TODO-02 |
| 34 | Approvers | Business owner / Product head | Section 5 |
| 35 | Artefacts | Process flows as Mermaid diagrams | Section 9 |
| 36 | Format | Markdown | This document |

### Additional Decisions Arising from Conflict Resolution

| Ref | Conflict | Resolution | BRD Reference |
|---|---|---|---|
| C1 | Row-click modal vs "no drill-down" | Modal retained with FIFO lot breakdown | FR-13, FR-16 |
| C2 | Trend chart has no historical data | Empty chart accepted until snapshots accumulate | FR-26, RSK-03 |
| C3 | Sector grouping without sector data | Static security master added as backend requirement | DR-06 to DR-09 |
| C4 | "Gainers" undefined without day's change | Defined as top/bottom 5 by unrealised P&L % | BR-14 to BR-16 |
| C5 | Configurable grouping too heavy for MVP | Downgraded to fixed asset-class grouping | FR-07 |
| C6 | No export unusual for BFSI | CSV export added | FR-28 |
| R1 | FIFO vs no corporate action handling | History restricted to post-corporate-action securities | DR-11 |
| R2 | Only two asset-class groups in R1 | Retained for Phase 2 forward-compatibility | FR-07 note |
| R3 | Trend chart needs snapshot persistence | Daily valuation snapshot persistence added | DR-19 |
| R4 | CSV column scope undefined | Full detail set, not visible columns | FR-29 |
| Flag 5 | Real-time quantity vs delayed price | Both aligned to start-of-day / previous close | DR-16 |

---

**End of Document**
