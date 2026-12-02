import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import type { Finding } from '../findings.js';
import { MIGRATION_RULES } from './rules.js';
export { MIGRATION_RULES } from './rules.js';
import { CURRENT_SPEC } from '../spec/revision.js';

const EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.py', '.json']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', '.wrangler', '.venv', 'venv', '__pycache__', '.next', 'coverage', '.forge']);
const SKIP_FILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'poetry.lock', 'uv.lock']);
const MAX_FILE = 1024 * 1024;

export interface ScanResult {
  findings: Finding[];
  filesScanned: number;
  spec: string;
}

export async function scanForMigration(root: string): Promise<ScanResult> {
  const findings: Finding[] = [];
  let filesScanned = 0;
  for await (const file of walk(root)) {
    filesScanned++;
    const text = await readFile(file, 'utf8');
    const rel = relative(root, file).split('\\').join('/');
    const lines = text.split('\n');
    for (const rule of MIGRATION_RULES) {
      if (rule.ext && !rule.ext.includes(extname(file))) continue;
      const idx = lines.findIndex((l) => rule.pattern.test(l));
      if (idx === -1) continue;
      const count = lines.filter((l) => rule.pattern.test(l)).length;
      findings.push({
        id: rule.id,
        severity: rule.severity,
        where: `${rel}:${idx + 1}`,
        message: count > 1 ? `${rule.message} (${count} places in this file)` : rule.message,
        fix: rule.fix,
      });
    }
  }
  const order = { error: 0, warning: 1, info: 2 } as const;
  findings.sort((a, b) => order[a.severity] - order[b.severity] || (a.where ?? '').localeCompare(b.where ?? ''));
  return { findings, filesScanned, spec: CURRENT_SPEC };
}

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(abs);
    } else if (entry.isFile() && EXTENSIONS.has(extname(entry.name)) && !SKIP_FILES.has(entry.name)) {
      if ((await stat(abs)).size <= MAX_FILE) yield abs;
    }
  }
}
