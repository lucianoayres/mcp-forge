import type { DesignEval } from '../design/schema.js';
import type { McpToolLike } from '../design/tool-lint.js';

/** Something that, given a prompt and a tool list, decides which tool (if any) to call. */
export interface ToolChooser {
  id: string;
  choose(prompt: string, tools: McpToolLike[]): Promise<{ tool: string; args?: Record<string, unknown> }>;
}

export interface EvalRun {
  tool: string;
  args?: Record<string, unknown>;
  pass: boolean;
  reason?: string;
}

export interface EvalCaseReport {
  prompt: string;
  expect: DesignEval['expect'];
  runs: EvalRun[];
  passRate: number;
}

export interface EvalReport {
  model: string;
  passRate: number;
  cases: EvalCaseReport[];
}

export async function runEvals(cases: DesignEval[], tools: McpToolLike[], model: ToolChooser, opts: { runs?: number; concurrency?: number } = {}): Promise<EvalReport> {
  const runs = Math.max(1, opts.runs ?? 1);
  const jobs = cases.flatMap((c, ci) => Array.from({ length: runs }, (_, ri) => ({ c, ci, ri })));
  const results: EvalRun[][] = cases.map(() => []);

  await pool(jobs, opts.concurrency ?? 4, async ({ c, ci, ri }) => {
    try {
      const choice = await model.choose(c.prompt, tools);
      results[ci]![ri] = grade(c, choice);
    } catch (e) {
      results[ci]![ri] = { tool: 'error', pass: false, reason: `model call failed: ${(e as Error).message}` };
    }
  });

  const reports = cases.map((c, i) => {
    const r = results[i]!;
    return { prompt: c.prompt, expect: c.expect, runs: r, passRate: r.filter((x) => x.pass).length / r.length };
  });
  const all = reports.flatMap((r) => r.runs);
  return { model: model.id, cases: reports, passRate: all.length ? all.filter((r) => r.pass).length / all.length : 1 };
}

function grade(c: DesignEval, choice: { tool: string; args?: Record<string, unknown> }): EvalRun {
  if (choice.tool !== c.expect.tool) {
    return { ...choice, pass: false, reason: `expected ${c.expect.tool}, model chose ${choice.tool}` };
  }
  if (c.expect.args) {
    const m = matchesArgs(choice.args ?? {}, c.expect.args);
    if (!m.ok) return { ...choice, pass: false, reason: m.reason };
  }
  return { ...choice, pass: true };
}

export function matchesArgs(actual: unknown, expected: unknown, path = ''): { ok: boolean; reason?: string } {
  if (typeof expected === 'string' && typeof actual === 'string') {
    return actual.trim().toLowerCase() === expected.trim().toLowerCase()
      ? { ok: true }
      : { ok: false, reason: `${path || 'value'}: expected "${expected}", got "${actual}"` };
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return { ok: false, reason: `${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}` };
    for (let i = 0; i < expected.length; i++) {
      const m = matchesArgs(actual[i], expected[i], `${path}[${i}]`);
      if (!m.ok) return m;
    }
    return { ok: true };
  }
  if (typeof expected === 'object' && expected !== null) {
    if (typeof actual !== 'object' || actual === null) return { ok: false, reason: `${path || 'args'}: expected an object, got ${JSON.stringify(actual)}` };
    for (const [k, v] of Object.entries(expected)) {
      const key = path ? `${path}.${k}` : k;
      if (!(k in actual)) return { ok: false, reason: `missing argument ${key}` };
      const m = matchesArgs((actual as Record<string, unknown>)[k], v, key);
      if (!m.ok) return m;
    }
    return { ok: true };
  }
  return actual === expected ? { ok: true } : { ok: false, reason: `${path || 'value'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}` };
}

export interface AnthropicTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown> & { type: 'object' };
}

/** MCP tool names may contain "."; the Messages API allows only [a-zA-Z0-9_-]. */
export function toAnthropicTools(tools: McpToolLike[]): { tools: AnthropicTool[]; nameMap: Map<string, string> } {
  const nameMap = new Map<string, string>();
  const out = tools.map((t) => {
    let name = t.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    while (nameMap.has(name)) name = `${name.slice(0, 120)}_${nameMap.size}`;
    nameMap.set(name, t.name);
    const { $schema: _drop, ...schema } = t.inputSchema ?? {};
    return { name, description: t.description ?? '', input_schema: { ...schema, type: 'object' as const } };
  });
  return { tools: out, nameMap };
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]!);
  });
  await Promise.all(workers);
}
