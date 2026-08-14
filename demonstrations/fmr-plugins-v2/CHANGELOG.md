# Changelog

All notable changes to `fmr-plugin-v2` are documented here.
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-08-14

### Added

- `fmr-code-review` skill — 26-rule Node.js/Express code-quality checklist (`CQ-001`…`CQ-026`).
- `fmr-security-review` skill — 68-rule OWASP-aligned Express vulnerability catalogue.
- `fmr-ticketing` skill — severity model and the only component that talks to the
  FMR Developer Ticket Management MCP server. Dedupes before filing.
- Three specialist review agents: `fmr-injection-hunter`,
  `fmr-perf-query-reviewer`, `fmr-api-contract-reviewer`.
- Four slash commands: `/fmr-code-review`, `/fmr-security-review`,
  `/fmr-review-all`, `/fmr-tickets`.
- Advisory commit hooks that capture the staged diff and re-enter the session to
  review it. They never block a commit.
- Opt-in native git `post-commit` hook installer for commits made outside
  Claude Code.
