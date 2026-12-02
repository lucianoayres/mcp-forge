// Fails when package.json, src/version.ts and the plugin manifests disagree on the version.
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const pkg = JSON.parse(read('package.json')).version;
const src = /FORGE_VERSION = '([^']+)'/.exec(read('src/version.ts'))?.[1];
const plugin = JSON.parse(read('plugin/.claude-plugin/plugin.json')).version;
const market = JSON.parse(read('.claude-plugin/marketplace.json')).plugins.find((p) => p.name === 'mcp-forge')?.version;
const all = { 'package.json': pkg, 'src/version.ts': src, 'plugin.json': plugin, 'marketplace.json': market };
const distinct = new Set(Object.values(all));
if (distinct.size !== 1) {
  console.error('Version mismatch:', all);
  process.exit(1);
}
console.log(`Versions agree: ${pkg}`);
