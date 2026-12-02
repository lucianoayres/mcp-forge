import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanForMigration } from '../../src/migrate/scan.js';
import { generate } from '../../src/generate/generate.js';
import { parseDesign } from '../../src/design/schema.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forge-migrate-'));
});
afterEach(async () => rm(dir, { recursive: true, force: true }));

describe('scanForMigration', () => {
  it('finds 2025-era TypeScript patterns with file and line', async () => {
    await mkdir(join(dir, 'src'));
    await writeFile(
      join(dir, 'src/index.ts'),
      [
        "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';",
        "import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';",
        'const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });',
        'const answer = await server.server.elicitInput({ message: "ok?" });',
        'await server.sendLoggingMessage({ level: "info", data: "hi" });',
      ].join('\n'),
    );
    const { findings } = await scanForMigration(dir);
    const byId = Object.fromEntries(findings.map((f) => [f.id, f]));
    expect(byId['ts-sdk-v1']?.where).toBe('src/index.ts:1');
    expect(byId['protocol-sessions']?.where).toBe('src/index.ts:3');
    expect(byId['server-initiated-requests']?.where).toBe('src/index.ts:4');
    expect(byId['logging-deprecated']?.where).toBe('src/index.ts:5');
  });

  it('finds Python patterns', async () => {
    await writeFile(
      join(dir, 'server.py'),
      ['from mcp.server.fastmcp import FastMCP', 'mcp = FastMCP("x")', 'mcp.run(transport="sse")', 'await ctx.session.create_message(messages)', 'await ctx.info("working")'].join('\n'),
    );
    const ids = (await scanForMigration(dir)).findings.map((f) => f.id);
    expect(ids).toContain('http-sse-transport');
    expect(ids).toContain('server-initiated-requests');
    expect(ids).toContain('logging-deprecated');
  });

  it('ignores node_modules, dist and lock files', async () => {
    await mkdir(join(dir, 'node_modules/x'), { recursive: true });
    await writeFile(join(dir, 'node_modules/x/index.js'), "require('@modelcontextprotocol/sdk')");
    await mkdir(join(dir, 'dist'));
    await writeFile(join(dir, 'dist/index.js'), 'sessionIdGenerator');
    await writeFile(join(dir, 'package-lock.json'), '"@modelcontextprotocol/sdk"');
    expect((await scanForMigration(dir)).findings).toEqual([]);
  });

  it('flags the legacy package in package.json', async () => {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { '@modelcontextprotocol/sdk': '^1.20.0' } }, null, 2));
    const f = (await scanForMigration(dir)).findings.find((x) => x.id === 'ts-sdk-v1');
    expect(f?.where).toBe('package.json:3');
  });

  it('finds nothing in a freshly generated project (no false positives)', async () => {
    const r = parseDesign(`
forge: 1
spec: "2026-07-28"
server: { name: clean-check, version: 0.1.0, description: Test. }
stack: { language: typescript, target: cloudflare-workers, auth: oauth }
auth: { issuer: "https://auth.example.com", scopes: [a:write] }
tools:
  - name: delete_thing
    description: Delete a thing permanently by its identifier.
    input: { type: object, properties: { id: { type: string, description: Id } }, required: [id] }
    annotations: { destructiveHint: true }
    confirm: true
    scopes: [a:write]
`);
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    await generate(dir, r.design);
    expect((await scanForMigration(dir)).findings).toEqual([]);
  });

  it('reports a clean modern project as clean', async () => {
    await writeFile(join(dir, 'server.ts'), "import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';\n");
    const result = await scanForMigration(dir);
    expect(result.findings).toEqual([]);
    expect(result.filesScanned).toBe(1);
  });
});
