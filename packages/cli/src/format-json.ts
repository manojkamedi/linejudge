import type { LintResult } from "linejudge-core";

/** Positions stay zero-based, as in the Language Server Protocol. */
export function formatJson(result: LintResult): string {
  return `${JSON.stringify({ version: 1, ...result }, null, 2)}\n`;
}
