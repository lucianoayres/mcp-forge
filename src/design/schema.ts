import { parseDocument, stringify } from 'yaml';
import { z } from 'zod';
import { KNOWN_SPECS, TOOL_NAME_RE } from '../spec/revision.js';

/**
 * forge.design.yaml — the single source of truth for one MCP server.
 * Code, tests, docs and the Server Card are generated from it.
 */

const jsonSchema = z.record(z.string(), z.unknown());

const annotations = z
  .object({
    title: z.string().optional(),
    readOnlyHint: z.boolean().optional(),
    destructiveHint: z.boolean().optional(),
    idempotentHint: z.boolean().optional(),
    openWorldHint: z.boolean().optional(),
  })
  .strict();

const tool = z
  .object({
    name: z.string().regex(TOOL_NAME_RE, 'must be 1-128 characters of A-Z a-z 0-9 _ - .'),
    title: z.string().optional(),
    description: z.string().min(1, 'is required'),
    input: jsonSchema.default({ type: 'object', properties: {}, additionalProperties: false }),
    output: jsonSchema.optional(),
    annotations: annotations.optional(),
    /** OAuth scopes required to call this tool (checked per request). */
    scopes: z.array(z.string()).default([]),
    /** Ask the user to confirm (MRTR form elicitation) before running. */
    confirm: z.boolean().default(false),
    /** With stack.auth oauth: callable without a token (anonymous). */
    public: z.boolean().default(false),
  })
  .strict();

const evalCase = z
  .object({
    prompt: z.string().min(1),
    expect: z
      .object({
        /** The tool the model should call, or "none" when no tool should be called. */
        tool: z.string(),
        /** A subset of arguments the call must contain (deep partial match). */
        args: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
  })
  .strict();

const auth = z
  .object({
    /** The authorization server's issuer URL (RFC 8414 / OIDC discovery). */
    issuer: z.string().url(),
    /** JWKS URL; defaults to discovery from the issuer. */
    jwksUri: z.string().url().optional(),
    /** The resource identifier tokens must be issued for (RFC 8707 audience). Defaults to the server URL. */
    audience: z.string().url().optional(),
    scopes: z.array(z.string()).min(1, 'declare at least one scope'),
  })
  .strict();

export const designSchema = z
  .object({
    forge: z.literal(1),
    spec: z.enum(KNOWN_SPECS),
    server: z
      .object({
        name: z.string().regex(/^[a-z][a-z0-9-]{1,62}[a-z0-9]$/, 'must be kebab-case, 3-64 characters'),
        title: z.string().optional(),
        version: z.string().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/, 'must be semver, e.g. 0.1.0'),
        description: z.string().min(1),
      })
      .strict(),
    stack: z
      .object({
        language: z.string().default('typescript'),
        target: z.string().default('cloudflare-workers'),
        auth: z.enum(['none', 'oauth']).default('none'),
      })
      .strict(),
    auth: auth.optional(),
    tools: z.array(tool).default([]),
    evals: z.array(evalCase).default([]),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.stack.auth === 'oauth' && !d.auth) {
      ctx.addIssue({ code: 'custom', path: ['auth'], message: 'is required when stack.auth is oauth' });
    }
    const seen = new Set<string>();
    d.tools.forEach((t, i) => {
      if (seen.has(t.name)) {
        ctx.addIssue({ code: 'custom', path: ['tools', i, 'name'], message: `duplicate tool name "${t.name}"` });
      }
      seen.add(t.name);
      if (t.public && t.scopes.length) {
        ctx.addIssue({ code: 'custom', path: ['tools', i, 'public'], message: `"${t.name}" cannot be public and require scopes at the same time` });
      }
      const declared = new Set(d.auth?.scopes ?? []);
      for (const s of t.scopes) {
        if (!declared.has(s)) {
          ctx.addIssue({ code: 'custom', path: ['tools', i, 'scopes'], message: `scope "${s}" is not declared in auth.scopes` });
        }
      }
    });
  });

export type Design = z.infer<typeof designSchema>;
export type DesignTool = Design['tools'][number];
export type DesignEval = Design['evals'][number];

export interface DesignError {
  path: string;
  message: string;
}

export type ParseResult = { ok: true; design: Design } | { ok: false; errors: DesignError[] };

export function parseDesign(text: string): ParseResult {
  const doc = parseDocument(text, { prettyErrors: true });
  if (doc.errors.length) {
    return {
      ok: false,
      errors: doc.errors.map((e) => ({
        path: '',
        message: `YAML error at line ${e.linePos?.[0]?.line ?? '?'}: ${e.message.split('\n')[0]}`,
      })),
    };
  }
  const result = designSchema.safeParse(doc.toJS());
  if (!result.success) {
    return {
      ok: false,
      errors: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  return { ok: true, design: result.data };
}

export function stringifyDesign(design: Design): string {
  return stringify(design, { lineWidth: 100 });
}
