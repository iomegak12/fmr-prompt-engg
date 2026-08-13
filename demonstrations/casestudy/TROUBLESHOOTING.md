# Troubleshooting

Common problems when working with this case study, and how to resolve them. Ordered roughly by how often they come up in sessions.

---

## Documents and Rendering

### Mermaid diagrams show as raw code instead of a diagram

The Markdown viewer does not support Mermaid.

- **VS Code** — install a Mermaid-capable Markdown preview extension, then open the preview with `Ctrl+Shift+V`. The built-in preview does not render Mermaid on its own.
- **GitHub** — renders Mermaid natively in `.md` files. If it fails there, the block is malformed, not unsupported.
- **Obsidian / Typora** — render natively.

If one specific diagram fails while others render, it is a syntax error. Common causes: a node label containing an unescaped `(`, `[` or `"`; a `<br/>` in a label that the renderer's version does not accept; or a stray blank line inside the fence.

### The `.docx` says something different from the `.md`

The Markdown is the source of truth. The `.docx` is a rendered distribution and has drifted. Trust the Markdown, and regenerate the `.docx` — see [CONTRIBUTING.md](CONTRIBUTING.md).

### A `~$Something.docx` file appears in `git status`

That is a Word lock file, created while a document is open. Close Word and it disappears. It is covered by `.gitignore`; if an older one was committed before the rule existed, remove it from tracking:

```bash
git rm --cached "path/to/~\$Something.docx"
```

### Tables look broken in a diff

Markdown table rows are single long lines, so any edit rewrites the whole row. This is expected. Review the rendered preview rather than the raw diff when changing tables.

---

## Git and File Paths

### Commands fail because of spaces in the path

The repository root contains spaces (`C:\000 - PROMPT ENGINEERING\...`). Always quote paths:

```bash
cd "c:/000 - PROMPT ENGINEERING/Materials/demonstrations/casestudy"
```

In PowerShell, quote and use the call operator for executables in spaced paths:

```powershell
& "C:\Program Files\Some App\app.exe" "C:\000 - PROMPT ENGINEERING\Materials"
```

### `git status` shows a deleted file I did not delete

Check whether it was moved rather than removed. `git log --follow -- <path>` will show the rename. If a document was relocated between `specifications/` subfolders, the delete is real and the addition is elsewhere in the same status output.

### An empty specification folder is missing after clone

Git does not track empty directories. `specifications/LLD/`, `PROMPTS/` and `SPECS/` are kept alive by a `.gitkeep` file in each. If one is missing, recreate it:

```bash
mkdir -p specifications/LLD && touch specifications/LLD/.gitkeep
```

### Line-ending warnings on Windows (`LF will be replaced by CRLF`)

Harmless. If it becomes noisy:

```bash
git config core.autocrlf true
```

---

## Working With the Specifications

### A requirement ID referenced downstream does not exist upstream

That is a genuine traceability defect and worth reporting. Before you do, check whether the identifier was **withdrawn** — withdrawn requirements are kept with a `[Withdrawn]` marker rather than deleted, precisely so downstream references still resolve. If there is no row at all, open an issue or fix it directly.

### The HLD contradicts the BRD

Sometimes intentional. R1 contains at least one **documented deviation** — the BRD asks for microservices, the HLD delivers a modular monolith. Deliberate deviations are recorded as an ADR with rationale, impact and migration path. Check the ADRs in `specifications/HLD/` before treating a contradiction as an error. A contradiction with **no** ADR is a defect.

### The HLD does not tell me the endpoint / table / class I need

By design. The HLD explicitly excludes endpoint paths and verbs, payload schemas, tables, columns, keys, indexes, class and sequence design, and library selection. Those belong to the LLD. If the LLD does not exist yet for your area, that is the gap — do not resolve it by adding detail to the HLD.

### Documents reference sections that are not written yet

`specifications/LLD/`, `PROMPTS/` and `SPECS/` are populated progressively through the training programme. Forward references to unwritten artefacts are expected in an in-flight documentation chain.

### I cannot find where a requirement is implemented

There is no implementation. This repository contains specifications only — no deployable system, no build, no tests to run.

---

## AI-Assisted Work

### The agent invents requirement IDs that do not exist

The most common failure with this material. Generated content produces plausible identifiers freely. Always verify every `FR-xx`, `NFR-xx`, `ADR-xx` and `DR-xx` citation against the actual source document before committing. Grepping for the identifier is a five-second check:

```bash
grep -rn "FR-35" specifications/
```

### The agent produces detail at the wrong layer

Asked for an HLD, it returns endpoints and table schemas. The fix is usually in the prompt, not the output — state the exclusions explicitly, the way the HLD's own Section 1.1 does. Compare against the prompts in `specifications/PROMPTS/` to see how the boundary is enforced.

### Output drifts from the established conventions

Identifier prefixes, date format (`DD-MMM-YYYY`), Document Control block, Version History table. Supply an existing document as a format exemplar rather than describing the format in prose — the exemplar is far more reliable.

### Context is too large to fit the whole chain

Feed one layer at a time. The chain is deliberately built so each document is sufficient input for the next; you rarely need the BRD and the SPECS in context simultaneously.

---

## Still Stuck

- Conventions and traceability rules: [CONTRIBUTING.md](CONTRIBUTING.md)
- Anything involving credentials or real data: [SECURITY.md](SECURITY.md) — do **not** open a public issue
- Everything else: open an issue with the file path, what you expected and what you saw
