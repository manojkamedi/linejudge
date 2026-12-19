import type { LintResult } from "linejudge-core";

/** Positions stay zero-based, as in the Language Server Protocol. */
export function formatJson(result: LintResult): string {
  const files = result.files.map(({ path, kind }) => ({ path, kind }));
  return `${JSON.stringify({ version: 1, ...result, files }, null, 2)}\n`;
}
