# mcp-forge

> Design, build, test, secure, deploy and **keep up to date** production-grade MCP servers.

**Status: pre-alpha, in the design phase.** Nothing here is ready to use yet.

## What it is

`mcp-forge` is an open-source toolkit and Claude Code plugin. It guides you through the whole life of a [Model Context Protocol](https://modelcontextprotocol.io) server, targeting the current spec revision (**2026-07-28**, stateless core):

| Stage | What you get | Gate |
|---|---|---|
| **Design** | Your tools rendered exactly as the model sees them, plus a "do you even need an MCP server?" check | You approve the design |
| **Build** | A stateless server generated from tested reference templates | Typecheck and unit tests pass |
| **Test** | Protocol conformance, security probes and model-in-the-loop evals | Scorecard thresholds met |
| **Secure** | OAuth 2.1 / RFC 9728 / CIMD setup, signed `requestState`, a red-team review | No high-severity findings |
| **Ship** | One-command deploy, Server Card, MCP Registry publishing | Smoke test passes against the live URL |

### Planned pieces

- **`forge.design.yaml`** is the single source of truth for a server. Code, tests, docs and the Server Card are generated from it.
- **`npx mcp-forge score <url>`** grades *any* MCP server on spec currency, conformance, security, how usable its tools are for models, and statelessness. It works without Claude Code.
- **Claude Code plugin** gives you the guided experience: `/mcp new`, `/mcp score`, `/mcp migrate`, `/mcp ship`.
- **Pluggable stacks.** Language packs, deploy targets and auth providers implement small contracts and must pass a shared eval suite. v1 ships TypeScript, Cloudflare Workers and generic OAuth 2.1.
- **Migrations.** Each server records the forge version and spec revision that built it. When the spec moves, forge opens migration PRs.
- **Self-improving, but gated.** Spec changes, failed checks and captured lessons become agent-drafted PRs against forge itself. They merge only after the eval suite passes, including planted-vulnerability tests, and a human approves. Self-changes can never weaken a gate.

## Install (once released)

```
/plugin marketplace add lucianoayres/mcp-forge
/plugin install mcp-forge@mcp-forge
```

## License

[Apache-2.0](LICENSE)
