import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { lintDesign, toMcpTool } from '../design/lint.js';
import { parseDesign, stringifyDesign, type Design } from '../design/schema.js';
import type { McpToolLike } from '../design/tool-lint.js';
import { DEFAULT_EVAL_MODEL, anthropicChooser } from '../eval/anthropic.js';
import { runEvals } from '../eval/run.js';
import type { Finding } from '../findings.js';
import { generate, readLock } from '../generate/generate.js';
import { DEPLOY_TARGETS, LANGUAGE_PACKS, findTarget } from '../generate/registry.js';
import { scanForMigration } from '../migrate/scan.js';
import { designFromOpenApi } from '../openapi/import.js';
import { McpProbe } from '../score/probe.js';
import { formatJson, formatMarkdown, formatText } from '../score/report.js';
import { runScorecard } from '../score/scorecard.js';
import { CURRENT_SPEC } from '../spec/revision.js';
import { exec as defaultExec } from '../targets/exec.js';
import { FORGE_VERSION } from '../version.js';
import { UsageError, type CliIo } from './io.js';
import { starterDesign } from './template.js';

const DESIGN_FILE = 'forge.design.yaml';

const HELP = `mcp-forge ${FORGE_VERSION}: design, build, test, secure and ship MCP servers (spec ${CURRENT_SPEC})

Usage: mcp-forge <command> [options]

Design
  init [dir]          Write a starter forge.design.yaml
                        --name <name> --target <id> --auth none|oauth
                        --from-openapi <file|url>   draft the design from an OpenAPI document
  validate [dir]      Check the design and review its tools  (--strict: warnings fail too)
  preview [dir]       Show the tools exactly as a model will see them  (--json)

Build & test
  generate [dir]      Generate or update the server from the design  (--force, --dry-run)
  eval [dir]          Ask a real model which tool it picks for each eval prompt
                        --url <mcp url> [--token <t>]  use a live server's tools instead of the design
                        --model <id> (default ${DEFAULT_EVAL_MODEL})  --runs <n>  --min-pass <0-1>  --json

Check any server
  score <url>         Grade an MCP server: spec currency, conformance, statelessness, security, tool usability
                        --token <t>  --header "Name: value"  --public  --verbose
                        --format text|json|markdown  --min-score <n> (exit 1 below it)

Maintain & ship
  migrate [dir]       Find 2025-era patterns to change for ${CURRENT_SPEC}
                        --apply   regenerate a forge-made server with current templates
                        --check   exit 1 if anything needs migrating  --json
  deploy [dir]        Validate, test, deploy, then smoke-score the live URL
                        --dry-run  --skip-tests  --min-score <n>  --token <t>
  targets             List language packs and deploy targets

  --help, --version
`;

export async function main(argv: string[], io: CliIo): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case undefined:
      case '--help':
      case '-h':
      case 'help':
        io.out(HELP);
        return 0;
      case '--version':
      case '-v':
        io.out(FORGE_VERSION);
        return 0;
      case 'init':
        return await init(rest, io);
      case 'validate':
        return await validate(rest, io);
      case 'preview':
        return await preview(rest, io);
      case 'generate':
        return await generateCmd(rest, io);
      case 'score':
        return await score(rest, io);
      case 'eval':
        return await evalCmd(rest, io);
      case 'migrate':
        return await migrate(rest, io);
      case 'deploy':
        return await deploy(rest, io);
      case 'targets':
        return targets(io);
      default:
        throw new UsageError(`Unknown command "${command}".`);
    }
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(`${e.message}\nRun "mcp-forge --help" for usage.`);
      return 2;
    }
    io.err(`Error: ${(e as Error).message}`);
    return 1;
  }
}

