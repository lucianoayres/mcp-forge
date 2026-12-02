import { describe, expect, it } from 'vitest';
import { checkUpstream, type WatchState } from '../../src/spec/watch.js';

const known: WatchState = {
  latestRevision: '2026-07-28',
  draftChangelogSha256: 'abc',
  sdk: { '@modelcontextprotocol/server': '2.4.0' },
};

function fakeFetch(map: Record<string, { url?: string; body: string }>) {
  return async (input: Request) => {
    const hit = map[input.url];
    if (!hit) return new Response('nope', { status: 404 });
    const res = new Response(hit.body, { status: 200 });
    Object.defineProperty(res, 'url', { value: hit.url ?? input.url });
    return res;
  };
}

const base = {
  'https://modelcontextprotocol.io/specification/latest': { url: 'https://modelcontextprotocol.io/specification/2026-07-28', body: '<html>' },
  'https://modelcontextprotocol.io/specification/draft/changelog.md': { body: 'draft v1' },
  'https://registry.npmjs.org/@modelcontextprotocol/server/latest': { body: '{"version":"2.4.0"}' },
};

describe('checkUpstream', () => {
  it('reports no change when everything matches (draft hash aside)', async () => {
    const r = await checkUpstream({ ...known, draftChangelogSha256: undefined }, fakeFetch(base));
    expect(r.changes.filter((c) => c.kind !== 'draft')).toEqual([]);
    expect(r.state.latestRevision).toBe('2026-07-28');
  });

  it('detects a new spec revision as the most important change', async () => {
    const r = await checkUpstream(known, fakeFetch({ ...base, 'https://modelcontextprotocol.io/specification/latest': { url: 'https://modelcontextprotocol.io/specification/2027-03-30', body: '' } }));
    expect(r.changes[0]).toMatchObject({ kind: 'revision', from: '2026-07-28', to: '2027-03-30' });
  });

  it('detects draft changelog edits and SDK releases', async () => {
    const r = await checkUpstream(known, fakeFetch({ ...base, 'https://registry.npmjs.org/@modelcontextprotocol/server/latest': { body: '{"version":"2.5.0"}' } }));
    const kinds = r.changes.map((c) => c.kind);
    expect(kinds).toContain('draft');
    expect(kinds).toContain('sdk');
    expect(r.issueBody).toMatch(/2\.5\.0/);
  });

  it('survives an unreachable source without inventing changes', async () => {
    const r = await checkUpstream(known, async () => {
      throw new Error('offline');
    });
    expect(r.changes).toEqual([]);
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.state).toEqual(known);
  });
});
