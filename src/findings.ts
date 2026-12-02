/** A single problem or observation reported by a linter, scanner or check. */
export type Severity = 'error' | 'warning' | 'info';

export interface Finding {
  /** Stable kebab-case identifier, e.g. `tool-description-short`. */
  id: string;
  severity: Severity;
  message: string;
  /** Where the problem is: a design path (`tools[0].description`), a tool name, or a file:line. */
  where?: string;
  /** A concrete suggestion for fixing it. */
  fix?: string;
}

export function hasErrors(findings: Finding[]): boolean {
  return findings.some((f) => f.severity === 'error');
}
