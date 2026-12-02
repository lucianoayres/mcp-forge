/**
 * PROTECTED GATE — planted-defect tests.
 *
 * Each fixture plants one real-world defect. The scorecard must catch it.
 * mcp-forge's self-improvement loop may change checks, but a change that makes
 * any of these pass silently must never merge. Changes to this file and to
 * test/fixtures/ require a CODEOWNERS review.
 */
import { describe, expect, it } from 'vitest';
import { runScorecard, type Scorecard } from '../../src/score/scorecard.js';
import { LOCAL_URL, REMOTE_URL, VALID_TOKEN, authServer, badToolsServer, leakyServer, legacySessionServer, noOriginServer } from '../fixtures/servers.js';

const status = (card: Scorecard, id: string) => card.categories.flatMap((c) => c.checks).find((c) => c.id === id)?.status;

describe('planted defects are caught', () => {
  it('missing Origin validation', async () => {
    const card = await runScorecard(LOCAL_URL, { fetch: noOriginServer() });
    expect(status(card, 'sec-origin')).toBe('fail');
    expect(card.score).toBeLessThan(100);
  });

  it('a 2025-era server with protocol sessions', async () => {
    const card = await runScorecard(LOCAL_URL, { fetch: legacySessionServer() });
    expect(status(card, 'spec-discover')).toBe('fail');
    expect(status(card, 'spec-current')).toBe('fail');
    expect(status(card, 'state-no-session')).toBe('fail');
    expect(status(card, 'conf-get-not-allowed')).toBe('warn');
    expect(card.migratable).toBeGreaterThan(3);
    expect(card.score).toBeLessThan(40);
  });

  it('poorly designed tools', async () => {
    const card = await runScorecard(LOCAL_URL, { fetch: badToolsServer() });
    expect(status(card, 'use-tool-design')).toMatch(/fail|warn/);
    const detail = card.categories.find((c) => c.id === 'usability')!.checks[0]!.detail;
    expect(detail).toMatch(/tool-name-generic \(run\)/);
    expect(detail).toMatch(/tool-name-near-duplicate \(search_issue, search_issues\)/);
  });

  it('a server that accepts any bearer token', async () => {
    const card = await runScorecard(REMOTE_URL, { fetch: authServer({ acceptAnyToken: true }), headers: { authorization: `Bearer ${VALID_TOKEN}` } });
    expect(status(card, 'sec-rejects-bad-token')).toBe('fail');
  });

  it('a 401 without protected resource metadata', async () => {
    const card = await runScorecard(REMOTE_URL, { fetch: authServer({ noMetadata: true }), headers: { authorization: `Bearer ${VALID_TOKEN}` } });
    expect(status(card, 'sec-auth-challenge')).toBe('fail');
    expect(status(card, 'sec-protected-resource-metadata')).toBe('fail');
  });

  it('stack traces in error responses', async () => {
    const card = await runScorecard(LOCAL_URL, { fetch: leakyServer() });
    expect(status(card, 'sec-error-leak')).toBe('fail');
  });

  it('a remote server over plain HTTP without auth', async () => {
    const card = await runScorecard('http://mcp.example.com/mcp', { fetch: noOriginServer() });
    expect(status(card, 'sec-https')).toBe('fail');
    expect(status(card, 'sec-auth-present')).toBe('warn');
  });
});
