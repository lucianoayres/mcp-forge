// Nightly upstream check (see .github/workflows/spec-watch.yml).
//   node scripts/spec-watch.mjs            → prints changes; writes issue body + GitHub outputs
//   node scripts/spec-watch.mjs --update   → records the current upstream state in spec/watch-state.json
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { checkUpstream } from '../dist/spec/watch.js';

const statePath = new URL('../spec/watch-state.json', import.meta.url);
const known = JSON.parse(readFileSync(statePath, 'utf8'));
const result = await checkUpstream(known);

for (const c of result.changes) console.log(`[${c.kind}] ${c.detail}`);
for (const e of result.errors) console.error(`[error] ${e}`);
if (!result.changes.length) console.log('No upstream changes.');

if (process.argv.includes('--update')) {
  writeFileSync(statePath, `${JSON.stringify(result.state, null, 2)}\n`);
  console.log('Updated spec/watch-state.json');
}
if (process.env.GITHUB_OUTPUT) {
  const important = result.changes.filter((c) => c.kind !== 'draft' || process.env.WATCH_DRAFT === 'true');
  appendFileSync(process.env.GITHUB_OUTPUT, `changed=${important.length > 0}\nkinds=${[...new Set(important.map((c) => c.kind))].join(',')}\n`);
  writeFileSync('spec-watch-issue.md', result.issueBody);
}
