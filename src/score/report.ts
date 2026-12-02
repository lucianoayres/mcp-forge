import type { Scorecard } from './scorecard.js';

const ICON = { pass: '✅', warn: '⚠️ ', fail: '❌', skip: '➖' } as const;

export function formatText(card: Scorecard, { verbose = false } = {}): string {
  const lines: string[] = [];
  lines.push(`${card.url}`);
  lines.push(`mcp-forge score: ${card.score}/100   (spec ${card.spec})`);
  if (card.unreachable) {
    lines.push('', `❌ ${card.unreachable}`);
    return lines.join('\n');
  }
  if (card.partial) {
    lines.push('', '⚠️  Partial score: the server requires authentication, so protocol checks were skipped.', '   Re-run with --token <access token> for a full score.');
  }
  for (const cat of card.categories) {
    lines.push('', `${cat.title.padEnd(22)} ${cat.score === null ? '  n/a' : `${String(cat.score).padStart(3)}/100`}`);
    for (const c of cat.checks) {
      if (!verbose && (c.status === 'pass' || c.status === 'skip')) continue;
      lines.push(`  ${ICON[c.status]} ${c.title}`);
      lines.push(`     ${c.detail}`);
      if (c.fix && c.status !== 'pass') lines.push(`     → ${c.fix}`);
    }
  }
  if (card.migratable > 0) {
    lines.push('', `${card.migratable} finding(s) are fixed by moving to ${card.spec}. See \`mcp-forge migrate\`.`);
  }
  if (!verbose) lines.push('', 'Run with --verbose to see passing and skipped checks.');
  return lines.join('\n');
}

export function formatMarkdown(card: Scorecard): string {
  const out: string[] = [];
  out.push(`## mcp-forge score: ${card.score}/100`, '', `Server: \`${card.url}\` · spec \`${card.spec}\` · ${card.generatedAt}`, '');
  if (card.unreachable) {
    out.push(`❌ ${card.unreachable}`);
    return out.join('\n');
  }
  if (card.partial) out.push('> ⚠️ Partial score: authentication required; re-run with `--token` for protocol checks.', '');
  out.push('| Category | Score |', '|---|---|');
  for (const cat of card.categories) out.push(`| ${cat.title} | ${cat.score ?? 'n/a'} |`);
  out.push('', '| | Check | Detail |', '|---|---|---|');
  for (const cat of card.categories) {
    for (const c of cat.checks) {
      out.push(`| ${ICON[c.status].trim()} | ${c.title} | ${escapeCell(c.detail)}${c.fix && c.status !== 'pass' ? `<br>→ ${escapeCell(c.fix)}` : ''} |`);
    }
  }
  return out.join('\n');
}

export function formatJson(card: Scorecard): string {
  return JSON.stringify(card, null, 2);
}

function escapeCell(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
