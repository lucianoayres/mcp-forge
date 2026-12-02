import type { DeployTarget } from '../generate/contracts.js';
import { exec as defaultExec } from './exec.js';

/** Any container platform: Fly.io, Railway, Cloud Run, ECS, Kubernetes, a VM. */
export const nodeContainer: DeployTarget = {
  id: 'node',
  title: 'Node.js container (Docker)',
  languages: ['typescript'],
  devUrl: 'http://127.0.0.1:8787/mcp',
  packageJson: { scripts: { 'docker:build': 'docker build -t mcp-server .' } },
  render({ design }) {
    return [
      {
        path: 'Dockerfile',
        managed: false,
        content: `# Container image for ${design.server.name}. This file is yours.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787
COPY package*.json ./
RUN npm ci --include=dev
COPY . .
USER node
EXPOSE 8787
CMD ["npx", "tsx", "src/node.ts"]
`,
      },
      { path: '.dockerignore', managed: false, content: 'node_modules\n.git\n.wrangler\n.env\n.dev.vars\n' },
    ];
  },
  async deploy({ dir, dryRun, exec = defaultExec }) {
    const tag = `${dir.split('/').filter(Boolean).pop() ?? 'mcp-server'}:latest`;
    if (dryRun) return { log: `Would run: docker build -t ${tag} .` };
    const r = await exec('docker', ['build', '-t', tag, '.'], dir);
    const log = `${r.stdout}\n${r.stderr}`.trim();
    if (r.code !== 0) throw new Error(`docker build failed (exit ${r.code}):\n${log}`);
    return { log: `${log}\n\nBuilt image ${tag}. Push it to your registry and run it on any container platform.` };
  },
};
