/** Programmatic API. The CLI (`mcp-forge`) is built on these. */
export { parseDesign, stringifyDesign, designSchema, type Design, type DesignTool, type DesignEval } from './design/schema.js';
export { lintDesign, toMcpTool } from './design/lint.js';
export { lintTools, type McpToolLike } from './design/tool-lint.js';
export { generate, renderProject, readLock, type ForgeLock, type GenerateReport } from './generate/generate.js';
export type { LanguagePack, DeployTarget, GeneratedFile, RenderContext } from './generate/contracts.js';
export { LANGUAGE_PACKS, DEPLOY_TARGETS } from './generate/registry.js';
export { runScorecard, type Scorecard } from './score/scorecard.js';
export { CHECKS } from './score/checks.js';
export { formatText, formatMarkdown, formatJson } from './score/report.js';
export { McpProbe } from './score/probe.js';
export { scanForMigration, MIGRATION_RULES } from './migrate/scan.js';
export { designFromOpenApi } from './openapi/import.js';
export { runEvals, type ToolChooser, type EvalReport } from './eval/run.js';
export { anthropicChooser, DEFAULT_EVAL_MODEL } from './eval/anthropic.js';
export type { Finding, Severity } from './findings.js';
export { CURRENT_SPEC } from './spec/revision.js';
export { FORGE_VERSION } from './version.js';
