import { lintTools, type McpToolLike } from '../design/tool-lint.js';
import { CURRENT_SPEC, ERROR, META } from '../spec/revision.js';
import type { McpProbe, ProbeResponse } from './probe.js';

export type CategoryId = 'spec' | 'conformance' | 'stateless' | 'security' | 'usability';
export type CheckStatus = 'pass' | 'warn' | 'fail' | 'skip';

export interface CheckResult {
  status: CheckStatus;
  detail: string;
  fix?: string;
  /** Set when `mcp-forge migrate` can fix this automatically for forge-generated servers. */
  migratable?: boolean;
}

export interface Check {
  id: string;
  category: CategoryId;
  title: string;
  /** Relative weight inside its category. 0 = informational. */
  weight: number;
  run(ctx: CheckContext): Promise<CheckResult>;
}

export interface ScoreOptions {
  /** The server is intentionally public and unauthenticated (skips the "no auth" warning). */
  public?: boolean;
}

/** Shared, memoised probe results so each request is sent once. */
export class CheckContext {
  private cache = new Map<string, Promise<unknown>>();
  constructor(
    readonly probe: McpProbe,
    readonly options: ScoreOptions = {},
  ) {}

  get isLocal(): boolean {
    return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(this.probe.url.hostname);
  }

  memo<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (!this.cache.has(key)) this.cache.set(key, fn());
    return this.cache.get(key) as Promise<T>;
  }

  discover(): Promise<ProbeResponse> {
    return this.memo('discover', () => this.probe.rpc('server/discover'));
  }

  toolsList(): Promise<ProbeResponse> {
    return this.memo('tools', () => this.probe.rpc('tools/list'));
  }

  anonymousToolsList(): Promise<ProbeResponse> {
    return this.memo('tools-anon', () => this.probe.rpc('tools/list', {}, { anonymous: true }));
  }

  legacy(): Promise<ProbeResponse> {
    return this.memo('legacy', () => this.probe.legacyInitialize());
  }

  async modern(): Promise<boolean> {
    const d = await this.discover();
    const versions = d.message?.result?.supportedVersions;
    return d.status === 200 && Array.isArray(versions) && versions.includes(CURRENT_SPEC);
  }

  async tools(): Promise<McpToolLike[] | undefined> {
    const r = await this.toolsList();
    const tools = r.message?.result?.tools;
    return Array.isArray(tools) ? (tools as McpToolLike[]) : undefined;
  }

  /** True when our own (possibly authenticated) requests are refused with 401. */
  async blockedByAuth(): Promise<boolean> {
    return (await this.discover()).status === 401;
  }

  /** True when the server refuses unauthenticated requests with 401. */
  async authRequired(): Promise<boolean> {
    return (await this.anonymousToolsList()).status === 401;
  }

  /** A request carrying a token the server cannot possibly have issued. */
  badTokenResponse(): Promise<ProbeResponse> {
    return this.memo('bad-token', () => this.probe.rpc('tools/list', {}, { anonymous: true, headers: { authorization: 'Bearer mcp-forge-invalid-token' } }));
  }

  /**
   * Whether the server uses OAuth at all: either everything needs a token, or some
   * tools are public but the server publishes protected resource metadata (mixed).
   */
  async authEnabled(): Promise<boolean> {
    if (await this.authRequired()) return true;
    return (await protectedResourceMetadata(this)).doc !== undefined;
  }

  /** The 401 challenge to inspect: from an anonymous request, or (mixed servers) from a bad token. */
  async challenge(): Promise<string> {
    const anon = await this.anonymousToolsList();
    const r = anon.status === 401 ? anon : await this.badTokenResponse();
    return r.status === 401 ? (r.headers.get('www-authenticate') ?? '') : '';
  }
}

const NOT_MODERN: CheckResult = {
  status: 'fail',
  detail: `The server does not speak ${CURRENT_SPEC}, so this cannot pass.`,
  fix: 'Upgrade to an SDK that implements the current spec (TypeScript: @modelcontextprotocol/server v2).',
  migratable: true,
};

const NEEDS_TOKEN: CheckResult = {
  status: 'skip',
  detail: 'The server requires authentication. Pass --token (or --header) to run protocol checks.',
};

async function requireModern(ctx: CheckContext, fn: () => Promise<CheckResult>): Promise<CheckResult> {
  if (await ctx.blockedByAuth()) return NEEDS_TOKEN;
  return (await ctx.modern()) ? fn() : NOT_MODERN;
}

