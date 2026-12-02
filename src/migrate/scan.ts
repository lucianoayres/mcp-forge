import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import type { Finding, Severity } from '../findings.js';
import { CURRENT_SPEC } from '../spec/revision.js';

interface Rule {
  id: string;
  severity: Severity;
  pattern: RegExp;
  message: string;
  fix: string;
  /** File extensions the rule applies to (default: all scanned). */
  ext?: string[];
}

/**
 * Patterns that break or are deprecated in 2026-07-28.
 * Source: https://modelcontextprotocol.io/specification/2026-07-28/changelog
 */
export const MIGRATION_RULES: Rule[] = [
  {
    id: 'ts-sdk-v1',
    severity: 'error',
    pattern: /@modelcontextprotocol\/sdk\b/,
    message: 'Uses the v1 TypeScript SDK (@modelcontextprotocol/sdk), which speaks only 2025-era revisions.',
    fix: 'Move to @modelcontextprotocol/server (and /client) v2; see the SDK upgrade guide.',
  },
  {
    id: 'protocol-sessions',
    severity: 'error',
    pattern: /sessionIdGenerator|[Mm]cp-[Ss]ession-[Ii]d|mcp_session_id|session_id_generator/,
    message: 'Relies on protocol sessions (Mcp-Session-Id), which were removed.',
    fix: 'Serve each request independently; keep cross-call state in explicit handles passed as tool arguments (SEP-2567).',
  },
  {
    id: 'initialize-handshake',
    severity: 'warning',
    pattern: /InitializeRequestSchema|notifications\/initialized|["']initialize["']\s*[:,)]/,
    message: 'Handles the initialize handshake, which was removed; version and capabilities now travel in every request\'s _meta.',
    fix: 'Implement server/discover and read the per-request envelope instead (SEP-2575).',
  },
  {
    id: 'http-sse-transport',
    severity: 'error',
    pattern: /SSEServerTransport|SseServerTransport|sse_app\b|transport\s*=\s*["']sse["']/,
    message: 'Uses the HTTP+SSE transport from 2024-11-05, which is deprecated.',
    fix: 'Serve Streamable HTTP: one POST endpoint.',
  },
  {
    id: 'server-initiated-requests',
    severity: 'error',
    pattern: /(?<!inputRequired\.)\b(createMessage|elicitInput|listRoots|create_message|list_roots)\s*\(|(?<!inputRequired)\.elicit\s*\(/,
    message: 'Sends server-initiated requests (sampling, elicitation or roots), which are no longer allowed.',
    fix: 'Return input_required with inputRequests and retry on inputResponses (Multi Round-Trip Requests, SEP-2322).',
  },
  {
    id: 'sampling-roots-deprecated',
    severity: 'warning',
    pattern: /sampling\/createMessage|roots\/list|includeContext\s*[:=]\s*["'](thisServer|allServers)["']/,
    message: 'Uses Sampling or Roots, both deprecated (SEP-2577).',
    fix: 'Pass what you need as tool parameters or resource URIs; call your own model API for generation.',
  },
  {
    id: 'logging-deprecated',
    severity: 'warning',
    pattern: /sendLoggingMessage|logging\/setLevel|SetLevelRequestSchema|\bctx\.(debug|info|warning|error)\s*\(/,
    message: 'Uses MCP protocol logging, which is deprecated; logging/setLevel was removed.',
    fix: 'Log to stderr (stdio) or OpenTelemetry; trace context travels in _meta (traceparent).',
  },
  {
    id: 'resource-subscribe',
    severity: 'error',
    pattern: /resources\/(un)?subscribe|SubscribeRequestSchema|UnsubscribeRequestSchema/,
    message: 'Uses resources/subscribe, which was replaced by subscriptions/listen.',
    fix: 'Publish change events on the subscriptions/listen stream (handler.notify.* in the TS SDK).',
  },
  {
    id: 'ping-removed',
    severity: 'warning',
    pattern: /PingRequestSchema/,
    message: 'Handles ping, which was removed.',
    fix: 'Delete the handler; use your platform\'s health checks.',
  },
  {
    id: 'sse-resumability',
    severity: 'warning',
    pattern: /[Ll]ast-[Ee]vent-I[Dd]|\beventStore\b|InMemoryEventStore/,
    message: 'Relies on SSE resumability (Last-Event-ID), which was removed.',
    fix: 'A broken stream loses the in-flight request; the client re-issues it with a new id.',
  },
  {
    id: 'elicitation-complete',
    severity: 'warning',
    pattern: /notifications\/elicitation\/complete|elicitationId/,
    message: 'Uses URL-elicitation completion notifications or elicitationId, which were removed.',
    fix: 'Carry your own correlation id inside requestState.',
  },
  {
    id: 'tasks-core',
    severity: 'warning',
    pattern: /tasks\/result|tasks\/list/,
    message: 'Uses core Tasks methods that moved to the io.modelcontextprotocol/tasks extension (tasks/result and tasks/list are gone).',
    fix: 'Poll with tasks/get and negotiate the tasks extension.',
  },
  {
    id: 'resource-not-found-code',
    severity: 'warning',
    pattern: /-32002\b/,
    message: 'Uses error code -32002 for resource not found; it is now -32602.',
    fix: 'Return -32602 (Invalid params) for unknown resources (SEP-2164).',
  },
  {
    id: 'dcr-deprecated',
    severity: 'info',
    pattern: /registration_endpoint|dynamic[_ ]client[_ ]registration/i,
    message: 'Mentions Dynamic Client Registration, which is deprecated in favour of Client ID Metadata Documents.',
    fix: 'Support CIMD on your authorization server; keep DCR only for older clients.',
  },
];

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
