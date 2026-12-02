import { CURRENT_SPEC } from '../spec/revision.js';
import { CHECKS, CheckContext, type CategoryId, type Check, type CheckResult, type ScoreOptions } from './checks.js';
import { McpProbe, type ProbeOptions } from './probe.js';

export const CATEGORIES: { id: CategoryId; title: string; weight: number }[] = [
  { id: 'spec', title: 'Spec currency', weight: 20 },
  { id: 'conformance', title: 'Protocol conformance', weight: 25 },
  { id: 'stateless', title: 'Statelessness', weight: 15 },
  { id: 'security', title: 'Security', weight: 25 },
  { id: 'usability', title: 'Tool usability', weight: 15 },
];

export interface CheckReport extends CheckResult {
  id: string;
  title: string;
  weight: number;
}

export interface CategoryReport {
  id: CategoryId;
  title: string;
  /** 0–100, or null when every check was skipped. */
  score: number | null;
  checks: CheckReport[];
}

export interface Scorecard {
  url: string;
  spec: string;
  generatedAt: string;
  score: number;
  categories: CategoryReport[];
  /** Number of failing checks `mcp-forge migrate` can fix for forge-generated servers. */
  migratable: number;
  /** Protocol checks were skipped because the server needs a token we did not have. */
  partial: boolean;
  /** The server could not be reached at all. */
  unreachable?: string;
}

export interface RunScorecardOptions extends ScoreOptions, ProbeOptions {
  /** Restrict to these check ids (mainly for tests). */
  only?: string[];
}

const POINTS: Record<CheckResult['status'], number | null> = { pass: 1, warn: 0.5, fail: 0, skip: null };

export async function runScorecard(url: string, opts: RunScorecardOptions = {}): Promise<Scorecard> {
  const probe = new McpProbe(url, opts);
  const ctx = new CheckContext(probe, opts);
  const checks = opts.only ? CHECKS.filter((c) => opts.only!.includes(c.id)) : CHECKS;

  // Fail fast with a clear message when nothing answers.
  try {
    await ctx.discover();
  } catch (e) {
    return emptyCard(url, `Could not reach ${url}: ${(e as Error).message}`);
  }

  const results = new Map<string, CheckReport>();
  for (const check of checks) {
    results.set(check.id, { id: check.id, title: check.title, weight: check.weight, ...(await safeRun(check, ctx)) });
  }

  const categories = CATEGORIES.map((cat) => {
    const list = checks.filter((c) => c.category === cat.id).map((c) => results.get(c.id)!);
    return { id: cat.id, title: cat.title, score: categoryScore(list), checks: list };
  });

  return {
    url,
    spec: CURRENT_SPEC,
    generatedAt: new Date().toISOString(),
    score: overall(categories),
    categories,
    migratable: [...results.values()].filter((r) => r.migratable && r.status !== 'pass').length,
    partial: await ctx.blockedByAuth(),
  };
}

async function safeRun(check: Check, ctx: CheckContext): Promise<CheckResult> {
  try {
    return await check.run(ctx);
  } catch (e) {
    return { status: 'fail', detail: `Check crashed: ${(e as Error).message}` };
  }
}

export function categoryScore(checks: CheckReport[]): number | null {
  let got = 0;
  let total = 0;
  for (const c of checks) {
    const p = POINTS[c.status];
    if (p === null || c.weight === 0) continue;
    got += p * c.weight;
    total += c.weight;
  }
  return total === 0 ? null : Math.round((got / total) * 100);
}

export function overall(categories: CategoryReport[]): number {
  let got = 0;
  let total = 0;
  for (const cat of categories) {
    if (cat.score === null) continue;
    const w = CATEGORIES.find((c) => c.id === cat.id)!.weight;
    got += cat.score * w;
    total += w;
  }
  return total === 0 ? 0 : Math.round(got / total);
}

function emptyCard(url: string, unreachable: string): Scorecard {
  return {
    url,
    spec: CURRENT_SPEC,
    generatedAt: new Date().toISOString(),
    score: 0,
    categories: CATEGORIES.map((c) => ({ id: c.id, title: c.title, score: null, checks: [] })),
    migratable: 0,
    partial: false,
    unreachable,
  };
}
