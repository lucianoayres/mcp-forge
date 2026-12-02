/**
 * End-to-end: the promise mcp-forge makes, checked for real.
 * generate → npm install → typecheck → generated tests → run on Node over real
 * HTTP → score ≥ threshold. Plus an OAuth server with real signed JWTs, the
 * MRTR confirmation flow, per-tool scopes, and a Workers bundle (wrangler dry run).
 *
 * Slow (installs dependencies). Run with: npm run test:e2e
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseDesign } from '../../src/design/schema.js';
import { generate } from '../../src/generate/generate.js';
import { runScorecard } from '../../src/score/scorecard.js';
import { McpProbe } from '../../src/score/probe.js';
import { exec } from '../../src/targets/exec.js';
import { scanForMigration } from '../../src/migrate/scan.js';

const children: ChildProcess[] = [];
const dirs: string[] = [];
const servers: Server[] = [];

afterAll(async () => {
  // Each server runs in its own process group: kill the group, so the tsx → node grandchild dies too.
  for (const c of children) {
    try {
      if (c.pid) process.kill(-c.pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
  for (const s of servers) s.close();
  if (!process.env.KEEP_E2E) for (const d of dirs) await rm(d, { recursive: true, force: true });
});

async function project(designYaml: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'forge-e2e-'));
  dirs.push(dir);
  await writeFile(join(dir, 'forge.design.yaml'), designYaml);
  const parsed = parseDesign(designYaml);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const report = await generate(dir, parsed.design);
  expect(report.conflicts).toEqual([]);
  const install = await exec('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error'], dir);
  expect(install.code, install.stderr).toBe(0);
  return dir;
}

/** A port the OS says is free right now. */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createNetServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

async function startNode(dir: string, port: number, env: Record<string, string> = {}): Promise<string> {
  const busy = await fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false);
  if (busy) throw new Error(`port ${port} is already in use; a server from an earlier run may still be alive`);
  const child = spawn('npx', ['tsx', 'src/node.ts'], { cwd: dir, env: { ...process.env, PORT: String(port), ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  children.push(child);
  let log = '';
  child.stderr.on('data', (d) => (log += d));
  child.stdout.on('data', (d) => (log += d));
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return `http://127.0.0.1:${port}/mcp`;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`server did not start:\n${log}`);
}

const PUBLIC_DESIGN = `
forge: 1
spec: "2026-07-28"
server: { name: e2e-public, version: 0.1.0, description: Public read-only catalogue for e2e tests. }
stack: { language: typescript, target: cloudflare-workers, auth: none }
tools:
  - name: search_items
    description: Search catalogue items by free text. Returns up to 20 matches with id and title.
    input:
      type: object
      properties: { query: { type: string, description: Free-text query }, tags: { type: array, items: { type: string }, description: Optional tags } }
      required: [query]
      additionalProperties: false
    output: { type: object, properties: { items: { type: array, items: { type: object, properties: { id: { type: string }, title: { type: string } } } } } }
    annotations: { readOnlyHint: true }
`;

describe('public server on Cloudflare Workers', () => {
  let dir: string;
  let url: string;

  beforeAll(async () => {
    dir = await project(PUBLIC_DESIGN);
    url = await startNode(dir, await freePort());
  });

  it('typechecks and passes its generated tests', async () => {
    const tsc = await exec('npx', ['tsc', '--noEmit'], dir);
    expect(tsc.code, tsc.stdout + tsc.stderr).toBe(0);
    const test = await exec('npx', ['vitest', 'run'], dir);
    expect(test.code, test.stdout + test.stderr).toBe(0);
  });

  it('scores 100 over real HTTP', async () => {
    const card = await runScorecard(url);
    const notPassing = card.categories.flatMap((c) => c.checks).filter((c) => c.status === 'fail' || c.status === 'warn');
    expect(notPassing).toEqual([]);
    expect(card.score).toBe(100);
  });

  it('scans clean for migration', async () => {
    expect((await scanForMigration(dir)).findings).toEqual([]);
  });

  it('bundles for Workers (wrangler deploy --dry-run)', async () => {
    const r = await exec('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', '.wrangler/dry-run'], dir);
    expect(r.code, r.stdout + r.stderr).toBe(0);
  });
});

