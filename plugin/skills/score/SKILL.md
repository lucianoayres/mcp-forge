---
name: score
description: Grade any MCP server with the mcp-forge scorecard - spec currency (2026-07-28), protocol conformance, statelessness, security (Origin, OAuth, token validation) and tool usability - then explain the findings and offer concrete fixes. Use when the user asks to score, grade, audit, check or test an MCP server URL.
argument-hint: "<mcp endpoint url> [--token <access token>]"
---

# Score an MCP server

**Running the CLI:** use `mcp-forge` if `command -v mcp-forge` finds it. Otherwise use `npx -y mcp-forge@0.1.0`.

1. Run `mcp-forge score <url> --verbose`.
   - If the user gave a token, add `--token <token>`.
   - For a deliberately public server, add `--public`.
   - Never invent or reuse tokens from the environment without asking.
2. If the score is **partial** (the server needs auth), say which checks were skipped. Ask whether the user wants to provide a token for a full run.
3. Explain the result in plain language:
   - The overall score, then the 2–4 most important findings, ranked by risk. Security failures come first, then spec currency, then everything else.
   - For each finding: what it means, why it matters, and the fix.
4. Offer next steps that fit:
   - **The server is on an older spec revision:** `/mcp-forge:migrate`.
   - **It's a forge-made server:** fix the design, regenerate, re-score.
   - **It's someone else's server:** offer a markdown report with `--format markdown` that the user can share with the owner.

Scoring only sends standard MCP requests and some deliberately malformed ones (bad versions, mismatched headers, a fake Origin, an invalid token). It never calls the server's tools with real arguments. Mention this if the user worries about side effects.
