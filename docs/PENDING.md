# Pending tasks (maintainer)

Status on 2026-12-02: v0.1.0 is built, every test passes, and CI is green on `main`. Nothing has been published yet.

## 1. Publish the CLI to npm (blocks the plugin)

The plugin's skills run `npx -y mcp-forge@0.1.0`. That command fails until the package is on npm.

1. Create an npm **automation** token at npmjs.com → Access Tokens.
2. Add it as a repo secret: `gh secret set NPM_TOKEN -R lucianoayres/mcp-forge`.
3. Tag and push: `git tag v0.1.0 && git push origin v0.1.0`.
4. `.github/workflows/release.yml` then checks the versions, runs the unit and e2e tests, publishes with provenance, and creates the GitHub release.
5. Verify: `npx -y mcp-forge@0.1.0 --version` prints `0.1.0`.

Until then, run `npm run build && npm link` in this repo so your local `mcp-forge` is on PATH. The skills use it in preference to npx.

## 2. Submit the plugin to the community marketplace

1. Validate locally first: `npm run lint:plugin` (strict, directory profile).
2. Go to https://claude.ai/settings/plugins/submit → Plugin bundle.
3. Source: `lucianoayres/mcp-forge`, folder `plugin/`.
4. Validate, then submit. The listing icon is taken from `plugin/.claude-plugin/icon.png` on the **first** save only, so make sure it's final before submitting.
5. Do this **after step 1**, or the reviewers' test of the skills fails on `npx`.

## 3. Optional: turn on the automated parts

- **Agent-drafted PRs** (`improve.yml`) and the plugin evals in CI: run `gh secret set ANTHROPIC_API_KEY -R lucianoayres/mcp-forge`.
- **Plugin evals on every push to main:** run `gh variable set RUN_PLUGIN_EVALS --body true -R lucianoayres/mcp-forge`. This costs about $0.35 per run.
- **Branch protection on `main`:** require the CI checks and a CODEOWNERS review, so the gates actually bind:
  - Settings → Branches → add rule for `main`.
  - Require status checks: Unit tests ×3, End-to-end, Plugin validation.
  - Require review from Code Owners.

## 4. Not verified yet

- `mcp-forge eval` against the real Anthropic API has never been run here (no credentials on this machine). It is covered only by unit tests with a fake model. Run it once on a real design:
  `ANTHROPIC_API_KEY=... mcp-forge eval <dir>`
- A real `wrangler deploy`. Only the dry run (bundle) is tested. Try `mcp-forge deploy` on a throwaway server after `npx wrangler login`.
- The reusable GitHub Action (`action.yml`) depends on step 1 and has not been used from another repo yet.

## 5. Next features (see docs/DESIGN.md → Roadmap)

- Python language pack.
- `requestState` signing helper (`createRequestStateCodec`) in the templates.
- Server Card and MCP Registry publishing, once that extension is stable.
- More scorecard checks: `subscriptions/listen`, `x-mcp-header`, CORS.

## 6. Showcase server: Kiln Check (built locally, not deployed)

`~/dev/kiln-check` (working name): an MCP server that grades MCP servers. It is built with mcp-forge, passes its 50 tests, and scores 100/100 in local workerd. A real scan of Cloudflare's public docs MCP server worked (90/100), and the SSRF attempts (`localtest.me`, `127.0.0.1.nip.io`, metadata IP) were all blocked. It has no remote repo yet.

Decisions needed:
1. **Final name.** "MCP Doctor" and "mcp-forge" are both used by similar projects. Clear candidates: **mcpkiln** (npm, .dev, .com, .io and GitHub all free on 2026-12-02) and **mcpcrucible**. Consider renaming mcp-forge itself before publishing.
2. **Register the domain** (e.g. mcpkiln.dev, about $12–15 a year; .com about $10.50).
3. Create the public repo for Kiln Check and deploy (`npx mcp-forge deploy`). Wrangler is already logged into the Cloudflare account on this machine.
4. After the first deploy: a WAF rate-limiting rule on `/mcp` and a billing alert.
5. Phase 2: OAuth with GitHub login for higher quotas, history and monitors. Public tools (`public: true`) are already supported. Pick an authorization server that advertises CIMD; the scorecard's `sec-authorization-server` check verifies it.

Cost estimate (Workers Paid): $5/month base covers up to about 1M scans/month (at about 3 requests and 20 ms CPU per scan). About $14/month at 10M scans. Unbounded abuse could reach about $75–80/month, which the edge rate-limit rule prevents. First year all in: about $75–85.

## Gotchas found while building

- E2E servers must be killed by **process group**. Killing `npx` leaves the `tsx → node` grandchild holding the port, which made later runs fail with 401s from stale keys. Already fixed in `test/e2e`.
- An incremental `npm i -D` once broke vitest's rolldown native binding (npm optional-deps bug). Fix: `rm -rf node_modules package-lock.json && npm install`.
