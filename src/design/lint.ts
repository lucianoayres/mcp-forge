import type { Finding } from '../findings.js';
import type { Design } from './schema.js';
import { lintTools, type McpToolLike } from './tool-lint.js';

/** Converts a design tool into the MCP Tool shape a client will see in tools/list. */
export function toMcpTool(t: Design['tools'][number]): McpToolLike {
  return {
    name: t.name,
    ...(t.title ? { title: t.title } : {}),
    description: t.description,
    inputSchema: t.input,
    ...(t.output ? { outputSchema: t.output } : {}),
    ...(t.annotations ? { annotations: t.annotations } : {}),
  };
}

/** Design-level review: tool usability plus rules that need the whole design. */
export function lintDesign(design: Design): Finding[] {
  const findings = lintTools(design.tools.map(toMcpTool));

  if (design.tools.length === 0) {
    findings.push({
      id: 'design-no-tools',
      severity: 'warning',
      message: 'The design has no tools.',
      fix: 'If this is mostly instructions or reference material, a Skill (optionally with a CLI) may serve better than an MCP server.',
    });
  }

  design.tools.forEach((t, i) => {
    const destructive = t.annotations?.destructiveHint === true || /^(delete|remove|drop|destroy|purge)_/.test(t.name);
    if (destructive && !t.confirm) {
      findings.push({
        id: 'design-destructive-without-confirm',
        severity: 'warning',
        where: `tools[${i}] ${t.name}`,
        message: `"${t.name}" is destructive but does not ask the user to confirm.`,
        fix: 'Set confirm: true so the server asks for confirmation through an MRTR elicitation first.',
      });
    }
    if (t.public && design.stack.auth === 'none') {
      findings.push({
        id: 'design-public-without-auth',
        severity: 'info',
        where: `tools[${i}] ${t.name}`,
        message: `"${t.name}" is marked public, but the whole server is already unauthenticated (stack.auth: none).`,
      });
    }
    if (t.public && destructive) {
      findings.push({
        id: 'design-public-destructive',
        severity: 'error',
        where: `tools[${i}] ${t.name}`,
        message: `"${t.name}" is destructive and public: anyone on the internet could call it.`,
        fix: 'Remove public: true and give it a scope.',
      });
    }
    if (design.stack.auth === 'oauth' && t.scopes.length === 0 && !t.public) {
      findings.push({
        id: 'design-tool-without-scope',
        severity: 'warning',
        where: `tools[${i}] ${t.name}`,
        message: `"${t.name}" requires no scope, so any valid token can call it.`,
        fix: 'Give each tool the narrowest scope it needs, so clients can step up only when necessary.',
      });
    }
  });

  if (design.stack.auth === 'none') {
    findings.push({
      id: 'design-no-auth',
      severity: 'info',
      message: 'stack.auth is none: fine for local or public read-only data, not for anything user-specific.',
    });
  }

  const names = new Set(design.tools.map((t) => t.name));
  design.evals.forEach((e, i) => {
    if (e.expect.tool !== 'none' && !names.has(e.expect.tool)) {
      findings.push({
        id: 'design-eval-unknown-tool',
        severity: 'warning',
        where: `evals[${i}]`,
        message: `Eval expects tool "${e.expect.tool}", which the design does not define.`,
      });
    }
  });
  if (design.tools.length > 0 && design.evals.length === 0) {
    findings.push({
      id: 'design-no-evals',
      severity: 'info',
      message: 'No evals: add a few realistic prompts so `mcp-forge eval` can check that models pick the right tool.',
    });
  }

  return findings;
}
