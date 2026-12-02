import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Design } from '../design/schema.js';
import { FORGE_VERSION } from '../version.js';
import type { GeneratedFile, PackageAdditions } from './contracts.js';
import { DEPLOY_TARGETS, LANGUAGE_PACKS, findPack, findTarget } from './registry.js';

export const LOCK_PATH = '.forge/lock.json';

/** Provenance: which forge version and spec revision produced this project. */
export interface ForgeLock {
  forge: string;
  spec: string;
  generatedAt: string;
  stack: Design['stack'];
  /** sha256 of each managed file as last written, to detect hand edits. */
  files: Record<string, string>;
}

export interface GenerateOptions {
  /** Overwrite managed files even if they were edited by hand. */
  force?: boolean;
  /** Compute the report without touching the disk. */
  dryRun?: boolean;
}

export interface GenerateReport {
  written: string[];
  /** User-owned files that already existed and were left alone. */
  kept: string[];
  /** Managed files that were edited by hand and therefore not overwritten. */
  conflicts: string[];
  /** Managed files the design no longer needs. */
  removed: string[];
  /** Files merged additively (package.json). */
  merged: string[];
  /** Managed files already up to date. */
  unchanged: string[];
}

export function renderProject(design: Design): GeneratedFile[] {
  const pack = findPack(design.stack.language);
  if (!pack) throw new Error(`Unknown language "${design.stack.language}". Available: ${LANGUAGE_PACKS.map((p) => p.id).join(', ')}.`);
  const target = findTarget(design.stack.target);
  if (!target) throw new Error(`Unknown target "${design.stack.target}". Available: ${DEPLOY_TARGETS.map((t) => t.id).join(', ')}.`);
  if (!target.languages.includes(pack.id)) throw new Error(`Target "${target.id}" does not support language "${pack.id}".`);
  if (!pack.auth.includes(design.stack.auth)) throw new Error(`Language pack "${pack.id}" does not implement auth "${design.stack.auth}".`);

  const ctx = { design, forgeVersion: FORGE_VERSION };
  const files = [...pack.render(ctx), ...target.render(ctx)];
  const pkg = files.find((f) => f.path === 'package.json');
  if (pkg && target.packageJson) pkg.content = mergePackageJson(pkg.content, target.packageJson).content;
  return files;
}

export async function generate(dir: string, design: Design, opts: GenerateOptions = {}): Promise<GenerateReport> {
  const files = renderProject(design);
  const previous = await readLock(dir);
  const report: GenerateReport = { written: [], kept: [], conflicts: [], removed: [], merged: [], unchanged: [] };
  const lockFiles: Record<string, string> = {};

  for (const file of files) {
    const abs = join(dir, file.path);
    const exists = existsSync(abs);

    if (file.path === 'package.json' && exists) {
      const current = await readFile(abs, 'utf8');
      const fresh = JSON.parse(file.content) as PackageAdditions;
      const { content, changed } = mergePackageJson(current, fresh);
      if (changed) {
        report.merged.push(file.path);
        if (!opts.dryRun) await writeFile(abs, content);
      } else {
        report.kept.push(file.path);
      }
      continue;
    }

    if (!file.managed) {
      if (exists) {
        report.kept.push(file.path);
        continue;
      }
      await write(abs, file.content, opts);
      report.written.push(file.path);
      continue;
    }

    if (exists) {
      const current = await readFile(abs, 'utf8');
      if (current === file.content) {
        lockFiles[file.path] = sha(current);
        report.unchanged.push(file.path);
        continue;
      }
      const recorded = previous?.files[file.path];
      if (!opts.force && sha(current) !== recorded) {
        report.conflicts.push(file.path);
        if (recorded) lockFiles[file.path] = recorded;
        continue;
      }
    }
    await write(abs, file.content, opts);
    lockFiles[file.path] = sha(file.content);
    report.written.push(file.path);
  }

  // Managed files from the previous generation that the design no longer produces.
  const produced = new Set(files.map((f) => f.path));
  for (const [path, hash] of Object.entries(previous?.files ?? {})) {
    if (produced.has(path)) continue;
    const abs = join(dir, path);
    if (!existsSync(abs)) continue;
    if (sha(await readFile(abs, 'utf8')) !== hash && !opts.force) {
      report.conflicts.push(path);
      continue;
    }
    if (!opts.dryRun) await rm(abs);
    report.removed.push(path);
  }

  const lock: ForgeLock = {
    forge: FORGE_VERSION,
    spec: design.spec,
    generatedAt: new Date().toISOString(),
    stack: design.stack,
    files: Object.fromEntries(Object.entries(lockFiles).sort(([a], [b]) => a.localeCompare(b))),
  };
  await write(join(dir, LOCK_PATH), `${JSON.stringify(lock, null, 2)}\n`, opts);
  return report;
}

export async function readLock(dir: string): Promise<ForgeLock | undefined> {
  const abs = join(dir, LOCK_PATH);
  if (!existsSync(abs)) return undefined;
  return JSON.parse(await readFile(abs, 'utf8')) as ForgeLock;
}

/** Adds missing scripts and dependencies; never changes or removes existing entries. */
export function mergePackageJson(current: string, additions: PackageAdditions): { content: string; changed: boolean } {
  const pkg = JSON.parse(current) as Record<string, Record<string, string> | unknown>;
  let changed = false;
  for (const key of ['scripts', 'dependencies', 'devDependencies'] as const) {
    const add = additions[key];
    if (!add) continue;
    const section = (pkg[key] ?? {}) as Record<string, string>;
    for (const [name, value] of Object.entries(add)) {
      if (!(name in section)) {
        section[name] = value;
        changed = true;
      }
    }
    pkg[key] = section;
  }
  return { content: `${JSON.stringify(pkg, null, 2)}\n`, changed };
}

async function write(abs: string, content: string, opts: GenerateOptions): Promise<void> {
  if (opts.dryRun) return;
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, content);
}

function sha(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}