function args<T extends NonNullable<ParseArgsConfig['options']>>(argv: string[], options: T) {
  try {
    return parseArgs({ args: argv, options, allowPositionals: true, strict: true });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
}

function dirArg(io: CliIo, positional: string | undefined): string {
  const d = positional ?? '.';
  return isAbsolute(d) ? d : resolve(io.cwd, d);
}

async function loadDesign(dir: string): Promise<{ design: Design; path: string }> {
  const path = dir.endsWith('.yaml') || dir.endsWith('.yml') ? dir : join(dir, DESIGN_FILE);
  if (!existsSync(path)) throw new Error(`No ${DESIGN_FILE} in ${dir}. Run "mcp-forge init" first.`);
  const result = parseDesign(await readFile(path, 'utf8'));
  if (!result.ok) {
    throw new Error(`${path} is not valid:\n${result.errors.map((e) => `  ${e.path || '(root)'}: ${e.message}`).join('\n')}`);
  }
  return { design: result.design, path };
}

function printFindings(io: CliIo, findings: Finding[]): void {
  const icon = { error: '❌', warning: '⚠️ ', info: 'ℹ️ ' } as const;
  for (const f of findings) {
    io.out(`${icon[f.severity]} ${f.where ? `${f.where}: ` : ''}${f.message}${f.fix ? `\n   → ${f.fix}` : ''}`);
  }
}

// ── init ────────────────────────────────────────────────────────────────────
async function init(argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = args(argv, {
    name: { type: 'string' },
    target: { type: 'string', default: 'cloudflare-workers' },
    auth: { type: 'string', default: 'none' },
    'from-openapi': { type: 'string' },
    force: { type: 'boolean', default: false },
  });
  const dir = dirArg(io, positionals[0]);
  const path = join(dir, DESIGN_FILE);
  if (existsSync(path) && !values.force) throw new Error(`${path} already exists (use --force to overwrite).`);
  if (!findTarget(values.target!)) throw new UsageError(`Unknown target "${values.target}". Available: ${DEPLOY_TARGETS.map((t) => t.id).join(', ')}.`);
  if (values.auth !== 'none' && values.auth !== 'oauth') throw new UsageError('--auth must be none or oauth.');
  await mkdir(dir, { recursive: true });

  let text: string;
  let notes: string[] = [];
  if (values['from-openapi']) {
    const doc = await loadOpenApi(values['from-openapi'], io);
    const imported = designFromOpenApi(doc, { target: values.target });
    if (values.name) imported.design.server.name = values.name;
    notes = imported.notes;
    text = `# Drafted from ${values['from-openapi']} by mcp-forge. Review every tool before generating.\n${stringifyDesign(imported.design)}`;
  } else {
    const name = values.name ?? kebabName(basename(dir));
    text = starterDesign(name, values.target!, values.auth);
  }
  const check = parseDesign(text);
  if (!check.ok) throw new Error(`Generated design is invalid: ${check.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`);
  await writeFile(path, text);
  io.out(`Wrote ${path}`);
  for (const n of notes) io.out(`  note: ${n}`);
  io.out('\nNext: edit the design, then run "mcp-forge validate" and "mcp-forge preview".');
  return 0;
}

async function loadOpenApi(source: string, io: CliIo): Promise<Record<string, unknown>> {
  let text: string;
  if (/^https?:\/\//.test(source)) {
    const res = await (io.fetch ?? ((r: Request) => fetch(r)))(new Request(source));
    if (!res.ok) throw new Error(`Could not fetch ${source}: HTTP ${res.status}`);
    text = await res.text();
  } else {
    text = await readFile(isAbsolute(source) ? source : resolve(io.cwd, source), 'utf8');
  }
  const { parse } = await import('yaml');
  const doc = parse(text) as Record<string, unknown>;
  if (!doc || typeof doc !== 'object' || !('paths' in doc)) throw new Error(`${source} does not look like an OpenAPI document (no "paths").`);
  return doc;
}

function kebabName(s: string): string {
  const k = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/.test(k) ? k : 'my-mcp-server';
}

// ── validate / preview ─────────────────────────────────────────────────────
async function validate(argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = args(argv, { strict: { type: 'boolean', default: false }, json: { type: 'boolean', default: false } });
  const { design, path } = await loadDesign(dirArg(io, positionals[0]));
  const findings = lintDesign(design);
  if (values.json) io.out(JSON.stringify({ path, findings }, null, 2));
  else {
    io.out(`${path}: ${design.tools.length} tools, spec ${design.spec}, ${design.stack.language} on ${design.stack.target}, auth ${design.stack.auth}`);
    printFindings(io, findings);
    const errors = findings.filter((f) => f.severity === 'error').length;
    const warnings = findings.filter((f) => f.severity === 'warning').length;
    io.out(errors || warnings ? `\n${errors} error(s), ${warnings} warning(s).` : '\n✅ Design looks good.');
  }
  const failing = findings.some((f) => f.severity === 'error' || (values.strict && f.severity === 'warning'));
  return failing ? 1 : 0;
}

async function preview(argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = args(argv, { json: { type: 'boolean', default: false } });
  const { design } = await loadDesign(dirArg(io, positionals[0]));
  const tools = design.tools.map(toMcpTool);
  if (values.json) {
    io.out(JSON.stringify({ tools }, null, 2));
    return 0;
  }
  const tokens = Math.ceil(JSON.stringify(tools).length / 4);
  io.out(`What a model sees from "${design.server.name}" (≈${tokens} tokens on every request):\n`);
  io.out(`Instructions: ${design.server.description}\n`);
  for (const t of tools) {
    const ann = t.annotations ? Object.entries(t.annotations).filter(([, v]) => v === true).map(([k]) => k.replace(/Hint$/, '')).join(', ') : '';
    io.out(`● ${t.name}${ann ? `   [${ann}]` : ''}`);
    io.out(`  ${t.description}`);
    const schema = t.inputSchema as { properties?: Record<string, { type?: unknown; description?: string }>; required?: string[] };
    for (const [k, p] of Object.entries(schema.properties ?? {})) {
      const req = schema.required?.includes(k) ? '' : '?';
      io.out(`    ${k}${req}: ${String(p.type ?? 'any')}${p.description ? ` (${p.description})` : '  ⚠️ no description'}`);
    }
    io.out('');
  }
  return 0;
}

// ── generate ────────────────────────────────────────────────────────────────
async function generateCmd(argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = args(argv, { force: { type: 'boolean', default: false }, 'dry-run': { type: 'boolean', default: false } });
  const dir = dirArg(io, positionals[0]);
  const { design } = await loadDesign(dir);
  const errors = lintDesign(design).filter((f) => f.severity === 'error');
  if (errors.length && !values.force) {
    printFindings(io, errors);
    throw new Error('Fix the design errors above first (or pass --force).');
  }
  const report = await generate(dir, design, { force: values.force, dryRun: values['dry-run'] });
  const verb = values['dry-run'] ? 'Would write' : 'Wrote';
  if (report.written.length) io.out(`${verb} ${report.written.length} file(s):\n${report.written.map((f) => `  + ${f}`).join('\n')}`);
  if (report.merged.length) io.out(`Merged: ${report.merged.join(', ')}`);
  if (report.removed.length) io.out(`Removed (no longer needed): ${report.removed.join(', ')}`);
  if (report.kept.length) io.out(`Kept your files: ${report.kept.length}`);
  if (report.conflicts.length) {
    io.out(`\n⚠️  Edited by hand, not overwritten: ${report.conflicts.join(', ')}\n   Move your changes into src/tools/ (or rerun with --force to discard them).`);
  }
  if (!values['dry-run'] && report.written.includes('package.json')) io.out('\nNext: npm install && npm test && npm run dev');
  return report.conflicts.length ? 1 : 0;
}

// ── score ───────────────────────────────────────────────────────────────────
function headersFrom(token: string | undefined, header: string[] | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  for (const h of header ?? []) {
    const i = h.indexOf(':');
    if (i < 1) throw new UsageError(`--header must look like "Name: value", got "${h}".`);
    headers[h.slice(0, i).trim().toLowerCase()] = h.slice(i + 1).trim();
  }
  return headers;
}

async function score(argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = args(argv, {
    token: { type: 'string' },
    header: { type: 'string', multiple: true },
    public: { type: 'boolean', default: false },
    verbose: { type: 'boolean', default: false },
    format: { type: 'string', default: 'text' },
    'min-score': { type: 'string' },
    timeout: { type: 'string' },
  });
  const url = positionals[0];
  if (!url) throw new UsageError('score needs a URL, e.g. mcp-forge score http://127.0.0.1:8787/mcp');
  try {
    new URL(url);
  } catch {
    throw new UsageError(`"${url}" is not a valid URL.`);
  }
  const card = await runScorecard(url, {
    fetch: io.fetch,
    headers: headersFrom(values.token ?? process.env.MCP_FORGE_TOKEN, values.header),
    public: values.public,
    timeoutMs: values.timeout ? Number(values.timeout) : undefined,
  });
  const format = values.format;
  if (format === 'json') io.out(formatJson(card));
  else if (format === 'markdown') io.out(formatMarkdown(card));
  else if (format === 'text') io.out(formatText(card, { verbose: values.verbose }));
  else throw new UsageError('--format must be text, json or markdown.');
  if (card.unreachable) return 1;
  const min = values['min-score'] ? Number(values['min-score']) : undefined;
  if (min !== undefined && card.score < min) {
    io.err(`Score ${card.score} is below --min-score ${min}.`);
    return 1;
  }
  return 0;
}

// ── eval ────────────────────────────────────────────────────────────────────
async function evalCmd(argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = args(argv, {
    url: { type: 'string' },
    token: { type: 'string' },
    model: { type: 'string', default: DEFAULT_EVAL_MODEL },
    runs: { type: 'string', default: '1' },
    'min-pass': { type: 'string', default: '0.8' },
    json: { type: 'boolean', default: false },
  });
  const { design } = await loadDesign(dirArg(io, positionals[0]));
  if (!design.evals.length) throw new Error('The design has no evals. Add a few under "evals:" (prompt + expected tool).');

  let tools: McpToolLike[] = design.tools.map(toMcpTool);
  let source = 'forge.design.yaml';
  if (values.url) {
    const probe = new McpProbe(values.url, { fetch: io.fetch, headers: headersFrom(values.token, undefined) });
    const r = await probe.rpc('tools/list');
    const listed = r.message?.result?.tools;
    if (!Array.isArray(listed)) throw new Error(`Could not list tools from ${values.url} (HTTP ${r.status}).`);
    tools = listed as McpToolLike[];
    source = values.url;
  }
  const chooser = (io.chooser ?? anthropicChooser)(values.model!);
  const report = await runEvals(design.evals, tools, chooser, { runs: Number(values.runs) });

  if (values.json) io.out(JSON.stringify({ source, ...report }, null, 2));
  else {
    io.out(`Tool-choice eval: ${design.evals.length} prompt(s) × ${values.runs} run(s), model ${report.model}, tools from ${source}\n`);
    for (const c of report.cases) {
      io.out(`${c.passRate === 1 ? '✅' : c.passRate === 0 ? '❌' : '⚠️ '} ${Math.round(c.passRate * 100)}%  "${c.prompt}" → expect ${c.expect.tool}`);
      for (const r of c.runs.filter((x) => !x.pass)) io.out(`     ${r.reason}`);
    }
    io.out(`\nPass rate: ${Math.round(report.passRate * 100)}%`);
  }
  const min = Number(values['min-pass']);
  if (report.passRate < min) {
    io.err(`Pass rate ${Math.round(report.passRate * 100)}% is below --min-pass ${min}. Improve tool names and descriptions, then re-run.`);
    return 1;
  }
  return 0;
}

// ── migrate ─────────────────────────────────────────────────────────────────
async function migrate(argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = args(argv, {
    apply: { type: 'boolean', default: false },
    check: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
  });
  const dir = dirArg(io, positionals[0]);
  const lock = await readLock(dir);
  if (values.apply) {
    if (!lock) throw new Error(`${dir} was not generated by mcp-forge (no .forge/lock.json). --apply only updates forge-made servers; follow the findings to migrate by hand, or use the /mcp-forge:migrate skill in Claude Code.`);
    const { design, path } = await loadDesign(dir);
    if (design.spec !== CURRENT_SPEC) {
      design.spec = CURRENT_SPEC as Design['spec'];
      await writeFile(path, stringifyDesign(design));
    }
    const report = await generate(dir, design);
    io.out(`Regenerated with mcp-forge ${FORGE_VERSION} for ${CURRENT_SPEC} (was forge ${lock.forge}, spec ${lock.spec}).`);
    io.out(`  updated ${report.written.length}, merged ${report.merged.length}, removed ${report.removed.length}, conflicts ${report.conflicts.length}`);
    if (report.conflicts.length) io.out(`  ⚠️  hand-edited, not updated: ${report.conflicts.join(', ')}`);
  }
  const result = await scanForMigration(dir);
  if (values.json) io.out(JSON.stringify({ ...result, forgeLock: lock ?? null }, null, 2));
  else {
    if (lock) io.out(`forge-made server: generated by mcp-forge ${lock.forge} for spec ${lock.spec}${lock.forge !== FORGE_VERSION ? ` (current: ${FORGE_VERSION}; run "mcp-forge migrate --apply")` : ''}.`);
    io.out(`Scanned ${result.filesScanned} file(s) for patterns that change in ${CURRENT_SPEC}.`);
    if (result.findings.length === 0) io.out('✅ Nothing to migrate.');
    else {
      printFindings(io, result.findings);
      io.out(`\n${result.findings.length} finding(s).`);
    }
  }
  const needsWork = result.findings.some((f) => f.severity !== 'info') || (lock !== undefined && lock.forge !== FORGE_VERSION && !values.apply);
  return values.check && needsWork ? 1 : 0;
}

// ── deploy ──────────────────────────────────────────────────────────────────
async function deploy(argv: string[], io: CliIo): Promise<number> {
  const { values, positionals } = args(argv, {
    'dry-run': { type: 'boolean', default: false },
    'skip-tests': { type: 'boolean', default: false },
    'min-score': { type: 'string', default: '80' },
    token: { type: 'string' },
  });
  const dir = dirArg(io, positionals[0]);
  const { design } = await loadDesign(dir);
  const target = findTarget(design.stack.target);
  if (!target) throw new Error(`Unknown target "${design.stack.target}".`);
  const run = io.exec ?? defaultExec;

  io.out('1/4 Validating design…');
  const errors = lintDesign(design).filter((f) => f.severity === 'error');
  if (errors.length) {
    printFindings(io, errors);
    throw new Error('Design has errors; not deploying.');
  }
  io.out('2/4 Checking generated files are current…');
  const pending = await generate(dir, design, { dryRun: true });
  const stale = pending.written.filter((f) => f !== '.forge/lock.json');
  if (stale.length) throw new Error(`Generated files are out of date (${stale.join(', ')}). Run "mcp-forge generate" first.`);

  if (values['skip-tests']) io.out('3/4 Tests skipped (--skip-tests).');
  else {
    io.out('3/4 Running tests…');
    const t = await run('npm', ['test', '--silent'], dir);
    if (t.code !== 0) throw new Error(`Tests failed; not deploying.\n${t.stdout}\n${t.stderr}`);
  }

  io.out(`4/4 Deploying to ${target.title}${values['dry-run'] ? ' (dry run)' : ''}…`);
  const result = await target.deploy({ dir, dryRun: values['dry-run'], exec: run });
  io.out(result.log.split('\n').slice(-8).join('\n'));
  if (!result.url || values['dry-run']) {
    io.out(values['dry-run'] ? '\nDry run finished. Nothing was deployed.' : '\nDeployed. Score the live endpoint with "mcp-forge score <url>".');
    return 0;
  }
  io.out(`\nLive at ${result.url}. Smoke-scoring it…`);
  const card = await runScorecard(result.url, { fetch: io.fetch, headers: headersFrom(values.token, undefined) });
  io.out(formatText(card));
  const min = Number(values['min-score']);
  if (card.score < min) {
    io.err(`Live score ${card.score} is below ${min}. The deployment is live; investigate the findings above.`);
    return 1;
  }
  return 0;
}

function targets(io: CliIo): number {
  io.out('Language packs:');
  for (const p of LANGUAGE_PACKS) io.out(`  ${p.id.padEnd(20)} ${p.title}  (auth: ${p.auth.join(', ')})`);
  io.out('\nDeploy targets:');
  for (const t of DEPLOY_TARGETS) io.out(`  ${t.id.padEnd(20)} ${t.title}  (languages: ${t.languages.join(', ')})`);
  io.out('\nAdd your own: see docs/CONTRACTS.md.');
  return 0;
}
