# Contributing to mcp-forge

Thanks for helping. The most valuable contributions are:

- **New planted defects.** A real-world way an MCP server goes wrong, as a fixture in `test/fixtures/servers.ts`, plus a check that catches it.
- **Language packs and deploy targets.** See [docs/CONTRACTS.md](docs/CONTRACTS.md) for the acceptance bar.
- **Lessons.** Places where mcp-forge is wrong about the spec or an SDK. Open an issue with the `lesson` label, including evidence.

## Workflow

1. `npm install`
2. Write a failing test first (`test/unit/...`), then make it pass.
3. `npm run typecheck && npm test`. Run `npm run test:e2e` if you touched generation or checks.
4. If you touched `plugin/`: `claude plugin validate ./plugin --strict --profile directory`.
5. Open a PR describing the change and the evidence for it.

## Ground rules

- Never weaken a gate to make CI green (see [docs/SELF_IMPROVEMENT.md](docs/SELF_IMPROVEMENT.md)).
- Spec claims need a link to the spec or SDK source.
- Keep the CLI dependency-light and the plugin free of hidden network calls. Anything the plugin runs, sends or fetches must be listed in `plugin/README.md`.
