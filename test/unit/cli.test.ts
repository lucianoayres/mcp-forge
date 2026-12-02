import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../../src/cli/main.js';
import type { CliIo } from '../../src/cli/io.js';
import { LOCAL_URL, goodServer, noOriginServer } from '../fixtures/servers.js';
import type { ToolChooser } from '../../src/eval/run.js';

let dir: string;
let out: string[];
let err: string[];
let io: CliIo;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forge-cli-'));
  out = [];
  err = [];
  io = { cwd: dir, out: (t) => out.push(t), err: (t) => err.push(t), fetch: goodServer() };
});
afterEach(async () => rm(dir, { recursive: true, force: true }));

const run = (...argv: string[]) => main(argv, io);
const stdout = () => out.join('\n');

describe('cli basics', () => {
  it('prints help and version', async () => {
    expect(await run('--help')).toBe(0);
    expect(stdout()).toMatch(/Usage: mcp-forge <command>/);
    expect(await run('--version')).toBe(0);
    expect(out.at(-1)).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('exits 2 on unknown commands and bad flags', async () => {
    expect(await run('frobnicate')).toBe(2);
    expect(await run('score', '--nope')).toBe(2);
    expect(await run('score')).toBe(2);
    expect(err.join('\n')).toMatch(/--help/);
  });

  it('lists packs and targets', async () => {
    expect(await run('targets')).toBe(0);
    expect(stdout()).toMatch(/typescript/);
    expect(stdout()).toMatch(/cloudflare-workers/);
    expect(stdout()).toMatch(/node/);
  });
});

describe('design workflow: init → validate → preview → generate', () => {
  it('writes a starter design that validates cleanly', async () => {
    expect(await run('init', '--name', 'inventory')).toBe(0);
    expect(existsSync(join(dir, 'forge.design.yaml'))).toBe(true);
    expect(await run('init')).toBe(1);
    expect(err.join('\n')).toMatch(/already exists/);
    out = [];
    expect(await run('validate')).toBe(0);
    expect(stdout()).toMatch(/Design looks good|0 error/);
  });

  it('writes a valid oauth starter', async () => {
    expect(await run('init', '--name', 'inventory', '--auth', 'oauth', '--target', 'node')).toBe(0);
    expect(await run('validate', '--strict')).toBe(0);
  });

  it('previews tools as the model sees them', async () => {
    await run('init', '--name', 'inventory');
    out = [];
    expect(await run('preview')).toBe(0);
    expect(stdout()).toMatch(/● search_items\s+\[readOnly\]/);
    expect(stdout()).toMatch(/query: string \(Free-text search/);
    out = [];
    expect(await run('preview', '--json')).toBe(0);
    expect(JSON.parse(stdout()).tools[0].name).toBe('search_items');
  });

  it('fails validation with a clear message on schema errors', async () => {
    await writeFile(join(dir, 'forge.design.yaml'), 'forge: 1\nspec: "2026-07-28"\nserver: { name: X }\n');
    expect(await run('validate')).toBe(1);
    expect(err.join('\n')).toMatch(/server\.name/);
  });

  it('generates, then reports nothing to change on a second run', async () => {
    await run('init', '--name', 'inventory');
    expect(await run('generate')).toBe(0);
    expect(existsSync(join(dir, 'src/server.ts'))).toBe(true);
    out = [];
    expect(await run('generate')).toBe(0);
    expect(stdout()).not.toMatch(/Wrote/);
  });

  it('drafts a design from an OpenAPI file', async () => {
    await writeFile(
      join(dir, 'api.yaml'),
      'openapi: 3.1.0\ninfo: { title: Todo API, version: "1" }\npaths:\n  /todos:\n    get: { operationId: listTodos, summary: List all todo items for the current user }\n',
    );
    expect(await run('init', '--from-openapi', 'api.yaml')).toBe(0);
    const text = await readFile(join(dir, 'forge.design.yaml'), 'utf8');
    expect(text).toMatch(/list_todos/);
    expect(await run('validate')).toBe(0);
  });
});

describe('score', () => {
  it('scores a server and honours --min-score', async () => {
    expect(await run('score', LOCAL_URL)).toBe(0);
    expect(stdout()).toMatch(/mcp-forge score: 100\/100/);
    io.fetch = noOriginServer();
    expect(await run('score', LOCAL_URL, '--min-score', '100')).toBe(1);
    expect(err.join('\n')).toMatch(/below --min-score/);
  });

  it('emits JSON and markdown', async () => {
    expect(await run('score', LOCAL_URL, '--format', 'json')).toBe(0);
    expect(JSON.parse(out.at(-1)!).score).toBe(100);
    expect(await run('score', LOCAL_URL, '--format', 'markdown')).toBe(0);
    expect(out.at(-1)).toMatch(/^## mcp-forge score/);
  });

  it('rejects malformed --header values', async () => {
    expect(await run('score', LOCAL_URL, '--header', 'nocolon')).toBe(2);
  });
});

describe('eval', () => {
  const perfect: ToolChooser = {
    id: 'fake-perfect',
    async choose(prompt) {
      return /mug/.test(prompt) ? { tool: 'search_items', args: { query: 'blue mug' } } : { tool: 'none' };
    },
  };
  const confused: ToolChooser = { id: 'fake-confused', choose: async () => ({ tool: 'none' }) };

  it('passes when the model picks the expected tools', async () => {
    await run('init', '--name', 'inventory');
    io.chooser = () => perfect;
    out = [];
    expect(await run('eval')).toBe(0);
    expect(stdout()).toMatch(/Pass rate: 100%/);
  });

  it('fails below --min-pass and explains why', async () => {
    await run('init', '--name', 'inventory');
    io.chooser = () => confused;
    expect(await run('eval', '--min-pass', '0.9')).toBe(1);
    expect(stdout()).toMatch(/expected search_items, model chose none/);
  });

  it('can evaluate a live server\'s tools', async () => {
    await writeFile(
      join(dir, 'forge.design.yaml'),
      'forge: 1\nspec: "2026-07-28"\nserver: { name: weather, version: 0.1.0, description: x }\nstack: {}\ntools: []\nevals:\n  - prompt: rain in Paris?\n    expect: { tool: get_forecast }\n',
    );
    io.chooser = () => ({ id: 'f', choose: async (_p, tools) => ({ tool: tools[0]!.name }) });
    expect(await run('eval', '--url', LOCAL_URL, '--json')).toBe(0);
    expect(JSON.parse(stdout()).source).toBe(LOCAL_URL);
  });
});

describe('migrate', () => {
  it('reports legacy patterns and fails --check', async () => {
    await writeFile(join(dir, 'index.ts'), "import { Server } from '@modelcontextprotocol/sdk/server/index.js';\n");
    expect(await run('migrate')).toBe(0);
    expect(stdout()).toMatch(/v1 TypeScript SDK/);
    expect(await run('migrate', '--check')).toBe(1);
  });

  it('refuses --apply on servers forge did not make', async () => {
    expect(await run('migrate', '--apply')).toBe(1);
    expect(err.join('\n')).toMatch(/not generated by mcp-forge/);
  });

  it('regenerates a forge-made server with --apply', async () => {
    await run('init', '--name', 'inventory');
    await run('generate');
    await writeFile(join(dir, 'src/http.ts'), (await readFile(join(dir, 'src/http.ts'), 'utf8')).replace('legacy: ', 'legacy:  '));
    const lockPath = join(dir, '.forge/lock.json');
    const lock = JSON.parse(await readFile(lockPath, 'utf8'));
    lock.forge = '0.0.1';
    lock.files['src/http.ts'] = 'stale';
    await writeFile(lockPath, JSON.stringify(lock));
    out = [];
    expect(await run('migrate', '--check')).toBe(1);
    expect(stdout()).toMatch(/run "mcp-forge migrate --apply"/);
    expect(await run('migrate', '--apply')).toBe(0);
    expect(stdout()).toMatch(/was forge 0\.0\.1/);
  });
});

describe('deploy', () => {
  it('runs the gates in order and dry-runs the target', async () => {
    await run('init', '--name', 'inventory');
    await run('generate');
    const calls: string[] = [];
    io.exec = async (cmd, a) => {
      calls.push([cmd, ...a].join(' '));
      return { code: 0, stdout: 'ok', stderr: '' };
    };
    out = [];
    expect(await run('deploy', '--dry-run')).toBe(0);
    expect(calls).toEqual(['npm test --silent', 'npx wrangler deploy --dry-run --outdir .wrangler/dry-run']);
    expect(stdout()).toMatch(/Dry run finished/);
  });

  it('refuses to deploy when tests fail or files are stale', async () => {
    await run('init', '--name', 'inventory');
    await run('generate');
    io.exec = async () => ({ code: 1, stdout: '1 failed', stderr: '' });
    expect(await run('deploy')).toBe(1);
    expect(err.join('\n')).toMatch(/Tests failed/);
    await writeFile(join(dir, 'forge.design.yaml'), (await readFile(join(dir, 'forge.design.yaml'), 'utf8')).replace('version: 0.1.0', 'version: 0.2.0'));
    expect(await run('deploy', '--skip-tests')).toBe(1);
    expect(err.join('\n')).toMatch(/out of date/);
  });

  it('smoke-scores the live URL after a real deploy', async () => {
    await run('init', '--name', 'inventory');
    await run('generate');
    io.exec = async (cmd) => ({ code: 0, stdout: cmd === 'npx' ? 'Deployed to https://inventory.acct.workers.dev' : 'ok', stderr: '' });
    io.fetch = goodServer();
    out = [];
    const code = await run('deploy');
    expect(stdout()).toMatch(/Live at https:\/\/inventory\.acct\.workers\.dev\/mcp/);
    expect(stdout()).toMatch(/mcp-forge score:/);
    expect([0, 1]).toContain(code);
  });
});