describe('OAuth server on Node, with real JWTs', () => {
  let ASPORT: number;
  let MCPPORT: number;
  let issuer: string;
  let endpoint: string;
  let dir: string;
  let sign: (scopes: string[], aud?: string) => Promise<string>;

  beforeAll(async () => {
    ASPORT = await freePort();
    MCPPORT = await freePort();
    issuer = `http://127.0.0.1:${ASPORT}`;
    endpoint = `http://127.0.0.1:${MCPPORT}/mcp`;
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'e2e', alg: 'RS256', use: 'sig' };
    sign = (scopes, aud = endpoint) =>
      new SignJWT({ scope: scopes.join(' '), client_id: 'e2e-client' })
        .setProtectedHeader({ alg: 'RS256', kid: 'e2e' })
        .setIssuer(issuer)
        .setAudience(aud)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

    // A tiny authorization server: discovery metadata + JWKS.
    const as = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/.well-known/oauth-authorization-server') {
        res.end(JSON.stringify({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          code_challenge_methods_supported: ['S256'],
          client_id_metadata_document_supported: true,
          authorization_response_iss_parameter_supported: true,
        }));
      } else if (req.url === '/jwks') res.end(JSON.stringify({ keys: [jwk] }));
      else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
    await new Promise<void>((r) => as.listen(ASPORT, '127.0.0.1', r));
    servers.push(as);

    dir = await project(`
forge: 1
spec: "2026-07-28"
server: { name: e2e-oauth, version: 0.1.0, description: Alert management for e2e tests. }
stack: { language: typescript, target: node, auth: oauth }
auth: { issuer: "${issuer}", scopes: [alerts:read, alerts:write] }
tools:
  - name: get_status
    description: Check whether the alert service is up. Anyone can call this, no login needed.
    annotations: { readOnlyHint: true }
    public: true
  - name: list_alerts
    description: List the weather alerts the current user is subscribed to.
    annotations: { readOnlyHint: true }
    scopes: [alerts:read]
  - name: delete_alert
    description: Delete one of the user's weather alert subscriptions. This cannot be undone.
    input: { type: object, properties: { alert_id: { type: string, description: The alert id } }, required: [alert_id], additionalProperties: false }
    annotations: { destructiveHint: true }
    confirm: true
    scopes: [alerts:write]
`);
    await startNode(dir, MCPPORT);
  });

  it('typechecks and passes its generated tests', async () => {
    const tsc = await exec('npx', ['tsc', '--noEmit'], dir);
    expect(tsc.code, tsc.stdout + tsc.stderr).toBe(0);
    const test = await exec('npx', ['vitest', 'run'], dir);
    expect(test.code, test.stdout + test.stderr).toBe(0);
  });

  it('scores 100 anonymously (public tools + protected tools) and with a token', async () => {
    const anon = await runScorecard(endpoint);
    expect(anon.partial).toBe(false);
    const anonFailing = anon.categories.flatMap((c) => c.checks).filter((c) => c.status === 'fail' || c.status === 'warn');
    expect(anonFailing).toEqual([]);
    const security = anon.categories.find((c) => c.id === 'security')!.checks;
    expect(security.find((c) => c.id === 'sec-rejects-bad-token')!.status).toBe('pass');
    expect(security.find((c) => c.id === 'sec-protected-resource-metadata')!.status).toBe('pass');

    const card = await runScorecard(endpoint, { headers: { authorization: `Bearer ${await sign(['alerts:read', 'alerts:write'])}` } });
    const notPassing = card.categories.flatMap((c) => c.checks).filter((c) => c.status === 'fail' || c.status === 'warn');
    expect(notPassing).toEqual([]);
    expect(card.score).toBe(100);
  });

  it('rejects a token issued for another resource (audience check)', async () => {
    const probe = new McpProbe(endpoint, { headers: { authorization: `Bearer ${await sign(['alerts:read'], 'https://other.example.com/mcp')}` } });
    expect((await probe.rpc('tools/list')).status).toBe(401);
  });

  it('enforces per-tool scopes with a 403 step-up challenge', async () => {
    const probe = new McpProbe(endpoint, { headers: { authorization: `Bearer ${await sign(['alerts:read'])}` } });
    const r = await probe.rpc('tools/call', { name: 'delete_alert', arguments: { alert_id: 'a1' } });
    expect(r.status).toBe(403);
    expect(r.headers.get('www-authenticate')).toMatch(/insufficient_scope/);
    expect(r.headers.get('www-authenticate')).toMatch(/alerts:write/);
  });

  it('serves public tools without a token, and challenges protected ones', async () => {
    const anon = new McpProbe(endpoint);
    const listed = await anon.rpc('tools/list');
    expect(listed.status).toBe(200);
    const pub = await anon.rpc('tools/call', { name: 'get_status', arguments: {} });
    expect(pub.status).toBe(200);
    expect(JSON.stringify(pub.message?.result?.content)).toMatch(/get_status is not implemented yet/);
    const prot = await anon.rpc('tools/call', { name: 'list_alerts', arguments: {} });
    expect(prot.status).toBe(401);
    expect(prot.headers.get('www-authenticate')).toMatch(/resource_metadata=/);
  });

  it('cannot be tricked by a spoofed Mcp-Name header into running a protected tool anonymously', async () => {
    const anon = new McpProbe(endpoint);
    const spoofed = await anon.rpc('tools/call', { name: 'delete_alert', arguments: { alert_id: 'a1' } }, { mcpName: 'get_status' });
    expect([400, 401]).toContain(spoofed.status);
    // 2025-era request (no envelope, no routing headers) with a spoofed header
    const legacy = await anon.raw('POST', {
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-method': 'tools/call', 'mcp-name': 'get_status' },
      body: { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'delete_alert', arguments: { alert_id: 'a1' } } },
    });
    expect(legacy.status).toBe(401);
  });

  it('enforces scopes for 2025-era requests too (no routing headers to trust)', async () => {
    const probe = new McpProbe(endpoint, { headers: { authorization: `Bearer ${await sign(['alerts:read'])}` } });
    const legacy = await probe.raw('POST', {
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'delete_alert', arguments: { alert_id: 'a1' } } },
    });
    expect(legacy.status).toBe(403);
    const spoofed = await probe.raw('POST', {
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-method': 'tools/call', 'mcp-name': 'list_alerts' },
      body: { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'delete_alert', arguments: { alert_id: 'a1' } } },
    });
    expect(spoofed.status).toBe(403);
  });

  it('asks for confirmation through MRTR before a destructive call', async () => {
    const probe = new McpProbe(endpoint, { headers: { authorization: `Bearer ${await sign(['alerts:read', 'alerts:write'])}` } });
    const withElicitation = { 'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } } };

    const noCap = await probe.rpc('tools/call', { name: 'delete_alert', arguments: { alert_id: 'a1' } });
    expect(noCap.message?.result?.isError).toBe(true);

    const first = await probe.rpc('tools/call', { name: 'delete_alert', arguments: { alert_id: 'a1' }, _meta: withElicitation });
    expect(first.message?.result?.resultType).toBe('input_required');
    expect(first.message?.result?.inputRequests).toHaveProperty('confirm');

    const retry = await probe.rpc('tools/call', {
      name: 'delete_alert',
      arguments: { alert_id: 'a1' },
      inputResponses: { confirm: { action: 'accept', content: { confirm: true } } },
      _meta: withElicitation,
    });
    expect(retry.message?.result?.resultType).toBe('complete');
    // The generated stub runs after confirmation and says it is not implemented yet.
    expect(JSON.stringify(retry.message?.result?.content)).toMatch(/delete_alert is not implemented yet/);
  });
});
