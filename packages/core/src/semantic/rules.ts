import type { RuleInfo } from "../rules.js";
import type { Severity } from "../types.js";
import { MEASURED_PRECISION } from "./measured.js";

/**
 * file: one file on its own.
 * load-set: a file together with everything its tool loads with it.
 * workspace: the top-level files of different tools, side by side.
 */
export type RuleScope = "file" | "load-set" | "workspace";

export interface SemanticRule extends RuleInfo {
  scope: RuleScope;
  /** True when a finding needs a second quote, as a conflict does. */
  isConflict: boolean;
  /** What the model is told to look for. */
  instructions: string;
}

/** A rule is on by default for a model only if that model's measured precision reaches this. */
export const PRECISION_BAR = 0.8;

export function isOnByDefault(
  ruleId: string,
  { id, model }: { id: string; model: string },
  measured = MEASURED_PRECISION,
): boolean {
  return (measured[`${id}/${model}`]?.[ruleId] ?? 0) >= PRECISION_BAR;
}

const warning: Severity = "warning";

export const SEMANTIC_RULES: readonly SemanticRule[] = [
  {
    id: "contradiction",
    summary: "Two instructions in one file that cannot both be followed",
    defaultSeverity: warning,
    scope: "file",
    isConflict: true,
    instructions:
      "Two instructions in the same file that an agent cannot both follow in the same situation. " +
      "Quote one instruction in `quote` and the other in `second`.",
  },
  {
    id: "cross-file-conflict",
    summary: "Two files that load together give instructions that cannot both be followed",
    defaultSeverity: warning,
    scope: "load-set",
    isConflict: true,
    instructions:
      "An instruction in one file and an instruction in a different file that an agent cannot both follow in the " +
      "same situation. All files shown are loaded together. Quote one in `quote` and the other in `second`.",
  },
  {
    id: "cross-tool-drift",
    summary: "Files for different tools answer the same question differently",
    defaultSeverity: warning,
    scope: "workspace",
    isConflict: true,
    instructions:
      "Files written for different tools in one repository that give different answers to the same question, such as " +
      "the package manager, the test command or a style rule. A topic that only one file covers is not drift. " +
      "Quote one answer in `quote` and the other in `second`.",
  },
  {
    id: "ambiguity",
    summary: "Wording that an agent cannot act on or check",
    defaultSeverity: warning,
    scope: "file",
    isConflict: false,
    instructions:
      'An instruction so vague that nobody could tell whether it was followed, such as "write clean code" or "do the ' +
      'right thing". An instruction with a concrete example, command, limit or file next to it is not vague. Always ' +
      "give a concrete replacement in `suggestion`.",
  },
  {
    id: "cognitive-load",
    summary: "Deeply nested conditions or long chains of exceptions",
    defaultSeverity: warning,
    scope: "file",
    isConflict: false,
    instructions:
      "One instruction with three or more nested conditions, or with a chain of exceptions to exceptions, so that the " +
      "outcome for a given case is hard to work out. A plain list of separate rules is fine.",
  },
  {
    id: "persona-inconsistency",
    summary: "Conflicting role or tone instructions",
    defaultSeverity: warning,
    scope: "file",
    isConflict: true,
    instructions:
      "Two instructions about the agent's role, tone or way of answering that cannot both hold. " +
      "Quote one in `quote` and the other in `second`.",
  },
  {
    id: "lint-leakage",
    summary: "Style rules that a linter or formatter should enforce",
    defaultSeverity: warning,
    scope: "file",
    isConflict: false,
    instructions:
      "A code style rule that a formatter or linter can enforce by itself, such as indentation, quote style or import " +
      "order, spelled out for the agent to follow by hand.",
  },
  {
    id: "skill-leakage",
    summary: "A long task-specific procedure in a file that is always loaded",
    defaultSeverity: warning,
    scope: "file",
    isConflict: false,
    instructions:
      "A detailed step-by-step procedure for one occasional task, such as a release or a migration, in a file that is " +
      "loaded for every task. It belongs in a separate skill or document that is read when needed.",
  },
  {
    id: "blind-reference",
    summary: "A pointer to another document without saying when to read it",
    defaultSeverity: warning,
    scope: "file",
    isConflict: false,
    instructions:
      "A pointer to another document that says neither what it contains nor when the agent should open it. " +
      "A reference with a purpose, such as a topic or a condition, is fine.",
  },
];
