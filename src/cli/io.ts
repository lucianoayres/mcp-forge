import type { FetchLike } from '../score/probe.js';
import type { ToolChooser } from '../eval/run.js';
import type { Exec } from '../targets/exec.js';

/** Everything the CLI touches outside its arguments, injectable for tests. */
export interface CliIo {
  cwd: string;
  out(text: string): void;
  err(text: string): void;
  fetch?: FetchLike;
  /** Model used by `eval`; defaults to the Anthropic API. */
  chooser?: (model: string) => ToolChooser;
  exec?: Exec;
}

export const processIo: CliIo = {
  cwd: process.cwd(),
  out: (t) => process.stdout.write(t.endsWith('\n') ? t : `${t}\n`),
  err: (t) => process.stderr.write(t.endsWith('\n') ? t : `${t}\n`),
};

export class UsageError extends Error {}
