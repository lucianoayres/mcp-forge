import { describe, expect, it } from 'vitest';
import { runScorecard, type Scorecard } from '../../src/score/scorecard.js';
import { formatJson, formatMarkdown, formatText } from '../../src/score/report.js';
import { extractMessage } from '../../src/score/probe.js';
import { LOCAL_URL, REMOTE_URL, VALID_TOKEN, authServer, goodServer, readOnlyPublicServer } from '../fixtures/servers.js';

const status = (card: Scorecard, id: string) => card.categories.flatMap((c) => c.checks).find((c) => c.id === id)?.status;

describe('scorecard on the reference server', () => {
  it('passes every applicable check and scores 100', async () => {
    const card = await runScorecard(LOCAL_URL, { fetch: goodServer() });
    const failing = card.categories.flatMap((c) => c.checks).filter((c) => c.status === 'fail' || c.status === 'warn');
    expect(failing).toEqual([]);
    expect(card.score).toBe(100);
    expect(card.migratable).toBe(0);
  });

  it('scores a correctly protected remote server highly when given a token', async () => {
    const card = await runScorecard(REMOTE_URL, { fetch: authServer({ modernAs: true }), headers: { authorization: `Bearer ${VALID_TOKEN}` } });
    expect(status(card, 'sec-auth-present')).toBe('pass');
    expect(status(card, 'sec-auth-challenge')).toBe('pass');
    expect(status(card, 'sec-protected-resource-metadata')).toBe('pass');
    expect(status(card, 'sec-authorization-server')).toBe('pass');
    expect(status(card, 'sec-rejects-bad-token')).toBe('pass');
    expect(status(card, 'sec-https')).toBe('pass');
    expect(card.score).toBe(100);
  });

  it('warns when the authorization server lacks CIMD and iss support', async () => {
    const card = await runScorecard(REMOTE_URL, { fetch: authServer(), headers: { authorization: `Bearer ${VALID_TOKEN}` } });
    expect(status(card, 'sec-authorization-server')).toBe('warn');
  });
});

describe('scoring an OAuth server without a token', () => {
  it('skips protocol checks instead of failing them, and marks the card partial', async () => {
    const card = await runScorecard(REMOTE_URL, { fetch: authServer({ modernAs: true }) });
    expect(card.partial).toBe(true);
    expect(status(card, 'spec-current')).toBe('skip');
    expect(status(card, 'conf-envelope-required')).toBe('skip');
    expect(status(card, 'sec-rejects-bad-token')).toBe('pass');
    expect(status(card, 'sec-protected-resource-metadata')).toBe('pass');
    expect(formatText(card)).toMatch(/--token/);
  });
});

describe('scoring a server with public and protected tools', () => {
  it('detects OAuth from its metadata and runs the auth checks without a token', async () => {
    const card = await runScorecard(REMOTE_URL, { fetch: authServer({ mixed: true, modernAs: true }) });
    expect(card.partial).toBe(false);
    expect(status(card, 'sec-auth-present')).toBe('pass');
    expect(status(card, 'sec-auth-challenge')).toBe('pass');
    expect(status(card, 'sec-protected-resource-metadata')).toBe('pass');
    expect(status(card, 'sec-rejects-bad-token')).toBe('pass');
    expect(card.score).toBe(100);
  });

  it('still catches a mixed server that accepts any token', async () => {
    const card = await runScorecard(REMOTE_URL, { fetch: authServer({ mixed: true, acceptAnyToken: true }) });
    expect(status(card, 'sec-rejects-bad-token')).toBe('fail');
  });
});

describe('public read-only servers', () => {
  it('does not ask for auth when every tool is annotated read-only', async () => {
    const card = await runScorecard(REMOTE_URL, { fetch: readOnlyPublicServer() });
    expect(status(card, 'sec-auth-present')).toBe('pass');
  });

  it('still warns when a remote unauthenticated server has a tool that is not read-only', async () => {
    const card = await runScorecard('https://mcp.example.com/mcp', { fetch: goodServer() });
    expect(status(card, 'sec-auth-present')).toBe('warn');
  });
});

describe('scorecard plumbing', () => {
  it('reports an unreachable server instead of throwing', async () => {
    const card = await runScorecard(LOCAL_URL, {
      fetch: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    expect(card.unreachable).toMatch(/ECONNREFUSED/);
    expect(card.score).toBe(0);
    expect(formatText(card)).toMatch(/Could not reach/);
  });

  it('can run a subset of checks', async () => {
    const card = await runScorecard(LOCAL_URL, { fetch: goodServer(), only: ['spec-current'] });
    expect(card.categories.flatMap((c) => c.checks).map((c) => c.id)).toEqual(['spec-current']);
  });

  it('renders text, markdown and JSON', async () => {
    const card = await runScorecard(LOCAL_URL, { fetch: goodServer() });
    expect(formatText(card, { verbose: true })).toMatch(/mcp-forge score: 100\/100/);
    expect(formatMarkdown(card)).toMatch(/\| Security \| 100 \|/);
    expect(JSON.parse(formatJson(card)).score).toBe(100);
  });

  it('does not mistake an OAuth error body for a JSON-RPC error', () => {
    expect(extractMessage('application/json', '{"error":"invalid_token","error_description":"bad"}')).toBeUndefined();
  });

  it('extracts the matching message from an SSE body', () => {
    const sse = 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\n\nevent: message\ndata: {"jsonrpc":"2.0","id":7,"result":{"ok":true}}\n\n';
    expect(extractMessage('text/event-stream', sse, 7)?.result).toEqual({ ok: true });
  });
});