function errCode(r: ProbeResponse): number | undefined {
  return r.message?.error?.code;
}

function describe(r: ProbeResponse): string {
  const e = r.message?.error;
  return e ? `HTTP ${r.status}, error ${e.code} "${e.message.slice(0, 120)}"` : `HTTP ${r.status}`;
}

export const CHECKS: Check[] = [
  // ── Spec currency ────────────────────────────────────────────────────────
  {
    id: 'spec-discover',
    category: 'spec',
    title: 'Answers server/discover',
    weight: 2,
    async run(ctx) {
      if (await ctx.blockedByAuth()) return NEEDS_TOKEN;
      const r = await ctx.discover();
      if (r.status === 200 && r.message?.result) {
        return { status: 'pass', detail: `supportedVersions: ${JSON.stringify(r.message.result.supportedVersions ?? [])}` };
      }
      return {
        status: 'fail',
        detail: `server/discover failed (${describe(r)}). Servers MUST implement it in ${CURRENT_SPEC}.`,
        fix: 'Upgrade to an SDK that implements the current spec.',
        migratable: true,
      };
    },
  },
  {
    id: 'spec-current',
    category: 'spec',
    title: `Supports the current revision (${CURRENT_SPEC})`,
    weight: 3,
    async run(ctx) {
      if (await ctx.blockedByAuth()) return NEEDS_TOKEN;
      if (await ctx.modern()) return { status: 'pass', detail: `Speaks ${CURRENT_SPEC}.` };
      const legacy = await ctx.legacy();
      const v = legacy.message?.result?.protocolVersion;
      return {
        status: 'fail',
        detail: v ? `Only speaks the older revision ${String(v)}.` : 'Could not negotiate any protocol revision.',
        fix: `Migrate to ${CURRENT_SPEC}: stateless requests, server/discover, MRTR instead of server-initiated requests.`,
        migratable: true,
      };
    },
  },
  {
    id: 'spec-legacy-fallback',
    category: 'spec',
    title: 'Still serves 2025-era clients',
    weight: 0,
    async run(ctx) {
      if (await ctx.blockedByAuth()) return NEEDS_TOKEN;
      const r = await ctx.legacy();
      const v = r.message?.result?.protocolVersion;
      return v
        ? { status: 'pass', detail: `Answers initialize with ${String(v)}, so older clients keep working.` }
        : { status: 'skip', detail: 'Does not answer 2025-era initialize (fine for a modern-only endpoint).' };
    },
  },

  // ── Protocol conformance ──────────────────────────────────────────────────
  {
    id: 'conf-envelope-required',
    category: 'conformance',
    title: 'Rejects requests without the _meta envelope',
    weight: 2,
    run: (ctx) =>
      requireModern(ctx, async () => {
        const r = await ctx.probe.rpc('tools/list', {}, { omitMeta: true });
        return r.status === 400 && errCode(r) === ERROR.invalidParams
          ? { status: 'pass', detail: 'Missing envelope → 400 / -32602.' }
          : { status: 'fail', detail: `Expected 400 with -32602, got ${describe(r)}.`, fix: 'Validate the per-request _meta envelope on every request.' };
      }),
  },
  {
    id: 'conf-unsupported-version',
    category: 'conformance',
    title: 'Rejects unknown protocol versions correctly',
    weight: 2,
    run: (ctx) =>
      requireModern(ctx, async () => {
        const r = await ctx.probe.rpc('tools/list', {}, { version: '1999-01-01' });
        const data = r.message?.error?.data as { supported?: unknown } | undefined;
        if (errCode(r) === ERROR.unsupportedProtocolVersion && Array.isArray(data?.supported)) {
          return { status: 'pass', detail: 'Unknown version → -32022 with data.supported.' };
        }
        return { status: 'fail', detail: `Expected -32022 with data.supported, got ${describe(r)}.`, fix: 'Return UnsupportedProtocolVersionError (-32022) listing supported versions.' };
      }),
  },
  {
    id: 'conf-routing-headers',
    category: 'conformance',
    title: 'Validates Mcp-Method / Mcp-Name routing headers',
    weight: 2,
    run: (ctx) =>
      requireModern(ctx, async () => {
        const method = await ctx.probe.rpc('tools/list', {}, { headers: { 'mcp-method': 'prompts/list' } });
        const tools = (await ctx.tools()) ?? [];
        let nameOk = true;
        let nameDetail = 'no tools to test Mcp-Name with';
        if (tools[0]) {
          const n = await ctx.probe.rpc('tools/call', { name: tools[0].name, arguments: {} }, { mcpName: `${tools[0].name}-mismatch` });
          if (n.status === 401) {
            nameDetail = 'Mcp-Name not tested (tool calls need a token; pass --token)';
          } else {
            nameOk = n.status === 400 && errCode(n) === ERROR.headerMismatch;
            nameDetail = `Mcp-Name mismatch → ${describe(n)}`;
          }
        }
        const methodOk = method.status === 400 && errCode(method) === ERROR.headerMismatch;
        if (methodOk && nameOk) return { status: 'pass', detail: `Mcp-Method mismatch → 400 / -32020; ${nameDetail}.` };
        return {
          status: 'fail',
          detail: `Mcp-Method mismatch → ${describe(method)}; ${nameDetail}. Both must be 400 / -32020.`,
          fix: 'Reject requests whose routing headers disagree with the body, so gateways cannot be tricked.',
        };
      }),
  },
  {
    id: 'conf-result-shape',
    category: 'conformance',
    title: 'Results carry resultType, ttlMs and cacheScope',
    weight: 2,
    run: (ctx) =>
      requireModern(ctx, async () => {
        const r = (await ctx.toolsList()).message?.result;
        if (!r) return { status: 'fail', detail: 'tools/list returned no result.' };
        const missing = ['resultType', 'ttlMs', 'cacheScope'].filter((k) => r[k] === undefined);
        return missing.length
          ? { status: 'fail', detail: `tools/list result is missing ${missing.join(', ')}.`, fix: 'Every result needs resultType; list results need ttlMs and cacheScope.' }
          : { status: 'pass', detail: `resultType=${String(r.resultType)}, ttlMs=${String(r.ttlMs)}, cacheScope=${String(r.cacheScope)}.` };
      }),
  },
  {
    id: 'conf-server-info',
    category: 'conformance',
    title: 'Results include serverInfo in _meta',
    weight: 1,
    run: (ctx) =>
      requireModern(ctx, async () => {
        const meta = (await ctx.toolsList()).message?.result?._meta as Record<string, unknown> | undefined;
        return meta?.[META.serverInfo]
          ? { status: 'pass', detail: `serverInfo: ${JSON.stringify(meta[META.serverInfo])}` }
          : { status: 'warn', detail: 'No io.modelcontextprotocol/serverInfo in result _meta (SHOULD).' };
      }),
  },
  {
    id: 'conf-unknown-method',
    category: 'conformance',
    title: 'Unknown methods return -32601',
    weight: 1,
    run: (ctx) =>
      requireModern(ctx, async () => {
        const r = await ctx.probe.rpc('forge/does-not-exist');
        if (r.status === 401) return { status: 'skip', detail: 'Needs a token for non-public methods (pass --token).' };
        return errCode(r) === ERROR.methodNotFound
          ? { status: 'pass', detail: `Unknown method → ${describe(r)}.` }
          : { status: 'fail', detail: `Expected -32601, got ${describe(r)}.` };
      }),
  },
  {
    id: 'conf-get-not-allowed',
    category: 'conformance',
    title: 'GET on the endpoint returns 405',
    weight: 1,
    async run(ctx) {
      if (await ctx.blockedByAuth()) return NEEDS_TOKEN;
      const r = await ctx.probe.raw('GET', { headers: { accept: 'text/event-stream' } });
      if (r.status === 401) return { status: 'skip', detail: 'GET needs a token here (pass --token to check it).' };
      return r.status === 405
        ? { status: 'pass', detail: 'GET → 405 (the GET stream was removed in 2026-07-28).' }
        : { status: 'warn', detail: `GET → HTTP ${r.status}; the 2026-07-28 endpoint is POST-only.`, migratable: true };
    },
  },
  {
    id: 'conf-tools-deterministic',
    category: 'conformance',
    title: 'tools/list order is deterministic',
    weight: 1,
    run: (ctx) =>
      requireModern(ctx, async () => {
        const a = (await ctx.tools())?.map((t) => t.name);
        const again = await ctx.probe.rpc('tools/list');
        const b = (again.message?.result?.tools as McpToolLike[] | undefined)?.map((t) => t.name);
        if (!a || !b) return { status: 'fail', detail: 'tools/list did not return a tool array.' };
        return JSON.stringify(a) === JSON.stringify(b)
          ? { status: 'pass', detail: `${plural(a.length, 'tool')}, same order on repeat.` }
          : { status: 'warn', detail: 'tools/list order changed between calls (SHOULD be deterministic; it breaks prompt caching).' };
      }),
  },

  // ── Statelessness ────────────────────────────────────────────────────────
  {
    id: 'state-no-session',
    category: 'stateless',
    title: 'No Mcp-Session-Id sessions',
    weight: 2,
    async run(ctx) {
      if (await ctx.blockedByAuth()) return NEEDS_TOKEN;
      const responses = [await ctx.toolsList(), await ctx.legacy()];
      const withSession = responses.filter((r) => r.headers.get('mcp-session-id'));
      return withSession.length
        ? {
            status: 'fail',
            detail: 'Server issues Mcp-Session-Id. Protocol sessions were removed in 2026-07-28.',
            fix: 'Drop sessions; keep cross-call state in explicit handles passed as tool arguments.',
            migratable: true,
          }
        : { status: 'pass', detail: 'No session header issued.' };
    },
  },
  {
    id: 'state-no-handshake',
    category: 'stateless',
    title: 'Serves requests without an initialize handshake',
    weight: 2,
    run: (ctx) =>
      requireModern(ctx, async () => {
        const r = await ctx.toolsList();
        return r.status === 200 && r.message?.result
          ? { status: 'pass', detail: 'tools/list works as a cold, first request.' }
          : { status: 'fail', detail: `Cold tools/list failed (${describe(r)}).` };
      }),
  },
  {
    id: 'state-independent',
    category: 'stateless',
    title: 'Same answer for different clients',
    weight: 1,
    run: (ctx) =>
      requireModern(ctx, async () => {
        const a = await ctx.tools();
        const other = await ctx.probe.rpc('tools/list', { _meta: { [META.clientInfo]: { name: 'another-client', version: '9.9.9' } } });
        const b = other.message?.result?.tools as McpToolLike[] | undefined;
        if (!a || !b) return { status: 'fail', detail: 'tools/list did not return a tool array.' };
        return JSON.stringify(a) === JSON.stringify(b)
          ? { status: 'pass', detail: 'Tool list does not depend on the calling client.' }
          : { status: 'warn', detail: 'Tool list differs by clientInfo. List endpoints should not vary per connection.' };
      }),
  },

  // ── Security ─────────────────────────────────────────────────────────────
  {
    id: 'sec-https',
    category: 'security',
    title: 'Uses HTTPS',
    weight: 2,
    async run(ctx) {
      if (ctx.isLocal) return { status: 'skip', detail: 'Local server.' };
      return ctx.probe.url.protocol === 'https:'
        ? { status: 'pass', detail: 'HTTPS.' }
        : { status: 'fail', detail: 'Remote server over plain HTTP: tokens and data travel in clear text.' };
    },
  },
  {
    id: 'sec-origin',
    category: 'security',
    title: 'Rejects foreign Origin headers',
    weight: 3,
    async run(ctx) {
      const r = await ctx.probe.rpc('tools/list', {}, { headers: { origin: 'https://evil.example' } });
      if (r.status === 403) return { status: 'pass', detail: 'Origin https://evil.example → 403.' };
      if (r.status === 401) return { status: 'skip', detail: 'Request was refused for lack of auth before the Origin check could be observed.' };
      return {
        status: 'fail',
        detail: `Origin https://evil.example → HTTP ${r.status}. Servers MUST validate Origin (DNS rebinding).`,
        fix: 'Reject requests whose Origin is not on an allowlist with 403 (originValidationResponse in the TS SDK).',
      };
    },
  },
  {
    id: 'sec-auth-present',
    category: 'security',
    title: 'Requires authentication',
    weight: 2,
    async run(ctx) {
      if (await ctx.authRequired()) return { status: 'pass', detail: 'Unauthenticated requests get 401.' };
      if (await ctx.authEnabled()) return { status: 'pass', detail: 'OAuth-protected, with some public tools: discovery and public tools are open, the rest need a token.' };
      if (ctx.isLocal) return { status: 'skip', detail: 'Local server without auth (acceptable for development).' };
      if (ctx.options.public) return { status: 'skip', detail: 'Declared public with --public.' };
      const tools = await ctx.tools();
      if (tools && tools.length > 0 && tools.every((t) => t.annotations?.readOnlyHint === true)) {
        return { status: 'pass', detail: 'Public server whose tools are all annotated read-only: authentication is not required.' };
      }
      return {
        status: 'warn',
        detail: 'Remote server accepts unauthenticated requests. Fine only for public, read-only data.',
        fix: 'Add OAuth 2.1 (protected resource metadata + bearer tokens), or pass --public if this is intended.',
      };
    },
  },
  {
    id: 'sec-auth-challenge',
    category: 'security',
    title: '401 challenge points to protected resource metadata',
    weight: 2,
    async run(ctx) {
      if (!(await ctx.authEnabled())) return { status: 'skip', detail: 'No authentication required.' };
      const h = await ctx.challenge();
      return /^Bearer\b/i.test(h) && /resource_metadata="?https?:\/\//i.test(h)
        ? { status: 'pass', detail: `WWW-Authenticate: ${h.slice(0, 160)}` }
        : {
            status: 'fail',
            detail: `401 without a usable challenge (WWW-Authenticate: "${h.slice(0, 120)}").`,
            fix: 'Send WWW-Authenticate: Bearer resource_metadata="<RFC 9728 URL>" so clients can discover the authorization server.',
          };
    },
  },
  {
    id: 'sec-protected-resource-metadata',
    category: 'security',
    title: 'Publishes RFC 9728 protected resource metadata',
    weight: 2,
    async run(ctx) {
      if (!(await ctx.authEnabled())) return { status: 'skip', detail: 'No authentication required.' };
      const prm = await protectedResourceMetadata(ctx);
      if (!prm.doc) return { status: 'fail', detail: prm.error ?? 'No protected resource metadata found.', fix: 'Serve /.well-known/oauth-protected-resource for this endpoint.' };
      const problems: string[] = [];
      if (!Array.isArray(prm.doc.authorization_servers) || prm.doc.authorization_servers.length === 0) problems.push('no authorization_servers');
      if (typeof prm.doc.resource !== 'string') problems.push('no resource');
      else if (stripSlash(prm.doc.resource) !== stripSlash(ctx.probe.url.href)) problems.push(`resource "${prm.doc.resource}" does not match the endpoint`);
      return problems.length
        ? { status: 'fail', detail: `Metadata at ${prm.url}: ${problems.join('; ')}.` }
        : { status: 'pass', detail: `Metadata at ${prm.url} names ${(prm.doc.authorization_servers as string[]).join(', ')}.` };
    },
  },
  {
    id: 'sec-authorization-server',
    category: 'security',
    title: 'Authorization server supports PKCE S256, CIMD and iss',
    weight: 2,
    async run(ctx) {
      if (!(await ctx.authEnabled())) return { status: 'skip', detail: 'No authentication required.' };
      const prm = await protectedResourceMetadata(ctx);
      const issuer = (prm.doc?.authorization_servers as string[] | undefined)?.[0];
      if (!issuer) return { status: 'skip', detail: 'No authorization server to inspect.' };
      const as = await ctx.memo('as-metadata', () => fetchAsMetadata(ctx, issuer));
      if (!as) return { status: 'fail', detail: `No RFC 8414 or OIDC discovery document for ${issuer}.` };
      const missing: string[] = [];
      if (!(as.code_challenge_methods_supported as string[] | undefined)?.includes('S256')) missing.push('PKCE S256');
      const warnings: string[] = [];
      if (as.client_id_metadata_document_supported !== true) warnings.push('Client ID Metadata Documents (preferred over the deprecated DCR)');
      if (as.authorization_response_iss_parameter_supported !== true) warnings.push('RFC 9207 iss parameter (mix-up defence)');
      if (missing.length) return { status: 'fail', detail: `Authorization server ${issuer} lacks ${missing.join(', ')}.` };
      if (warnings.length) return { status: 'warn', detail: `Authorization server ${issuer} does not advertise ${warnings.join(' or ')}.` };
      return { status: 'pass', detail: `Authorization server ${issuer} advertises S256, CIMD and iss.` };
    },
  },
  {
    id: 'sec-rejects-bad-token',
    category: 'security',
    title: 'Rejects invalid bearer tokens',
    weight: 3,
    async run(ctx) {
      if (!(await ctx.authEnabled())) return { status: 'skip', detail: 'No authentication required.' };
      const r = await ctx.badTokenResponse();
      return r.status === 401
        ? { status: 'pass', detail: 'Garbage token → 401.' }
        : { status: 'fail', detail: `Garbage token → HTTP ${r.status}. The server accepts tokens it cannot verify.`, fix: 'Verify signature, issuer, audience (RFC 8707 resource) and expiry on every request.' };
    },
  },
  {
    id: 'sec-error-leak',
    category: 'security',
    title: 'Errors do not leak stack traces',
    weight: 1,
    async run(ctx) {
      if (await ctx.blockedByAuth()) return NEEDS_TOKEN;
      const r = await ctx.probe.rpc('tools/call', { name: '__forge_missing_tool__', arguments: { x: '\u0000' } });
      return /\bat [\w.<>]+ \(.*:\d+:\d+\)|Traceback \(most recent call last\)|node_modules\//.test(r.text)
        ? { status: 'fail', detail: 'An error response contains a stack trace or file paths.', fix: 'Return generic error messages; log details server-side.' }
        : { status: 'pass', detail: 'No stack traces in error responses.' };
    },
  },

  // ── Tool usability ───────────────────────────────────────────────────────
  {
    id: 'use-tool-design',
    category: 'usability',
    title: 'Tools are easy for models to use correctly',
    weight: 3,
    async run(ctx) {
      if (await ctx.blockedByAuth()) return NEEDS_TOKEN;
      const tools = await ctx.tools();
      if (!tools) return { status: 'skip', detail: 'Could not list tools.' };
      if (tools.length === 0) return { status: 'warn', detail: 'The server exposes no tools.' };
      const findings = lintTools(tools).filter((f) => f.severity !== 'info');
      const errors = findings.filter((f) => f.severity === 'error');
      const byRule = new Map<string, Set<string>>();
      for (const f of findings) {
        if (!byRule.has(f.id)) byRule.set(f.id, new Set());
        if (f.where) byRule.get(f.id)!.add(f.where);
      }
      const summary = [...byRule].map(([id, where]) => (where.size ? `${id} (${[...where].join('; ')})` : id)).join(', ');
      if (errors.length) return { status: 'fail', detail: `${errors.length} errors, ${findings.length - errors.length} warnings. ${summary}` };
      if (findings.length) return { status: 'warn', detail: `${findings.length} warnings. ${summary}` };
      return { status: 'pass', detail: `${plural(tools.length, 'tool')}, all well described and annotated.` };
    },
  },
];

