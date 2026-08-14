# PortGate — Customer Portfolio Holdings Dashboard (Case Study)

A **specification-driven case study** used in the *Prompt and Agentic AI Engineering* training programme. It follows a single greenfield engagement — a retail investor portfolio holdings dashboard for a fictional broking firm, **PortGate** — from business requirements through architecture, low-level design and implementable specifications.

The point of the case study is **not** the dashboard. It is the *documentation chain*: how a business need is progressively refined into artefacts precise enough for an AI coding agent to build from, and how each downstream artefact traces back to the one above it.

---

## What Is In Here

| Artefact | Meaning | Answers |
|---|---|---|
| **BRD** | Business Requirements Document | *What* does the business need, and why? |
| **HLD** | High Level Design | *How* is it shaped — architecture, decomposition, decisions, risks? |
| **LLD** | Low Level Design | *How* exactly — endpoints, schemas, classes, contracts? |
| **SPECS** | Implementation specifications | *What* does an agent build, file by file? |
| **PROMPTS** | The prompts that produced the above | *How* was each artefact elicited? |

Each layer is a deliberate narrowing. The BRD refuses to name technology. The HLD refuses to name endpoints and tables. The LLD supplies them. This separation is the teaching point — an artefact that leaks detail from the layer below it is a defect, not a bonus.

---

## Repository Layout

```
casestudy/
├── specifications/
│   ├── BRD/        Business Requirements Document (R1)
│   ├── HLD/        High Level Design + Architecture Decision Records
│   ├── LLD/        Low Level Design
│   ├── UIUX/       Mock-ups and the design token block
│   ├── PROMPTS/    Prompts used to generate each artefact
│   └── SPECS/      Build-ready implementation specifications
├── backend/        Node.js 20 modular monolith — serve / batch / migrate
├── frontend/       Angular 17 SPA, served by NGINX
├── ops/            Prometheus rules, Grafana dashboards, OTLP collector config
├── data/           inbound / archive / reject drop directories
├── docker-compose.yml
├── QUICKSTART.md   numbered commands: clean machine to all tests green
├── RUNBOOK.md      how to start, load, demonstrate and diagnose it
├── CHANGELOG.md
├── CODE_OF_CONDUCT.md
├── CONTRIBUTING.md
├── LICENSE
├── README.md
├── SECURITY.md
└── TROUBLESHOOTING.md
```

Markdown (`.md`) is the **source of truth**. The `.docx` files are rendered distributions for stakeholder review and may lag behind the Markdown.

---

## The Case Study in One Paragraph

Retail investors have no consolidated digital view of their equity and ETF holdings. No back-end service, positions store or security master exists. Release 1 therefore delivers two things together: a **file-fed Positions / Book-of-Record service** that ingests a daily start-of-day holdings file plus a one-time historical transaction file, reconstructs FIFO lots, and computes cost basis, current value and unrealised P&L; and a **responsive web dashboard** that consumes it over a published API. R1 runs on **synthetic data only**, on-premise in India, for a pilot population under 50 users. Its purpose is to prove the capability, secure UAT acceptance, and establish an API contract a production back-office can later serve unchanged.

**Architecture in R1:** a modular monolith with an explicit batch-versus-serving split, exposed over synchronous REST, with a Backend-for-Frontend as an internal module. This is a documented deviation from the BRD's stated preference for microservices — see the ADRs in `specifications/HLD/`.

---

## Reading Order

0. [QUICKSTART.md](QUICKSTART.md) — if you would rather see it running first; [RUNBOOK.md](RUNBOOK.md) once it is.
1. `specifications/BRD/` — start here. Note what it deliberately excludes.
2. `specifications/HLD/` — read Section 2 (drivers) and the ADRs before the diagrams.
3. `specifications/LLD/` — the contracts and schemas.
4. `specifications/SPECS/` — what a coding agent would actually receive.
5. `specifications/PROMPTS/` — then reread the chain knowing how it was produced.

Diagrams are Mermaid, embedded in the Markdown. Any Mermaid-aware viewer (GitHub, VS Code with a Mermaid extension, Obsidian) will render them.

---

## Using This as a Training Exercise

Suggested exercises, in increasing difficulty:

- **Trace a requirement.** Pick any `FR-xx` in the BRD and follow it to its HLD component, its LLD contract and its SPEC. Where does the trail break?
- **Break a layer.** Find a place where the HLD names something it should not (a library, a table, a verb). Argue whether it is a leak or a necessary anchor.
- **Reverse the chain.** Given only the SPECS, reconstruct the BRD requirement. What information was lost?
- **Change scope.** Move one item from Out-of-Scope into scope. Enumerate every artefact that must change.
- **Rewrite a prompt.** Take a prompt from `PROMPTS/`, degrade it deliberately, regenerate, and compare the output.

---

## Status and Scope

- **Release:** R1 (MVP / pilot)
- **Data:** synthetic only — no real customer data, ever
- **Deployment:** on-premise, single data centre, India
- **Not production-ready:** no HA, no DR, relaxed authentication, no data-protection controls. These are gated, not forgotten — see BRD Section 15 and HLD Section 15.

This repository contains the specification chain **and a working implementation built from it** — a Node.js modular monolith, an Angular SPA and a Docker Compose stack. See [RUNBOOK.md](RUNBOOK.md) to start it.

The implementation exists to close the loop on the teaching point: an artefact chain is only as good as what can actually be built from it, and several of the defects found during the build trace back to ambiguities in the documents above. Those are recorded in [CHANGELOG.md](CHANGELOG.md).

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the document conventions, traceability rules and review flow. Participant contributions are welcome — especially corrections to traceability gaps.

## License

[MIT](LICENSE). Course materials and specifications may be reused with attribution.
