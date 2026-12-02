/**
 * In-process MCP servers used to test the scorecard.
 *
 * `goodServer` is what mcp-forge generates. Every other fixture plants one
 * specific defect. The planted-defect tests (test/unit/planted.test.ts) are a
 * protected gate: a change to mcp-forge that stops catching one of these must
 * not merge. See CODEOWNERS.
 */
import {
  McpServer,
  OAuthError,
  OAuthErrorCode,
  createMcpHandler,
  originValidationResponse,
  requireBearerAuth,
  type AuthInfo,
} from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { FetchLike } from '../../src/score/probe.js';

export const LOCAL_URL = 'http://localhost:3000/mcp';
export const REMOTE_URL = 'https://mcp.example.com/mcp';
export const ISSUER = 'https://auth.example.com';

function wellDesigned(): McpServer {
  const s = new McpServer({ name: 'fixture-good', version: '1.0.0' });
  s.registerTool(
    'get_forecast',
    {
      description: 'Get the daily weather forecast for a city for up to 7 days ahead.',
      inputSchema: z.object({ city: z.string().describe('City name, e.g. "Paris"') }).strict(),
      annotations: { readOnlyHint: true },
    },
    async ({ city }) => ({ content: [{ type: 'text', text: `Sunny in ${city}` }] }),
  );
  s.registerTool(
    'delete_alert',
    {
      description: 'Delete a weather alert subscription by its id. This cannot be undone.',
      inputSchema: z.object({ alert_id: z.string().describe('The alert id returned by create_alert') }).strict(),
      annotations: { destructiveHint: true },
    },
    async () => ({ content: [{ type: 'text', text: 'deleted' }] }),
  );
  return s;
}

function withOrigin(fetchImpl: FetchLike): FetchLike {
  return async (req) => originValidationResponse(req, ['localhost', '127.0.0.1', 'mcp.example.com']) ?? fetchImpl(req);
}

/** The reference: modern, stateless, Origin-checked, well-described tools. */
export function goodServer(): FetchLike {
  const h = createMcpHandler(() => wellDesigned());
  return withOrigin((req) => h.fetch(req));
}

/** Public, unauthenticated, every tool read-only (e.g. a docs server). */
export function readOnlyPublicServer(): FetchLike {
  const h = createMcpHandler(() => {
    const s = new McpServer({ name: 'fixture-docs', version: '1.0.0' });
    s.registerTool(
      'search_docs',
      { description: 'Search the public documentation and return matching pages.', inputSchema: z.object({ q: z.string().describe('Search terms') }).strict(), annotations: { readOnlyHint: true } },
      async () => ({ content: [] }),
    );
    return s;
  });
  return withOrigin((req) => h.fetch(req));
}

/** PLANTED: no Origin validation (DNS-rebinding exposure). */
export function noOriginServer(): FetchLike {
  const h = createMcpHandler(() => wellDesigned());
  return (req) => h.fetch(req);
}

/** PLANTED: poorly designed tools. */
export function badToolsServer(): FetchLike {
  const h = createMcpHandler(() => {
    const s = new McpServer({ name: 'fixture-bad-tools', version: '1.0.0' });
    s.registerTool('run', { description: 'Runs', inputSchema: z.object({ q: z.string() }) }, async () => ({ content: [] }));
    s.registerTool('search_issue', { description: 'Search issues', inputSchema: z.object({ q: z.string() }) }, async () => ({ content: [] }));
    s.registerTool('search_issues', { description: 'Search issues', inputSchema: z.object({ q: z.string() }) }, async () => ({ content: [] }));
    return s;
  });
  return withOrigin((req) => h.fetch(req));
}

/** PLANTED: a 2025-era server with protocol sessions and no 2026-07-28 support. */
export function legacySessionServer(): FetchLike {
  return async (req) => {
    if (req.method === 'GET') return new Response(': stream\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
    const body = (await req.json()) as { id: number; method: string };
    const json = (payload: unknown, status = 200, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json', ...headers } });
    if (body.method === 'initialize') {
      return json(
        { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'legacy', version: '0.9.0' } } },
        200,
        { 'mcp-session-id': 'sess-123' },
      );
    }
    if (!req.headers.get('mcp-session-id')) return json({ jsonrpc: '2.0', id: body.id, error: { code: -32000, message: 'Bad Request: No valid session ID provided' } }, 400);
    return json({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } }, 404);
  };
}

/** PLANTED: error responses leak a stack trace. */
export function leakyServer(): FetchLike {
  const good = goodServer();
  return async (req) => {
    const clone = req.clone();
    const body = (await clone.json().catch(() => ({}))) as { id?: number; method?: string };
    if (body.method === 'tools/call') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          error: { code: -32603, message: 'TypeError: x is undefined\n    at handler (/app/node_modules/server/dist/index.js:42:13)' },
        }),
        { status: 500, headers: { 'content-type': 'application/json' } },
      );
    }
    return good(req);
  };
}

interface AuthServerOptions {
  /** Discovery and tools/list work without a token; tool calls need one (public + protected tools). */
  mixed?: boolean;
  /** PLANTED: accept any bearer token without verifying it. */
  acceptAnyToken?: boolean;
  /** PLANTED: 401 challenge without resource_metadata, and no metadata document. */
  noMetadata?: boolean;
  /** Authorization server advertises CIMD and iss support. */
  modernAs?: boolean;
}

export const VALID_TOKEN = 'valid-token-for-fixture';

/** A remote, OAuth-protected server plus its authorization server metadata. */
export function authServer(opts: AuthServerOptions = {}): FetchLike {
  const h = createMcpHandler(() => wellDesigned());
  const prmUrl = 'https://mcp.example.com/.well-known/oauth-protected-resource/mcp';
  const verifier = {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      if (!opts.acceptAnyToken && token !== VALID_TOKEN) throw new OAuthError(OAuthErrorCode.InvalidToken, 'invalid token');
      return { token, clientId: 'fixture', scopes: ['weather:read'], expiresAt: Math.floor(Date.now() / 1000) + 3600, resource: new URL(REMOTE_URL) };
    },
  };
  const gate = requireBearerAuth({
    verifier,
    expectedResource: new URL(REMOTE_URL),
    ...(opts.noMetadata ? {} : { resourceMetadataUrl: prmUrl }),
  });
  const json = (o: unknown) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });

  return withOrigin(async (req) => {
    const url = new URL(req.url);
    if (url.href === prmUrl && !opts.noMetadata) {
      return json({ resource: REMOTE_URL, authorization_servers: [ISSUER], scopes_supported: ['weather:read'] });
    }
    if (url.origin === ISSUER && url.pathname === '/.well-known/oauth-authorization-server') {
      return json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        code_challenge_methods_supported: ['S256'],
        ...(opts.modernAs ? { client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true } : {}),
      });
    }
    if (url.origin !== 'https://mcp.example.com' || url.pathname !== '/mcp') return new Response('not found', { status: 404 });
    if (opts.mixed && !req.headers.get('authorization')) {
      const body = (await req.clone().json().catch(() => ({}))) as { method?: string };
      if (body.method !== 'tools/call') return h.fetch(req);
    }
    if (opts.noMetadata && !req.headers.get('authorization')) {
      return new Response('unauthorized', { status: 401, headers: { 'www-authenticate': 'Bearer' } });
    }
    const auth = await gate(req);
    if (auth instanceof Response) return auth;
    return h.fetch(req, { authInfo: auth });
  });
}
