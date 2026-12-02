# How mcp-forge improves itself (safely)

mcp-forge evolves, but every change goes through a pull request that has to pass gates, and a human merges it. This document is also the instruction set for the agent that drafts those PRs (`.github/workflows/improve.yml`).

## Signals

| Signal | Source | Becomes |
|---|---|---|
| New spec revision, draft changelog edit, SDK release | `spec-watch.yml` (nightly, `src/spec/watch.ts`) | issue labelled `spec-change` |
| A user corrects mcp-forge, or a check is wrong | `/mcp-forge:lesson` in the plugin (with the user's approval) | issue labelled `lesson` |
| A maintainer idea | a normal issue plus a manual `workflow_dispatch` | draft PR |

## Rules for the drafting agent

1. **Verify first.**
   - Confirm the claim against primary sources: the spec at https://modelcontextprotocol.io/specification/latest, its changelog, the SDK source and docs.
   - If the claim is wrong, comment on the issue with the evidence and stop.
2. **Tests before changes.** Add or adjust a test that fails without the change: a unit test, a planted defect, or an e2e assertion.
3. **Never weaken a gate.**
   - Don't edit `test/unit/planted.test.ts`, `test/fixtures/`, or e2e thresholds to make a failure disappear.
   - Don't lower score thresholds.
   - Don't delete a check unless the spec removed the requirement, and say so with a link.
   - Adding a new planted defect is encouraged.
4. **Touch the right layer.**
   - Spec facts: `src/spec/revision.ts` and `plugin/skills/mcp-spec/references/spec-2026-07-28.md` (a new revision gets a new digest file).
   - Wire behaviour: `src/score/checks.ts` plus a fixture.
   - Old patterns: `src/migrate/scan.ts` plus a test, including a no-false-positive check against generated code.
   - Generated code: `src/packs/*`, `src/targets/*`, and `src/packs/typescript/versions.ts` for dependency versions.
5. **Run everything:** `npm run typecheck && npm test && npm run test:e2e`. Plugin changes also need `claude plugin validate ./plugin --strict --profile directory`.
6. **Open a draft PR.** Link the issue, cite the evidence, list what changed and how it was verified. Never merge.
7. **Record handled upstream state:** `node scripts/spec-watch.mjs --update`, committed in the same PR.

## Gates (all required to merge)

- CI: unit tests on Node 20/22/24, typecheck, version consistency.
- The **planted-defect gate**: deliberately broken servers the scorecard must keep catching.
- E2E: generated servers install, pass their tests, and score 100 over real HTTP. That includes OAuth with real JWTs and a Workers bundle.
- Plugin validation (directory profile, strict).
- CODEOWNERS review on gate files.
- A human maintainer's approval.

## Releasing

Bump the version in `package.json`, `src/version.ts`, `plugin/.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` (`scripts/check-version.mjs` enforces they match), and pin the same version in the skills' `npx mcp-forge@x.y.z`. Update `CHANGELOG.md`, then tag `vX.Y.Z`. The release workflow tests, publishes to npm with provenance, and creates a GitHub release.
