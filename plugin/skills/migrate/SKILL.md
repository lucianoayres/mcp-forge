---
name: migrate
description: Migrate an MCP server to the current spec revision (2026-07-28) - find 2025-era patterns (v1 TypeScript SDK, sessions, initialize handling, server-initiated sampling/elicitation/roots, HTTP+SSE, protocol logging, resources/subscribe) and fix them step by step with tests. Works on any TypeScript, JavaScript or Python server; forge-made servers can be regenerated automatically. Use when the user wants to upgrade, migrate or modernise an MCP server.
argument-hint: "[path to the server project]"
---

# Migrate an MCP server to 2026-07-28

Load the `mcp-spec` skill first.

**Running the CLI:** use `mcp-forge` if `command -v mcp-forge` finds it. Otherwise use `npx -y mcp-forge@0.1.0`.

1. **Baseline.** If the server can run locally, start it and run `mcp-forge score <url> --verbose`. Save the score.
2. **Scan.** Run `mcp-forge migrate <dir>` and list the findings by severity.
3. **Forge-made server** (it has `.forge/lock.json`): run `mcp-forge migrate <dir> --apply`, then `npm install && npm test`. Re-apply any hand-edited files listed as conflicts by moving the custom logic into `src/tools/`.
4. **Hand-written server:** make a plan, one finding at a time, and confirm it with the user. Migrate in this order:
   1. SDK upgrade. TS: `@modelcontextprotocol/sdk` becomes `@modelcontextprotocol/server` v2 with `createMcpHandler` (it serves 2025 clients too, through `legacy: 'stateless'`). Python, Go, C#: the current Tier 1 SDK release.
   2. Remove sessions. Move any per-session state into explicit, user-bound handles passed as tool arguments.
   3. Replace server-initiated `elicitInput`, `createMessage` and `listRoots` with MRTR (`inputRequired(...)` plus `acceptedContent(...)` in TS).
   4. Change transport: HTTP+SSE becomes Streamable HTTP. Add `Origin` validation.
   5. Logging: replace protocol logging with stderr or OpenTelemetry.
   6. Clean-ups: `resources/subscribe` becomes `subscriptions/listen`; error `-32002` becomes `-32602`; delete `ping` handlers.
   7. Auth (if HTTP): RFC 9728 metadata, an audience check, per-tool scopes.
5. **Test-first** for each step: write or adjust a test that pins the new behaviour, change the code, then run the suite.
6. **Verify.** Run `mcp-forge migrate <dir> --check` (it must exit 0) and re-score. Show the before and after scores.

Never delete user code you don't understand. Ask instead. Keep commits small: one migration step per commit, if the user wants commits.
