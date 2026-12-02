import type { Design, DesignTool } from '../design/schema.js';
import { CURRENT_SPEC } from '../spec/revision.js';

/**
 * Turns an OpenAPI 3.x document into a first-draft design: one tool per
 * operation. It is a starting point. Most APIs map to too many fine-grained
 * tools, and the notes say where to merge or rewrite.
 */
export interface ImportResult {
  design: Design;
  notes: string[];
}

type Json = Record<string, unknown>;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

export function designFromOpenApi(doc: Json, opts: { target?: string } = {}): ImportResult {
  const notes: string[] = [];
  const info = (doc.info ?? {}) as Json;
  const title = String(info.title ?? 'api');
  const tools: DesignTool[] = [];
  const used = new Set<string>();

  for (const [path, item] of Object.entries((doc.paths ?? {}) as Record<string, Json>)) {
    const shared = ((item.parameters ?? []) as Json[]).map((p) => resolve(doc, p));
    for (const method of METHODS) {
      const op = item[method] as Json | undefined;
      if (!op) continue;
      const name = unique(toolName(method, path, op.operationId as string | undefined), used);
      const summary = String(op.summary ?? '').trim();
      const description = [summary, String(op.description ?? '').trim()].filter(Boolean).join('. ').replace(/\.\./g, '.');
      if (description.length < 20) notes.push(`${name}: description "${description}" is too short. Say when to use it and what it returns.`);

      const properties: Json = {};
      const required: string[] = [];
      const params = [...shared, ...((op.parameters ?? []) as Json[]).map((p) => resolve(doc, p))];
      for (const p of params) {
        if (p.in === 'header' || p.in === 'cookie') continue;
        const pname = String(p.name);
        properties[pname] = { ...(resolveDeep(doc, p.schema ?? { type: 'string' }) as Json), ...(p.description ? { description: p.description } : {}) };
        if (p.required) required.push(pname);
      }
      const body = resolve(doc, (op.requestBody ?? {}) as Json);
      const jsonBody = ((body.content ?? {}) as Record<string, Json>)['application/json'];
      if (jsonBody?.schema) {
        properties.body = { ...(resolveDeep(doc, jsonBody.schema) as Json), description: String(body.description ?? 'Request body') };
        if (body.required !== false) required.push('body');
      }

      tools.push({
        name,
        description: description || `${method.toUpperCase()} ${path}`,
        input: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false },
        annotations: annotationsFor(method),
        scopes: [],
        confirm: method === 'delete',
        public: false,
      });
    }
  }

  if (tools.length > 15) notes.push(`${tools.length} operations became ${tools.length} tools. Consider merging them into fewer task-level tools; models pick better from short lists.`);
  const base = ((doc.servers ?? []) as Json[])[0]?.url;
  if (base) notes.push(`Tool handlers should call ${String(base)}. Put the base URL and any API key in the server's environment, never in the design.`);

  const design: Design = {
    forge: 1,
    spec: CURRENT_SPEC,
    server: {
      name: kebab(title),
      title,
      version: '0.1.0',
      description: String(info.description ?? `MCP server for the ${title} API.`).trim(),
    },
    stack: { language: 'typescript', target: opts.target ?? 'cloudflare-workers', auth: 'none' },
    tools,
    evals: [],
  };
  return { design, notes };
}

function annotationsFor(method: (typeof METHODS)[number]): DesignTool['annotations'] {
  switch (method) {
    case 'get':
      return { readOnlyHint: true };
    case 'delete':
      return { destructiveHint: true };
    case 'put':
      return { destructiveHint: true, idempotentHint: true };
    default:
      return { readOnlyHint: false, destructiveHint: false };
  }
}

function toolName(method: string, path: string, operationId?: string): string {
  if (operationId) return snake(operationId);
  const parts = path.split('/').filter(Boolean).map((p) => p.replace(/[{}]/g, ''));
  return snake([method, ...parts].join('_'));
}

function snake(s: string): string {
  return (
    s
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase()
      .slice(0, 64) || 'operation'
  );
}

function kebab(s: string): string {
  const k = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const name = /^[a-z]/.test(k) ? k : `api-${k}`;
  return name.length >= 3 ? name.slice(0, 64).replace(/-+$/, '') : `${name}-mcp`;
}

function unique(name: string, used: Set<string>): string {
  let n = name;
  for (let i = 2; used.has(n); i++) n = `${name}_${i}`;
  used.add(n);
  return n;
}

function resolve(doc: Json, value: Json): Json {
  let v = value;
  for (let i = 0; i < 10 && typeof v.$ref === 'string'; i++) v = pointer(doc, v.$ref) ?? {};
  return v;
}

/** Inline local $refs (bounded depth, so recursive schemas terminate). */
function resolveDeep(doc: Json, value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) return value.map((v) => resolveDeep(doc, v, depth));
  if (typeof value !== 'object' || value === null) return value;
  const obj = value as Json;
  if (typeof obj.$ref === 'string') return depth > 8 ? { type: 'object' } : resolveDeep(doc, resolve(doc, obj), depth + 1);
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, resolveDeep(doc, v, depth)]));
}

function pointer(doc: Json, ref: string): Json | undefined {
  if (!ref.startsWith('#/')) return undefined;
  let cur: unknown = doc;
  for (const part of ref.slice(2).split('/')) {
    cur = (cur as Json | undefined)?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  return cur as Json | undefined;
}
