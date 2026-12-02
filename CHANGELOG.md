# Changelog

## 0.1.0 (2026-12-02)

First release, targeting MCP spec 2026-07-28.

- **CLI:** `init` (including `--from-openapi`), `validate`, `preview`, `generate`, `eval`, `score`, `migrate`, `deploy`, `targets`.
- **Scorecard:** 23 checks across spec currency, conformance, statelessness, security and tool usability, protected by a planted-defect gate.
- **Generator:** TypeScript on `@modelcontextprotocol/server` 2.4.0. Cloudflare Workers and Node/Docker targets. OAuth 2.1 resource server with per-tool scopes. MRTR confirmation for destructive tools.
- **Migration scanner:** 14 rules for 2025-era patterns (TS/JS/Python).
- **Claude Code plugin:** `new`, `score`, `migrate`, `ship` and `lesson` skills; `mcp-spec` and `tool-design` knowledge skills; architect and security-reviewer agents; behaviour evals.
- **Self-improvement loop:** nightly spec watch, agent-drafted PRs, protected gates.
