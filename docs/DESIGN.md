# mcp-forge design

## Goal

Make it easy to produce MCP servers that are well designed for models, correct against the current spec, secure by default, tested and deployable, and to keep them that way as the spec moves.

## Principles

1. **The design file, not the code, is the source of truth.** People review `forge.design.yaml` and the preview of what a model sees, not thousands of lines of generated code.
2. **Deterministic tools do deterministic work; the model does judgment.** The CLI validates, generates, scores and scans. The Claude Code plugin guides, designs and implements tool logic. Every claim the plugin makes is checkable with a CLI command.
3. **Check over the wire.** The scorecard speaks raw HTTP to any server in any language. Checks never trust a server's self-description.
4. **Users own their code.** Generated files are marked, and everything else is never overwritten. Hand edits to generated files are detected and kept.
5. **Gates, not vibes.** Every stage ends in a verifiable check. Self-improvement happens only through PRs that pass protected gates.
6. **Stack-neutral core, pluggable edges.** Language packs and deploy targets implement small contracts ([CONTRACTS.md](CONTRACTS.md)). Auth is configuration: a standard OAuth 2.1 resource server works with any compliant authorization server.

## Architecture

```
forge.design.yaml ──► design/schema (zod) ──► design/lint (tool-design rules) ──► preview / eval
        │
        └──► generate ──► LanguagePack.render + DeployTarget.render ──► project files + .forge/lock.json
                                                                           │
running server ◄── npm run dev / deploy ◄──────────────────────────────────┘
        │
        └──► score (McpProbe → 23 checks → 5 categories → 0–100)

any codebase ──► migrate/scan (rules for 2025-era patterns) ──► findings / --apply regenerate
upstream     ──► spec/watch (revision, draft changelog, SDK) ──► issue ──► agent-drafted PR ──► gates
```

| Module | Responsibility |
|---|---|
| `src/design` | Schema, parsing, tool-design linter (shared with the scorecard) |
| `src/generate` | Contracts, registry, orchestrator, lock file, package.json merging |
| `src/packs/typescript` | TypeScript server on `@modelcontextprotocol/server` v2 |
| `src/targets` | `cloudflare-workers`, `node` (Docker) |
| `src/score` | Low-level probe, checks, scoring, text/markdown/JSON reports |
| `src/migrate` | Migration rules and scanner |
| `src/eval` | Tool-choice evals; Anthropic implementation behind a `ToolChooser` interface |
| `src/openapi` | OpenAPI 3.x → draft design |
| `src/spec` | Spec constants and the upstream watcher |
| `plugin/` | Claude Code plugin: skills, agents, hook, behaviour evals |

## Generated server architecture (TypeScript)

- `src/server.ts` builds a fresh `McpServer` per request from the design. Tools are registered with `fromJsonSchema` (which picks a Workers-safe validator automatically). `confirm: true` tools wrap the handler in an MRTR elicitation.
- `src/http.ts` holds `createApp(env)`, a web-standard fetch handler:
  - a `/health` endpoint
  - RFC 9728 metadata
  - Origin validation
  - a bearer gate with audience check
  - per-tool scope check (driven by the `Mcp-Name` header, which the SDK guarantees matches the body)
  - `createMcpHandler(..., { legacy: 'stateless' })`
- `src/worker.ts` (Workers) and `src/node.ts` (Node, binds 127.0.0.1) are thin entry points around `createApp`.
- `src/tools/*.ts` contains the user's tool implementations, never overwritten.

## Milestones and validation checkpoints

| # | Milestone | Validation checkpoint | Status |
|---|---|---|---|
| 1 | Design schema and tool-design linter | `test/unit/design.test.ts`, `tool-lint.test.ts` pass; bad designs produce path-specific errors | ✅ |
| 2 | Scorecard engine | `scorecard.test.ts`: the reference server scores 100; a partial score without a token | ✅ |
| 3 | Planted-defect gate | `planted.test.ts`: 7 planted defects (no Origin, legacy sessions, bad tools, any-token, no metadata, stack traces, plain-HTTP remote) all caught | ✅ |
| 4 | Generator, TS pack, Workers and Node targets | `generate.test.ts`: user files kept, hand edits detected, additive package.json merge, stale files removed | ✅ |
| 5 | OpenAPI import, migration scanner, evals | `openapi.test.ts`, `migrate.test.ts` (including no false positives on generated code), `eval.test.ts` | ✅ |
| 6 | CLI | `cli.test.ts` drives every command end to end in temp dirs | ✅ |
| 7 | End-to-end | `test/e2e`: generate → `npm install` → `tsc` → generated tests → real HTTP → **score 100**; OAuth with real JWTs (audience, 403 step-up, MRTR confirm); `wrangler deploy --dry-run` bundles | ✅ |
| 8 | Claude Code plugin | `claude plugin validate --strict --profile directory` passes; `plugin.test.ts`; `claude plugin eval` 3/3 cases | ✅ |
| 9 | Self-improvement loop and CI | spec-watch tests; workflows for CI, spec-watch, improve and release; CODEOWNERS on gates | ✅ |
| 10 | Public release | npm publish (needs `NPM_TOKEN`), tag `v0.1.0`, submit to the `claude-community` marketplace | Needs maintainer |

## Roadmap

- Language packs: Python (FastMCP on the 2026-07-28 SDK), Go, C#.
- Targets: Fly.io, AWS Lambda, Cloud Run.
- Server Cards (SEP-2127) and MCP Registry publishing, once the Server Card extension is stable.
- `requestState` signing helpers in generated servers for custom MRTR flows (`createRequestStateCodec`).
- Scorecard: `subscriptions/listen`, `x-mcp-header` mirroring, CORS, rate-limit hints; an opt-in active mode that calls read-only tools.
- MCP Apps (`io.modelcontextprotocol/ui`) and Tasks extension templates.
