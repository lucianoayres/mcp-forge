# MCP Forge: Claude Code plugin

Build Model Context Protocol servers that are designed well, tested and secure, on the current spec revision (2026-07-28), and keep them current as the spec moves. The plugin gives Claude the workflow and the up-to-date spec knowledge. The `mcp-forge` command-line tool does the deterministic work: validation, generation, scoring and migration scans.

## What you get

| Command | What it does |
|---|---|
| `/mcp-forge:new` | Guided creation, from an idea or an OpenAPI spec through design review, generation, test-first implementation and a score |
| `/mcp-forge:score <url>` | Grades any MCP server (spec currency, conformance, statelessness, security, tool usability) and explains the fixes |
| `/mcp-forge:migrate` | Moves a server, forge-made or hand-written, to 2026-07-28, step by step with tests |
| `/mcp-forge:ship` | Deploys through gates (validate, tests, dry run, deploy, live smoke score). Only when you ask |
| `/mcp-forge:lesson` | Turns a correction into a proposed improvement to mcp-forge (a GitHub issue, only with your approval) |

Model-invoked knowledge skills: `mcp-spec` (the 2026-07-28 rules, so Claude doesn't write outdated MCP code) and `tool-design` (designing tools that models use correctly).
Agents: `mcp-architect` (tool-surface design) and `mcp-security-reviewer` (red-team review, read-only).

## What it runs, sends and fetches

- **The CLI.** Skills run the `mcp-forge` CLI locally: the copy on your PATH, or `npx -y mcp-forge@0.1.0`, pinned. npx downloads the package from the npm registry the first time.
- **Scoring.** `mcp-forge score <url>` sends MCP requests to the URL you give it, including deliberately malformed ones and a fake `Origin`. It fetches that server's OAuth metadata documents. It never calls the server's tools with real arguments.
- **Evals.** `mcp-forge eval` sends your eval prompts and tool definitions to the Anthropic API, using your own Anthropic credentials. It runs only when you ask.
- **Deploying.** `/mcp-forge:ship` runs `wrangler deploy` or `docker build` only after you confirm.
- **Lessons.** `/mcp-forge:lesson` opens a GitHub issue only after you approve the exact text.
- **The hook.** A small PostToolUse hook (`hooks/design-reminder.mjs`) reads the edited file path and prints a reminder. It sends nothing anywhere.
- **No telemetry.**

## Install

```
/plugin marketplace add lucianoayres/mcp-forge
/plugin install mcp-forge@mcp-forge
```

Source, docs and the CLI: https://github.com/lucianoayres/mcp-forge. Licensed Apache-2.0.