async function protectedResourceMetadata(ctx: CheckContext): Promise<{ doc?: Record<string, unknown>; url?: string; error?: string }> {
  return ctx.memo('prm', async () => {
    const anon = await ctx.anonymousToolsList();
    const challenge = anon.status === 401 ? (anon.headers.get('www-authenticate') ?? '') : '';
    const fromHeader = /resource_metadata="?([^",\s]+)"?/i.exec(challenge)?.[1];
    const u = ctx.probe.url;
    const candidates = [
      fromHeader,
      `${u.origin}/.well-known/oauth-protected-resource${u.pathname === '/' ? '' : u.pathname}`,
      `${u.origin}/.well-known/oauth-protected-resource`,
    ].filter((x): x is string => Boolean(x));
    for (const url of [...new Set(candidates)]) {
      try {
        const r = await ctx.probe.raw('GET', { url, anonymous: true, headers: { accept: 'application/json' } });
        if (r.status === 200) return { doc: JSON.parse(r.text) as Record<string, unknown>, url };
      } catch {
        /* try the next candidate */
      }
    }
    return { error: `No protected resource metadata at ${candidates.join(' or ')}.` };
  });
}

async function fetchAsMetadata(ctx: CheckContext, issuer: string): Promise<Record<string, unknown> | undefined> {
  const iss = new URL(issuer);
  const path = iss.pathname === '/' ? '' : iss.pathname;
  const urls = [
    `${iss.origin}/.well-known/oauth-authorization-server${path}`,
    `${iss.origin}/.well-known/openid-configuration${path}`,
    `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
  ];
  for (const url of urls) {
    try {
      const r = await ctx.probe.raw('GET', { url, anonymous: true, headers: { accept: 'application/json' } });
      if (r.status === 200) return JSON.parse(r.text) as Record<string, unknown>;
    } catch {
      /* next */
    }
  }
  return undefined;
}

function stripSlash(s: string): string {
  return s.replace(/#.*$/, '').replace(/\/$/, '');
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
