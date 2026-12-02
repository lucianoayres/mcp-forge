import type { DeployTarget } from '../generate/contracts.js';
import { HEADER } from '../packs/typescript/index.js';
import { TS_VERSIONS } from '../packs/typescript/versions.js';
import { exec as defaultExec } from './exec.js';

export const cloudflareWorkers: DeployTarget = {
  id: 'cloudflare-workers',
  title: 'Cloudflare Workers',
  languages: ['typescript'],
  devUrl: 'http://127.0.0.1:8787/mcp',
  packageJson: {
    scripts: { 'dev:worker': 'wrangler dev', deploy: 'wrangler deploy' },
    devDependencies: { wrangler: TS_VERSIONS.wrangler },
  },
  render({ design }) {
    return [
      {
        path: 'src/worker.ts',
        managed: true,
        content: `${HEADER}import type { Env } from './context.js';
import { createApp } from './http.js';

let app: ReturnType<typeof createApp> | undefined;

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    app ??= createApp(env);
    return app.fetch(request);
  },
};
`,
      },
      {
        path: 'wrangler.jsonc',
        managed: false,
        content: `{
  // Cloudflare Workers config for ${design.server.name}. This file is yours.
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "${design.server.name}",
  "main": "src/worker.ts",
  "compatibility_date": "2026-11-01",
  "compatibility_flags": ["nodejs_compat"],
  "observability": { "enabled": true },
  "vars": {
    // Extra hostnames allowed to call this server from a browser, comma-separated.
    "ALLOWED_ORIGINS": ""
  }
}
`,
      },
    ];
  },
  async deploy({ dir, dryRun, exec = defaultExec }) {
    const args = ['wrangler', 'deploy', ...(dryRun ? ['--dry-run', '--outdir', '.wrangler/dry-run'] : [])];
    const r = await exec('npx', args, dir);
    const log = `${r.stdout}\n${r.stderr}`.trim();
    if (r.code !== 0) throw new Error(`wrangler deploy failed (exit ${r.code}):\n${log}`);
    const url = /https:\/\/[^\s]+\.workers\.dev/.exec(log)?.[0];
    return { url: url ? `${url}/mcp` : undefined, log };
  },
};
