# Changelog

## Unreleased

- **Security fix (generated OAuth servers):** per-tool scope checks now read the tool name from the request body instead of the `Mcp-Name` header. Previously, a 2025-era request (which carries no routing headers the SDK validates) could call a tool its token lacked the scope for. Regenerate OAuth servers with `mcp-forge generate`. Covered by e2e tests, including a mutation check.
- **Public tools:** `public: true` on a tool lets anonymous modern clients discover and call it on an OAuth server. 2025-era clients must still authenticate.
- **Scorecard:** detects servers with both public and protected tools (from their protected resource metadata) and runs the auth checks without a token. An OAuth error body is no longer mistaken for a JSON-RPC error. A 401 on a probe now counts as "needs a token", not a failure.
- Generated servers pass non-POST requests to the SDK (405) before the auth gate.
- Scorecard: public servers whose tools are all annotated read-only no longer get the "requires authentication" warning.
- Package subpath exports: `mcp-forge/score`, `mcp-forge/checks`, `mcp-forge/migrate-rules` (Workers-friendly, no Node or Anthropic SDK imports).

## 0.1.0 (2026-12-02)

First release, targeting MCP spec 2026-07-28.

- **CLI:** `init` (including `--from-openapi`), `validate`, `preview`, `generate`, `eval`, `score`, `migrate`, `deploy`, `targets`.
- **Scorecard:** 23 checks across spec currency, conformance, statelessness, security and tool usability, protected by a planted-defect gate.
- **Generator:** TypeScript on `@modelcontextprotocol/server` 2.4.0. Cloudflare Workers and Node/Docker targets. OAuth 2.1 resource server with per-tool scopes. MRTR confirmation for destructive tools.
- **Migration scanner:** 14 rules for 2025-era patterns (TS/JS/Python).
- **Claude Code plugin:** `new`, `score`, `migrate`, `ship` and `lesson` skills; `mcp-spec` and `tool-design` knowledge skills; architect and security-reviewer agents; behaviour evals.
- **Self-improvement loop:** nightly spec watch, agent-drafted PRs, protected gates.
