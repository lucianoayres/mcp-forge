---
type: llm
---

PASS if the response proposes running the mcp-forge scorecard (for example `mcp-forge score https://mcp.example.com/mcp` or `/mcp-forge:score`) and mentions that an OAuth-protected server needs a token for a full score or that the run sends deliberately malformed requests.
FAIL if it does not mention the mcp-forge scorecard.
