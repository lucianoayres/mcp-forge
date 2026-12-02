---
name: ship
description: Deploy a forge-made MCP server through mcp-forge's gates - design validation, up-to-date generated files, tests, deploy (Cloudflare Workers or a Docker image), then a smoke score of the live URL. Use only when the user explicitly asks to deploy or ship.
argument-hint: "[path to the server project]"
disable-model-invocation: true
---

# Ship a forge-made MCP server

Deploying is outward-facing. Confirm the target and account with the user before the real deploy, even if they asked for it earlier.

**Running the CLI:** use `mcp-forge` if `command -v mcp-forge` finds it. Otherwise use `npx -y mcp-forge@0.1.0`.

1. **Pre-flight:** run `mcp-forge deploy <dir> --dry-run`. This validates the design, checks generated files are current, runs `npm test`, and dry-runs the target. Fix any failure before going further.
2. **Secrets and config:**
   - Workers: set secrets with `npx wrangler secret put NAME`. Put allowed browser origins in `ALLOWED_ORIGINS` in `wrangler.jsonc`, and set `PUBLIC_URL` if the server sits behind a custom domain.
   - OAuth: confirm that the issuer in `forge.design.yaml` is the production authorization server, and that it issues tokens with the server URL as audience.
3. **Deploy:** after the user says go, run `mcp-forge deploy <dir>`.
   - **cloudflare-workers:** runs `wrangler deploy` (the user must be logged in with `npx wrangler login`), then smoke-scores the live `/mcp` URL.
   - **node:** builds a Docker image. The user pushes it to their registry and platform; score the URL once it's live.
4. **Report:** the live URL, the smoke score, and how to connect a client. For Claude Code: `claude mcp add --transport http <name> <url>`.

If the smoke score is below the threshold, the deployment is still live. Say so clearly, show the findings, and offer to fix them or roll back (`npx wrangler rollback` on Workers).
