import { createHash } from 'node:crypto';

/**
 * Watches upstream sources that should trigger an mcp-forge update:
 * a new spec revision, edits to the draft changelog (early warning), and new
 * releases of the SDK the generated servers depend on. Used by the nightly
 * spec-watch workflow, which files an issue that the improvement workflow
 * turns into a reviewed pull request.
 */
export interface WatchState {
  latestRevision: string;
  draftChangelogSha256?: string;
  sdk: Record<string, string>;
}

export interface UpstreamChange {
  kind: 'revision' | 'draft' | 'sdk';
  from?: string;
  to: string;
  detail: string;
}

export interface WatchResult {
  changes: UpstreamChange[];
  state: WatchState;
  errors: string[];
  issueBody: string;
}

type FetchLike = (input: Request) => Promise<Response>;

const LATEST = 'https://modelcontextprotocol.io/specification/latest';
const DRAFT = 'https://modelcontextprotocol.io/specification/draft/changelog.md';
const npmLatest = (pkg: string) => `https://registry.npmjs.org/${pkg}/latest`;

export async function checkUpstream(known: WatchState, fetchImpl: FetchLike = (r) => fetch(r)): Promise<WatchResult> {
  const changes: UpstreamChange[] = [];
  const errors: string[] = [];
  const state: WatchState = { ...known, sdk: { ...known.sdk } };

  try {
    const res = await fetchImpl(new Request(LATEST, { redirect: 'follow' }));
    const rev = /\/specification\/(\d{4}-\d{2}-\d{2})/.exec(res.url)?.[1];
    if (!rev) throw new Error(`could not read the revision from ${res.url}`);
    if (rev !== known.latestRevision) {
      changes.push({ kind: 'revision', from: known.latestRevision, to: rev, detail: `A new MCP spec revision was published: ${rev}.` });
      state.latestRevision = rev;
    }
  } catch (e) {
    errors.push(`latest revision: ${(e as Error).message}`);
  }

  try {
    const res = await fetchImpl(new Request(DRAFT));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const hash = createHash('sha256').update(await res.text()).digest('hex');
    if (hash !== known.draftChangelogSha256) {
      changes.push({ kind: 'draft', from: known.draftChangelogSha256, to: hash, detail: 'The draft spec changelog changed. Review it for changes coming in the next revision.' });
      state.draftChangelogSha256 = hash;
    }
  } catch (e) {
    errors.push(`draft changelog: ${(e as Error).message}`);
  }

  for (const [pkg, pinned] of Object.entries(known.sdk)) {
    try {
      const res = await fetchImpl(new Request(npmLatest(pkg)));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const latest = ((await res.json()) as { version?: string }).version;
      if (latest && latest !== pinned) {
        changes.push({ kind: 'sdk', from: pinned, to: latest, detail: `${pkg} ${latest} is out (generated servers pin ${pinned}).` });
        state.sdk[pkg] = latest;
      }
    } catch (e) {
      errors.push(`${pkg}: ${(e as Error).message}`);
    }
  }

  const order = { revision: 0, sdk: 1, draft: 2 } as const;
  changes.sort((a, b) => order[a.kind] - order[b.kind]);
  return { changes, state, errors, issueBody: issueBody(changes, errors) };
}

function issueBody(changes: UpstreamChange[], errors: string[]): string {
  const lines = ['Automated upstream check by the spec-watch workflow.', ''];
  for (const c of changes) lines.push(`- **${c.kind}**: ${c.detail}${c.from ? ` (was \`${c.from.slice(0, 16)}\`)` : ''}`);
  lines.push(
    '',
    '### What to do',
    '',
    '1. Read the upstream change: https://modelcontextprotocol.io/specification/latest (and `/draft/changelog`).',
    '2. Update `src/spec/revision.ts`, the plugin digest (`plugin/skills/mcp-spec/references/`), migration rules, checks, templates or `src/packs/typescript/versions.ts` as needed.',
    '3. Add or adjust tests first. The planted-defect gate and the e2e suite must stay green.',
    '4. Run `node scripts/spec-watch.mjs --update` so `spec/watch-state.json` records what was handled.',
  );
  if (errors.length) lines.push('', `Sources that could not be checked: ${errors.join('; ')}`);
  return lines.join('\n');
}
