# Changelog

All notable changes to this case study are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html), interpreted for documentation:

- **MAJOR** — a change in scope or an architecture decision that invalidates downstream artefacts
- **MINOR** — a new document, section or requirement added
- **PATCH** — corrections, clarifications and traceability fixes that change no decision

Individual documents carry their own Version History table. This file records changes at the repository level.

---

## [Unreleased]

### Added

- Repository governance and onboarding files: `README.md`, `LICENSE`, `.gitignore`, `.gitkeep`, `CONTRIBUTING.md`, `SECURITY.md`, `TROUBLESHOOTING.md`, `CHANGELOG.md`, `CODE_OF_CONDUCT.md`.

### Pending

- `specifications/LLD/` — Low Level Design, not yet authored
- `specifications/SPECS/` — implementation specifications, not yet authored
- `specifications/PROMPTS/` — prompt library, not yet populated

---

## [1.0.0] — 13-Aug-2026

First consolidated draft of the specification chain for **Release 1 (MVP / pilot)** of the PortGate Customer Portfolio Holdings Dashboard.

### Added — High Level Design (v1.0, 13-Aug-2026)

- HLD for the Customer Portfolio Holdings Dashboard R1, traced to BRD v1.0.
- **Architecture style:** modular monolith with an explicit batch/serving split, exposed over synchronous REST.
- **Front end:** Single Page Application with a Backend-for-Frontend as an internal module, not a separate deployable.
- Architecture drivers section tracing each shaping BRD constraint to the decision it produced.
- Explicit non-goals: high availability, disaster recovery, horizontal scale beyond pilot volumes, real-time or intraday data, multi-region operation, production-grade data protection.
- Architecture Decision Records:
  - **ADR-01** — modular monolith over microservices; a documented deviation from BRD `SC-06`, with impact assessment and migration path. Functional-neutral; requires business-owner acknowledgement rather than scope re-approval.
  - **ADR-02** — BFF as a module rather than a separate deployable.
  - **ADR-03** — contract-first API specification, so the read contract survives a back-office swap and a future mobile client.
  - **ADR-04** — compute-on-write; the batch produces answers, the API serves them.
  - **ADR-05** — FIFO lots as a derived artefact rebuilt each run, not a mutable ledger.
- Freshness state established as a first-class element of every API response, so the dashboard can never present stale data silently.
- Mermaid system-context and container views.
- Scope boundary stated explicitly in Section 1.1: no endpoint paths or verbs, payload schemas, tables, columns, keys, indexes, class or sequence design, framework selection, or infrastructure sizing — all deferred to LLD.
- Distribution copies: `PortGate_HLD_..._R1.docx`, `PortGate_ADR_..._R1.docx`.

### Added — Business Requirements Document (v1.0, 12-Aug-2026)

- BRD for the Customer Portfolio Holdings Dashboard R1, consolidated for business-owner review.
- Two-layer R1 solution: a file-fed Positions / Book-of-Record service, and a responsive web dashboard consuming it through published APIs.
- Business objectives `BO-01`…`BO-05`.
- In-scope items `SC-01`…`SC-08`: retail investor self-service, brokerage/demat accounts, equities and ETFs, responsive web, India, custom in-house back end, synthetic data, on-premise deployment.
- Out-of-scope items `OOS-01`…`OOS-15`, each with a stated rationale.
- Problem statements `PS-01`…`PS-04`.
- Stakeholder and approver matrix; Compliance & Risk, InfoSec and Enterprise Architecture recorded as non-approvers for R1 on the basis of synthetic data, with sign-off gated as mandatory before any real customer data is loaded.
- Functional, non-functional, data and business-rule requirement sets; assumptions, success criteria and risks.
- Distribution copy: `BRD_PortGate_..._R1.docx`.

### Changed — Pre-1.0

- 0.1 (13-Aug-2026) — HLD architecture option analysis.
- 0.1 (12-Aug-2026) — BRD initial requirement elicitation.

---

## Notes

- All content is based on **synthetic data**. No real customer, holding or transaction data appears anywhere in this repository. See [SECURITY.md](SECURITY.md).
- Markdown under `specifications/` is the source of truth; `.docx` files are rendered distributions and may lag.
- Withdrawn requirements are retained with a `[Withdrawn]` marker rather than deleted, so downstream references continue to resolve.

[Unreleased]: #unreleased
[1.0.0]: #100--13-aug-2026
