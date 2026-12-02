import type { Finding } from '../findings.js';
import { TOOL_NAME_RE } from '../spec/revision.js';

/** The subset of an MCP `Tool` definition the linter looks at. */
export interface McpToolLike {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

const GENERIC_NAMES = new Set([
  'run', 'execute', 'exec', 'do', 'call', 'api', 'query', 'request', 'invoke', 'action', 'tool', 'process', 'handle', 'main',
]);

const MIN_DESCRIPTION = 20;
const MAX_DESCRIPTION = 1024;
const MANY_TOOLS = 40;

/**
 * Lints tool definitions for how well a model will be able to use them.
 * Shared by the design linter (before code exists) and the scorecard
 * (against a live server's tools/list).
 */
export function lintTools(tools: McpToolLike[]): Finding[] {
  const findings: Finding[] = [];

  if (tools.length > MANY_TOOLS) {
    findings.push({
      id: 'tools-too-many',
      severity: 'warning',
      message: `${tools.length} tools exposed. Models choose less accurately from long tool lists.`,
      fix: 'Merge related operations into fewer, higher-level tools, or split the server by audience.',
    });
  }

  for (const tool of tools) {
    const where = tool.name;

    if (!TOOL_NAME_RE.test(tool.name)) {
      findings.push({
        id: 'tool-name-invalid',
        severity: 'error',
        where,
        message: `Tool name "${truncate(tool.name)}" breaks the MCP rule: 1-128 characters of A-Z a-z 0-9 _ - .`,
      });
    } else if (/[a-z][A-Z]/.test(tool.name)) {
      findings.push({
        id: 'tool-name-style',
        severity: 'info',
        where,
        message: `Tool name "${tool.name}" is camelCase; snake_case is the common convention.`,
      });
    }

    if (GENERIC_NAMES.has(tool.name.toLowerCase())) {
      findings.push({
        id: 'tool-name-generic',
        severity: 'warning',
        where,
        message: `Tool name "${tool.name}" says nothing about what it does.`,
        fix: 'Use a verb_object name such as search_issues or create_invoice.',
      });
    }

    const description = tool.description?.trim() ?? '';
    if (!description) {
      findings.push({
        id: 'tool-description-missing',
        severity: 'error',
        where,
        message: 'Tool has no description, so the model has to guess when to use it.',
        fix: 'Say what it does, when to use it, and what it returns.',
      });
    } else if (description.length < MIN_DESCRIPTION) {
      findings.push({
        id: 'tool-description-short',
        severity: 'warning',
        where,
        message: `Description is ${description.length} characters; too short to tell the model when to use this tool.`,
        fix: 'Say what it does, when to use it, and what it returns.',
      });
    } else if (description.length > MAX_DESCRIPTION) {
      findings.push({
        id: 'tool-description-long',
        severity: 'warning',
        where,
        message: `Description is ${description.length} characters; every token is paid on every request.`,
        fix: 'Move reference material into a resource or a Skill and keep the description focused.',
      });
    }

    const schema = tool.inputSchema;
    if (!schema || schema.type !== 'object') {
      findings.push({
        id: 'tool-input-not-object',
        severity: 'error',
        where,
        message: 'inputSchema must be a JSON Schema whose root type is "object".',
      });
    } else {
      const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
      const undocumented = Object.entries(props)
        .filter(([, p]) => typeof p !== 'object' || p === null || !p.description)
        .map(([k]) => k);
      if (undocumented.length) {
        findings.push({
          id: 'tool-param-undocumented',
          severity: 'warning',
          where,
          message: `Parameters without a description: ${undocumented.join(', ')}.`,
          fix: 'Describe each parameter, with an example value where the format is not obvious.',
        });
      }
      if (Object.keys(props).length && schema.additionalProperties !== false) {
        findings.push({
          id: 'tool-input-open',
          severity: 'info',
          where,
          message: 'inputSchema allows extra properties; additionalProperties: false catches model typos.',
        });
      }
    }

    const ann = tool.annotations;
    if (!ann || (ann.readOnlyHint === undefined && ann.destructiveHint === undefined)) {
      findings.push({
        id: 'tool-annotations-missing',
        severity: 'warning',
        where,
        message: 'No readOnlyHint/destructiveHint annotation, so clients cannot tell safe tools from risky ones.',
        fix: 'Set annotations.readOnlyHint: true for reads, or destructiveHint: true for deletes and overwrites.',
      });
    }
  }

  findings.push(...nearDuplicates(tools));
  return findings;
}

function nearDuplicates(tools: McpToolLike[]): Finding[] {
  const out: Finding[] = [];
  const names = tools.map((t) => t.name);
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = normalise(names[i]!);
      const b = normalise(names[j]!);
      if (a === b || (Math.min(a.length, b.length) >= 6 && levenshtein(a, b) <= 1)) {
        out.push({
          id: 'tool-name-near-duplicate',
          severity: 'warning',
          where: `${names[i]}, ${names[j]}`,
          message: `Tools "${names[i]}" and "${names[j]}" have nearly identical names; models will confuse them.`,
          fix: 'Rename one, or merge them into a single tool with a parameter.',
        });
      }
    }
  }
  return out;
}

function normalise(name: string): string {
  return name.toLowerCase().replace(/[_.-]/g, '');
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

function truncate(s: string): string {
  return s.length > 40 ? `${s.slice(0, 37)}...` : s;
}
