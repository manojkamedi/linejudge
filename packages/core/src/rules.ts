import type { Severity } from "./types.js";

export interface RuleInfo {
  id: string;
  summary: string;
  defaultSeverity: Severity;
}

const DOCS_BASE = "https://github.com/manojkamedi/linejudge/blob/main/docs/rules";

export const RULES = [
  {
    id: "broken-reference",
    summary: "A link or import points to a file that does not exist",
    defaultSeverity: "error",
  },
  { id: "outside-workspace", summary: "A reference points outside the workspace", defaultSeverity: "info" },
  { id: "import-cycle", summary: "Files import each other in a loop", defaultSeverity: "warning" },
  { id: "import-depth", summary: "An import is nested deeper than the tool follows", defaultSeverity: "warning" },
  { id: "oversized", summary: "A file is larger than the tool's documented guidance", defaultSeverity: "warning" },
  { id: "empty-file", summary: "An instruction file has no content", defaultSeverity: "warning" },
  { id: "invalid-frontmatter", summary: "Frontmatter that the tool cannot use", defaultSeverity: "error" },
  { id: "duplicate-heading", summary: "Two sibling sections have the same heading", defaultSeverity: "warning" },
  { id: "secret-detected", summary: "The file contains what looks like a live credential", defaultSeverity: "error" },
] as const satisfies readonly RuleInfo[];

export type RuleId = (typeof RULES)[number]["id"];

export const RULE_IDS: readonly RuleId[] = RULES.map((rule) => rule.id);

export function ruleInfo(id: RuleId): RuleInfo {
  const info = RULES.find((rule) => rule.id === id);
  if (!info) throw new Error(`Unknown rule: ${id}`);
  return info;
}

export function ruleDocsUrl(id: string): string {
  return `${DOCS_BASE}/${id}.md`;
}
