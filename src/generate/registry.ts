import { typescriptPack } from '../packs/typescript/index.js';
import { cloudflareWorkers } from '../targets/cloudflare-workers.js';
import { nodeContainer } from '../targets/node.js';
import type { DeployTarget, LanguagePack } from './contracts.js';

export const LANGUAGE_PACKS: LanguagePack[] = [typescriptPack];
export const DEPLOY_TARGETS: DeployTarget[] = [cloudflareWorkers, nodeContainer];

export function findPack(id: string): LanguagePack | undefined {
  return LANGUAGE_PACKS.find((p) => p.id === id);
}

export function findTarget(id: string): DeployTarget | undefined {
  return DEPLOY_TARGETS.find((t) => t.id === id);
}
