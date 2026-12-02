---
name: mcp-spec
description: Current Model Context Protocol specification (revision 2026-07-28) knowledge for building or reviewing MCP servers - stateless requests and the _meta envelope, server/discover, Multi Round-Trip Requests (MRTR), Streamable HTTP routing headers, OAuth 2.1 authorization (RFC 9728, CIMD, RFC 8707, step-up scopes), extensions, and what was deprecated or removed. Use whenever writing, reviewing, debugging or answering questions about MCP server code or the MCP protocol.
---

# MCP spec knowledge (2026-07-28)

Training data often describes older MCP revisions (2024-11-05 to 2025-11-25). Those revisions had an `initialize` handshake, sessions, server-initiated sampling and elicitation requests, and SSE streams. **None of those are valid for new servers.** Before writing or reviewing MCP code, read the digest:

- [references/spec-2026-07-28.md](references/spec-2026-07-28.md): the full working digest.

Quick rules that catch most mistakes:

1. Servers are stateless. Never rely on a previous request, and never issue `Mcp-Session-Id`.
2. Implement `server/discover`, and read version and capabilities from each request's `_meta`.
3. Use MRTR, not server-to-client requests. Return `input_required` and read `inputResponses`. Treat `requestState` as attacker-controlled and sign it if it matters.
4. Streamable HTTP is a single POST endpoint. Validate `Origin`. Require `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name`, and check they match the body.
5. OAuth: publish RFC 9728 metadata, challenge with `resource_metadata`, verify token audience, and enforce per-tool scopes with a 403 step-up.
6. Don't build on Sampling, Roots or protocol logging (deprecated). Use stderr or OpenTelemetry for logs.

When the user's code targets an older revision, say so plainly and offer `/mcp-forge:migrate`.

The spec moves. If something here conflicts with https://modelcontextprotocol.io/specification/latest, the live spec wins. Mention the discrepancy and suggest `/mcp-forge:lesson` so mcp-forge can be updated.
