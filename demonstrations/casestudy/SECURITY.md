# Security Policy

## Scope of This Document

This repository contains **specification and training documents** for the PortGate Customer Portfolio Holdings Dashboard case study. It ships no running service, no deployable artefact and no production configuration.

There are therefore two distinct security concerns, and they should not be confused:

1. **Repository security** — what must never be committed here, and how to report it if something was.
2. **Security described *within* the specifications** — the posture R1 designs for, and the controls explicitly deferred.

---

## 1. Repository Security

### Never Commit

| Category | Examples |
|---|---|
| Real customer data | Names, addresses, email, phone, PAN, Aadhaar, demat or client IDs, holdings tied to a real person |
| Real financial records | Actual broking statements, real transaction histories, live position files |
| Credentials | Passwords, API keys, tokens, private keys, certificates, connection strings |
| Internal infrastructure detail | Real hostnames, internal IPs, VPN or bastion detail, production endpoints |
| Third-party confidential material | Vendor contracts, licensed data feeds, NDA-covered documents |

**All data in this repository is synthetic.** ISINs, customer identifiers, holdings, prices and transaction files exist to illustrate structure. Any resemblance to a real portfolio is unintended — and if you find one, report it.

### Reporting a Problem

If you find committed secrets, real personal data, or any other sensitive material:

- **Do not open a public issue or pull request.** A public report tells everyone exactly where to look.
- Email **jd.ramkumar@gmail.com** with the file path, what you found, and the commit if you know it.
- Expect acknowledgement within **5 working days**.

If a real credential is committed, assume it is compromised. Rotate it first, then worry about the repository history.

### Handling

| Step | Action |
|---|---|
| 1 | Acknowledge the report |
| 2 | Confirm and assess exposure |
| 3 | Rotate any credential, notify any affected party |
| 4 | Remove from HEAD; purge history where the material warrants it |
| 5 | Add a `.gitignore` rule or check so the class of mistake cannot recur |

Because this repository holds documents rather than executable code, there is no supported-versions matrix and no security patch stream. Fixes land on `main`.

---

## 2. Security Within the Specification

**This is a documented posture, not a recommendation to copy into production.**

R1 runs on synthetic data, on-premise, in a single Indian data centre, for a pilot population under 50 users. That premise is the *only* reason the following relaxations are acceptable:

- Relaxed authentication
- No data masking
- No export audit trail
- No high availability or disaster recovery
- No production-grade data protection controls

These are **gated deferrals, not omissions**. The specifications state the gate explicitly: Compliance & Risk, Information Security and Enterprise Architecture sign-off becomes **mandatory before any real customer data is loaded**. See BRD Section 15 and HLD Section 15.

### If You Are Reusing This Design

Do not carry the R1 security posture forward. Before real data touches any system built from these specifications, at minimum:

- Reinstate full authentication and session management to your organisation's standard
- Add authorisation checks on every read path — a holdings API is a direct PII disclosure surface
- Add audit logging for access and export
- Apply masking and data-classification handling to holdings, cost basis and identifiers
- Complete the InfoSec, Compliance and Enterprise Architecture reviews the specification defers
- Revisit the transport, storage and key-management decisions, which R1 deliberately does not optimise

Treating a pilot's relaxations as a production baseline is the failure mode this section exists to prevent.

---

## AI-Assisted Contributions

These specifications are used as input to AI coding agents. Two consequences:

- **Prompts and specification text are instructions to an agent.** Do not add content that would direct an agent to exfiltrate data, disable controls, or reach external services. Treat a specification file the way you would treat code.
- **Review generated output before committing it.** Generated content can invent plausible-looking identifiers, requirements and citations. Verify every cross-reference against the source document — see the traceability rules in [CONTRIBUTING.md](CONTRIBUTING.md).
