---
name: tool-design
description: How to design MCP tools that models actually use correctly - naming, granularity, descriptions, parameter schemas, annotations, confirmation for destructive actions, output schemas, and when NOT to build an MCP server at all (a Skill or CLI may be better). Use when designing or reviewing an MCP server's tool list or a forge.design.yaml file.
---

# Designing tools for models

Most MCP servers fail on tool design, not on protocol. A model only sees each tool's name, description and input schema. Optimise for that reader.

## First: should this be an MCP server?

Ask before designing anything:

- **Mostly instructions, conventions or reference material?** Use a Skill.
- **A local command the agent can already run?** Use a CLI plus a Skill that documents it.
- **A vendor already ships a good MCP server?** Use theirs.
- **Live data, actions on remote systems, or per-user auth?** Build an MCP server.

Say so plainly if the answer is "you don't need a server". That builds trust.

## Rules

1. **Task-level tools, not endpoint wrappers.** `create_invoice` (which looks up the customer, applies tax and returns a link) beats `get_customer` + `calc_tax` + `post_invoice`. Aim for under 15 tools; past ~40, accuracy drops.
2. **Names: `verb_object`, snake_case, specific.** `search_issues`, never `run`, `query` or `api`. Avoid near-duplicates (`get_user` / `get_users`): merge them, or make the difference obvious.
3. **Descriptions answer three questions:** what it does, when to use it (and when not), and what it returns. Mention limits ("returns at most 50"). Keep it under ~1,000 characters; every token is paid on every request.
4. **Every parameter has a description,** with an example when the format isn't obvious (`'ISO date, e.g. "2026-12-31"'`). Use enums for closed sets. Set `additionalProperties: false`. Mark only truly required fields as required.
5. **Annotations:** `readOnlyHint: true` for reads, `destructiveHint: true` for deletes and overwrites, `idempotentHint` when retrying is safe. Clients use them to decide what needs approval.
6. **Destructive means confirm.** Set `confirm: true` in the design. The generated server asks the user through an MRTR elicitation before running.
7. **Scopes per tool** when using OAuth, as narrow as possible, so clients only step up when needed.
8. **Return useful errors** (`isError: true` plus what to do next). Add an `outputSchema` and `structuredContent` when the result is data another step will use.
9. **Write evals.** Add 3–10 realistic prompts per design, including near-misses and one that needs no tool. Then run `mcp-forge eval`.

## Workflow

- `mcp-forge validate` runs these rules as a linter.
- `mcp-forge preview` shows the tools exactly as the model sees them, with a token estimate.
- `mcp-forge eval` asks a real model which tool it would pick for each eval prompt. Fix names and descriptions until the pass rate is high.
