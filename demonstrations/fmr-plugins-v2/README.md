# fmr-plugin-v2

Node.js / Express code-quality and security review for Claude Code — on demand, or
advisorily on every commit — with MEDIUM and HIGH findings filed automatically as
developer tickets.

## What it does

Two review disciplines, encoded as skills so they run the same way every time:

| Skill | Encodes | Rule ids |
|---|---|---|
| `fmr-code-review` | A 26-item Node.js code-quality checklist — dependency hygiene, async error handling, secrets in `.env`, Helmet, bcrypt, PM2, indexes, `Promise.all`, MongoDB aggregation ordering, formatting | `CQ-001`…`CQ-026` |
| `fmr-security-review` | A 68-item OWASP-aligned Express vulnerability catalogue — authn/authz, injection (SQL, NoSQL, command, prototype pollution), config & secrets, transport/CORS/SSRF, resource limits, supply chain, logging, business logic, runtime | `SEC-*` |

Findings at MEDIUM or above become tickets. LOW findings are reported inline only,
so the ticket queue stays worth reading.

## Install

```
/plugin marketplace add iomegak12/fmr-plugin-v2
/plugin install fmr-plugin-v2@fmr-plugin-v2
```

To install from a local checkout instead:

```
/plugin marketplace add /path/to/fmr-plugins-v2
/plugin install fmr-plugin-v2@fmr-plugin-v2
```

## Commands

| Command | Arguments | What it does |
|---|---|---|
| `/fmr-code-review` | `[path \| --staged \| --all]` | Quality checklist, then files MEDIUM+ findings |
| `/fmr-security-review` | `[path \| --staged \| --all]` | Security audit, then files MEDIUM+ findings |
| `/fmr-review-all` | `[path \| --staged \| --all] [--file-only] [--no-file]` | Both, merged and deduped, filed in one pass |
| `/fmr-tickets` | `[open \| stats \| mine \| <text>]` | Lists tickets this plugin raised |

With no argument, the review targets the staged diff, falling back to unstaged
changes, then to the whole repository.

## Ticketing (optional)

Ticket filing uses an **FMR Developer Ticket Management** MCP server over
streamable HTTP. The plugin ships pointing at `http://localhost:8005/mcp`;
override with:

```bash
export FMR_MCP_URL="http://your-host:8005/mcp"
```

**Reviews work fully without it.** If the server is unreachable, the review still
runs, prints every finding, and shows the exact tickets it *would* have filed —
nothing crashes and nothing is half-written. Start the server and re-run with
`--file-only` to file them.

Before filing, the plugin searches for an existing OPEN or IN_PROGRESS ticket with
the same fingerprint and updates that one rather than creating a duplicate.

## Commit hooks

Hooks are **advisory and never block a commit**.

When Claude Code runs `git commit`, the staged diff is captured before the commit
and reviewed after it. Findings and filed tickets come back into the conversation
once the commit has already succeeded. Commits touching no JavaScript/TypeScript,
`package.json`, or `.env*` files are skipped entirely.

Add this to the target project's `.gitignore`:

```
.fmr/
```

### Commits made outside Claude Code

Plugin hooks only see commits Claude Code itself runs. To also cover commits made
from a terminal or your editor's Git panel, opt in to a native git hook:

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/install-native-git-hook.sh" /path/to/your/repo
```

This installs a `post-commit` hook that records the diff to `.fmr/`, which the next
Claude Code session picks up. It is never installed automatically — writing into
your `.git/hooks` uninvited is not something a plugin should do.

## Agents

Three read-only specialists the skills delegate to. None of them file tickets;
that stays centralised in `fmr-ticketing` so dedup logic lives in one place.

- **`fmr-injection-hunter`** — every path from `req.*` to a sink: SQL/NoSQL
  injection, command injection, path traversal, prototype pollution, SSTI, unsafe
  deserialization, ReDoS, mass assignment.
- **`fmr-perf-query-reviewer`** — N+1 and sequential-await patterns, missing
  indexes, unbounded pagination, aggregation pipeline ordering, unclosed
  connections, missing timeouts.
- **`fmr-api-contract-reviewer`** — centralised error handling, operational vs
  programmer errors, stack-trace leakage, status-code correctness, excessive data
  exposure, unhandled rejections.

## Trust model

Everything runs inside your session against your local files. The plugin makes no
outbound network calls except to the ticket server URL you configure. The agents
are read-only; no review path edits your code.

Findings are verified against the full file before being filed — a candidate is
discarded rather than downgraded if no concrete failure scenario can be shown.
This is deliberate: a queue of speculative tickets is worse than no queue.

## License

MIT — see [LICENSE](LICENSE).
