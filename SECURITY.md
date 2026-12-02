# Security policy

Report vulnerabilities privately through GitHub's **Report a vulnerability** button (Security → Advisories), not in public issues.

In scope:
- The `mcp-forge` CLI.
- The Claude Code plugin in `plugin/`.
- **The security of servers mcp-forge generates.** A generated server that accepts tokens it should reject, skips Origin validation, or leaks data is a vulnerability in mcp-forge.

`mcp-forge score` sends deliberately malformed requests to the URL you give it. Only score servers you own or are allowed to test.
