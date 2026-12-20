import { SEMANTIC_RULES } from "./semantic/rules.js";
import type { Severity } from "./types.js";

export interface RuleInfo {
  id: string;
  summary: string;
  defaultSeverity: Severity;
}

const DOCS_BASE = "https://github.com/manojkamedi/linejudge/blob/main/docs/rules";

/** Offline rules, and the note that a model check was incomplete. */
const STATIC_RULES: readonly RuleInfo[] = [
  {
    id: "broken-reference",
    summary: "A link or import points to a file that does not exist",
    defaultSeverity: "error",
  },
  {
    id: "missing-script",
    summary: "A command runs a package.json script that does not exist",
    defaultSeverity: "warning",
  },
  { id: "outside-workspace", summary: "A reference points outside the workspace", defaultSeverity: "info" },
  { id: "import-cycle", summary: "Files import each other in a loop", defaultSeverity: "warning" },
  { id: "import-depth", summary: "An import is nested deeper than the tool follows", defaultSeverity: "warning" },
  { id: "oversized", summary: "A file is larger than the tool's documented guidance", defaultSeverity: "warning" },
  { id: "empty-file", summary: "An instruction file has no content", defaultSeverity: "warning" },
  { id: "invalid-frontmatter", summary: "Frontmatter that the tool cannot use", defaultSeverity: "error" },
  { id: "duplicate-heading", summary: "Two sibling sections have the same heading", defaultSeverity: "warning" },
  { id: "secret-detected", summary: "The file contains what looks like a live credential", defaultSeverity: "error" },
  { id: "partly-evaluated", summary: "The model could not be shown every file", defaultSeverity: "warning" },
];

export const RULES: readonly RuleInfo[] = [...STATIC_RULES, ...SEMANTIC_RULES];

export const RULE_IDS: readonly string[] = RULES.map((rule) => rule.id);

export function defaultSeverity(id: string): Severity {
  return RULES.find((rule) => rule.id === id)?.defaultSeverity ?? "warning";
}

export function ruleDocsUrl(id: string): string {
  return `${DOCS_BASE}/${id}.md`;
}
