import { CURRENT_SPEC, META } from '../spec/revision.js';

export type FetchLike = (input: Request) => Promise<Response>;

export interface ProbeResponse {
  status: number;
  headers: Headers;
  /** The JSON-RPC message answering our request (from a JSON body or an SSE stream), if any. */
  message?: JsonRpcMessage;
  /** Raw body text (truncated). */
  text: string;
}

export interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

export interface RpcOptions {
  /** Protocol revision to claim in the header and envelope. */
  version?: string;
  /** Leave the per-request `_meta` envelope out entirely. */
  omitMeta?: boolean;
  /** Extra or overriding headers. A value of `null` removes that header. */
  headers?: Record<string, string | null>;
  /** Value for the Mcp-Name header (defaults to params.name / params.uri). */
  mcpName?: string;
  /** Send without the default Authorization header. */
  anonymous?: boolean;
}

export interface ProbeOptions {
  fetch?: FetchLike;
  /** Headers sent on every request (e.g. Authorization). */
  headers?: Record<string, string>;
  timeoutMs?: number;
  clientInfo?: { name: string; version: string };
}

const MAX_TEXT = 64 * 1024;

/**
 * A deliberately low-level MCP client for probing servers. Unlike an SDK
 * client it can send malformed or mismatched requests on purpose.
 */
export class McpProbe {
  readonly url: URL;
  private readonly fetchImpl: FetchLike;
  private readonly baseHeaders: Record<string, string>;
  private readonly timeoutMs: number;
  private readonly clientInfo: { name: string; version: string };
  private nextId = 1;

  constructor(url: string | URL, opts: ProbeOptions = {}) {
    this.url = new URL(url);
    this.fetchImpl = opts.fetch ?? ((req) => fetch(req));
    this.baseHeaders = opts.headers ?? {};
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.clientInfo = opts.clientInfo ?? { name: 'mcp-forge-scorecard', version: '0.1.0' };
  }

  /** The envelope a 2026-07-28 client sends in params._meta. */
  envelope(version: string = CURRENT_SPEC, clientInfo = this.clientInfo): Record<string, unknown> {
    return {
      [META.protocolVersion]: version,
      [META.clientCapabilities]: {},
      [META.clientInfo]: clientInfo,
    };
  }

  async rpc(method: string, params: Record<string, unknown> = {}, opts: RpcOptions = {}): Promise<ProbeResponse> {
    const version = opts.version ?? CURRENT_SPEC;
    const id = this.nextId++;
    const fullParams = opts.omitMeta ? params : { ...params, _meta: { ...this.envelope(version), ...(params._meta as object | undefined) } };
    const headers: Record<string, string | null> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': version,
      'mcp-method': method,
    };
    const name = opts.mcpName ?? (typeof params.name === 'string' ? params.name : typeof params.uri === 'string' ? params.uri : undefined);
    if (name !== undefined && ['tools/call', 'resources/read', 'prompts/get'].includes(method)) headers['mcp-name'] = name;
    Object.assign(headers, opts.headers);
    return this.send('POST', { jsonrpc: '2.0', id, method, params: fullParams }, headers, opts.anonymous, id);
  }

  /** A 2025-era initialize request (no envelope, no routing headers). */
  async legacyInitialize(protocolVersion = '2025-11-25'): Promise<ProbeResponse> {
    const id = this.nextId++;
    return this.send(
      'POST',
      { jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: this.clientInfo } },
      { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      false,
      id,
    );
  }

  async raw(method: string, opts: { headers?: Record<string, string | null>; body?: unknown; url?: string | URL; anonymous?: boolean } = {}): Promise<ProbeResponse> {
    return this.send(method, opts.body, opts.headers ?? {}, opts.anonymous, undefined, opts.url);
  }

  private async send(
    method: string,
    body: unknown,
    headers: Record<string, string | null>,
    anonymous = false,
    id?: number,
    url: string | URL = this.url,
  ): Promise<ProbeResponse> {
    const h = new Headers();
    for (const [k, v] of Object.entries(anonymous ? {} : this.baseHeaders)) h.set(k, v);
    for (const [k, v] of Object.entries(headers)) {
      if (v === null) h.delete(k);
      else h.set(k, v);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(
        new Request(url, {
          method,
          headers: h,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        }),
      );
      const text = await readText(res);
      return { status: res.status, headers: res.headers, text, message: extractMessage(res.headers.get('content-type'), text, id) };
    } finally {
      clearTimeout(timer);
    }
  }
}

async function readText(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let out = '';
  // SSE responses may stay open; stop once we have the terminal message or enough bytes.
  while (out.length < MAX_TEXT) {
    const { value, done } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
    if (res.headers.get('content-type')?.includes('text/event-stream') && /"(result|error)"\s*:/.test(out) && out.endsWith('\n\n')) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return out.slice(0, MAX_TEXT);
}

export function extractMessage(contentType: string | null, text: string, id?: number): JsonRpcMessage | undefined {
  const candidates: unknown[] = [];
  if (contentType?.includes('text/event-stream')) {
    for (const block of text.split(/\n\n/)) {
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (data) candidates.push(tryJson(data));
    }
  } else {
    candidates.push(tryJson(text));
  }
  // Only real JSON-RPC messages: an OAuth error body like {"error":"invalid_token"} is not one.
  const messages = candidates.filter((c): c is JsonRpcMessage => {
    if (typeof c !== 'object' || c === null) return false;
    const m = c as Record<string, unknown>;
    if ('result' in m) return typeof m.result === 'object' && m.result !== null;
    const e = m.error as Record<string, unknown> | undefined;
    return typeof e === 'object' && e !== null && typeof e.code === 'number' && typeof e.message === 'string';
  });
  return messages.find((m) => id === undefined || m.id === id || m.id === null) ?? messages[0];
}

function tryJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}
