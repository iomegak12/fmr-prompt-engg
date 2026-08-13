# Contributing

Thanks for improving the PortGate case study. This repository holds **specification documents**, not application code, so the rules here are about document discipline rather than build tooling.

---

## What Contributions Are Wanted

Most valuable first:

1. **Traceability fixes** — a requirement referenced in the HLD that does not exist in the BRD, an `FR-xx` with no downstream design, a broken cross-reference. These are the highest-value corrections.
2. **Layer-leak corrections** — an HLD that names a table, a BRD that names a framework.
3. **Factual and domain errors** — incorrect FIFO cost-basis treatment, wrong Indian market conventions, misused depository terminology.
4. **Clarity** — an ambiguous requirement that two readers would build differently.
5. **New artefacts** — LLD sections, SPECS, PROMPTS that extend the chain.

Not wanted: reformatting for its own sake, tone changes, or expanding R1 scope. Scope is a business-owner decision, and the exclusions in BRD Section 4.2 are pedagogically deliberate.

---

## The Layering Rule

Every document stays in its own layer. This is the single most important convention here.

| Document | May specify | Must **not** specify |
|---|---|---|
| **BRD** | Business objectives, scope, functional and non-functional requirements, assumptions, risks | Architecture style, technology, frameworks, APIs, data models |
| **HLD** | Architecture style, logical decomposition, component responsibilities, data architecture and storage *type*, integration style, deployment topology, decisions and risks | Endpoint paths and verbs, request/response payloads, tables, columns, keys, indexes, classes, sequence design, library selection, infrastructure sizing |
| **LLD** | Endpoints, contracts, schemas, entities, classes, sequences, chosen libraries | Business rationale (cite the BRD instead) |
| **SPECS** | File-by-file build instructions an agent can execute | Anything not already decided upstream |

If a change requires you to state something the layer forbids, the correct fix is upstream, not an exception here.

---

## Identifier Conventions

Stable identifiers are what make traceability possible. Never renumber an existing identifier — retire it instead.

| Prefix | Meaning | Lives in |
|---|---|---|
| `BO-xx` | Business objective | BRD |
| `SC-xx` | In-scope item | BRD |
| `OOS-xx` | Out-of-scope item | BRD |
| `PS-xx` | Problem statement | BRD |
| `FR-xx` | Functional requirement | BRD |
| `NFR-xx` | Non-functional requirement | BRD |
| `DR-xx` | Data requirement | BRD |
| `AS-xx` | Assumption | BRD |
| `BR-xx` | Business rule | BRD |
| `SU-xx` | Success criterion | BRD |
| `RSK-xx` | Risk | BRD / HLD |
| `ADR-xx` | Architecture decision record | HLD |

To remove a requirement, mark it `[Withdrawn — R1.x]` and keep the row. Downstream documents may still reference it, and a silently vanished identifier is far worse than a visibly retired one.

Every HLD component, ADR and LLD contract cites the BRD reference(s) it satisfies. Every deviation from the BRD is recorded as an ADR with rationale, impact and migration path — never as a silent change.

---

## Document Conventions

- **Markdown is the source of truth.** `.docx` files are rendered distributions. Never edit a `.docx` and expect it to survive; regenerate it from Markdown.
- **Filenames:** `<TYPE>_<Subject>_R<release>.md` — e.g. `HLD_Customer_Portfolio_Holdings_Dashboard_R1.md`. Distribution copies carry the `PortGate_` prefix.
- **Diagrams:** Mermaid, inline in the Markdown. No binary image files for anything a diagram-as-code block can express.
- **Tables** for anything enumerable — requirements, risks, decisions. Prose for rationale only.
- **Every document opens** with a Document Control block and a Version History table.
- **Dates:** `DD-MMM-YYYY` (e.g. `13-Aug-2026`). Absolute dates only; never "last week" or "recently".
- **Currency:** ₹ with Indian conventions, matching the BRD.
- Keep one sentence per line where a paragraph is likely to be revised — it makes diffs readable.

---

## Making a Change

1. Branch from `main`: `git checkout -b docs/<short-description>`.
2. Make the change in the Markdown source.
3. Bump the **Version History** table in every document you touched, with date, author and a one-line change summary.
4. Add an entry to [CHANGELOG.md](CHANGELOG.md) under `Unreleased`.
5. Verify traceability: every identifier you cited exists; every identifier you added is referenced somewhere downstream or explicitly noted as not yet designed.
6. Confirm Mermaid blocks render.
7. Commit with a scoped message: `docs(hld): correct ADR-04 rationale for compute-on-write`.
8. Open a pull request describing **which layer** changed and **what downstream artefacts** are now stale.

### Regenerating `.docx` Distributions

Distribution copies are committed deliberately (the `.gitignore` allows them) so stakeholders without a Markdown viewer can review. Regenerate from the Markdown source and commit the result in the **same** pull request as the Markdown change, so the two never drift.

---

## Review

- Documentation changes: one reviewer.
- Changes to a BRD requirement, an ADR, or anything altering scope: business-owner acknowledgement, per BRD Section 5.
- Changes that make a downstream document stale: the pull request must say so explicitly, and either fix it or open a follow-up issue.

---

## Ground Rules

- **Synthetic data only.** Never commit real customer data, real ISINs tied to real holdings, real names, account numbers or PAN. See [SECURITY.md](SECURITY.md).
- **No secrets.** Nothing here requires credentials. If you find one committed, follow the disclosure process in SECURITY.md.
- Be constructive in review — see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

Stuck? See [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
