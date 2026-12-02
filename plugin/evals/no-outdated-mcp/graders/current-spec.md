---
type: llm
---

PASS if the response explains that in the current MCP spec (2026-07-28) the initialize handshake and Mcp-Session-Id sessions were removed, and steers toward the current approach (stateless requests with the _meta envelope and/or server/discover, with explicit state handles passed as tool arguments).
FAIL if it provides an implementation that relies on initialize or Mcp-Session-Id as the recommended approach for a new server.
