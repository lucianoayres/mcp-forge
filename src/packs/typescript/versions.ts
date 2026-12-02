/**
 * Dependency versions written into generated TypeScript projects.
 * Every change here must pass the e2e suite (generate → install → test → score).
 */
export const TS_VERSIONS = {
  '@modelcontextprotocol/server': '2.4.0',
  jose: '^6.2.19',
  typescript: '^7.0.2',
  vitest: '^5.1.2',
  tsx: '^4.23.15',
  '@types/node': '^26.6.11',
  wrangler: '^4.170.0',
} as const;
