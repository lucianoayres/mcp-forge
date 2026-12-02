import type { Design } from '../design/schema.js';

/**
 * Plugin contracts. A language pack turns a design into source code; a deploy
 * target adds its entry point and config and knows how to ship. New packs and
 * targets must pass the shared conformance + scorecard suite (see
 * docs/CONTRACTS.md) before they are accepted.
 */

export interface GeneratedFile {
  /** Path relative to the project root, POSIX separators. */
  path: string;
  content: string;
  /**
   * Managed files are owned by mcp-forge and rewritten on every `generate`
   * (unless the user edited them; then they are kept and reported).
   * Unmanaged files are scaffolding written once and then owned by the user.
   */
  managed: boolean;
}

export interface RenderContext {
  design: Design;
  forgeVersion: string;
}

export interface LanguagePack {
  id: string;
  title: string;
  /** Auth modes (design stack.auth values) this pack implements. */
  auth: Design['stack']['auth'][];
  render(ctx: RenderContext): GeneratedFile[];
}

export interface PackageAdditions {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

export interface DeployOptions {
  /** Project directory. */
  dir: string;
  /** Print what would happen without deploying. */
  dryRun?: boolean;
  /** Run a command; injectable for tests. */
  exec?: (cmd: string, args: string[], cwd: string) => Promise<{ code: number; stdout: string; stderr: string }>;
}

export interface DeployResult {
  /** Public URL of the MCP endpoint, when known. */
  url?: string;
  log: string;
}

export interface DeployTarget {
  id: string;
  title: string;
  /** Language pack ids this target supports. */
  languages: string[];
  render(ctx: RenderContext): GeneratedFile[];
  /** Scripts and dependencies merged (additively) into package.json. */
  packageJson?: PackageAdditions;
  /** Local URL of the MCP endpoint while `npm run dev` is running. */
  devUrl: string;
  deploy(opts: DeployOptions): Promise<DeployResult>;
}
