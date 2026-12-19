import type { Diagnostic } from "linejudge-core";
import type { Case, Label } from "./corpus.js";
import { bootstrapF1, type Counts, type Estimate, wilson } from "./stats.js";

/** Lines count from one, as in the labels. */
export interface Place {
  file: string;
  startLine: number;
  endLine: number;
}

export interface ScoredFinding extends Place {
  ruleId: string;
  second?: Place;
  /**
   * right: matches a label. wrong: matches none. repeat: matches a label that was
   * already found. unverified: the model's quote is not in the file.
   */
  outcome: "right" | "wrong" | "repeat" | "unverified";
  /** For right findings: every line range is exactly the labeled one. */
  exact?: boolean;
}

export interface CaseScore {
  id: string;
  findings: ScoredFinding[];
  missed: Label[];
}

/** Compares what was reported for one case with its labels. */
export function scoreCase(testCase: Pick<Case, "id" | "labels">, diagnostics: readonly Diagnostic[]): CaseScore {
  const found = new Set<Label>();
  const judge = (diagnostic: Diagnostic): ScoredFinding => {
    const finding = { ruleId: diagnostic.ruleId, ...placeOf(diagnostic) };
    const second = diagnostic.related && placeOf(diagnostic.related);
    const base = second ? { ...finding, second } : finding;
    if (diagnostic.verified === false) return { ...base, outcome: "unverified" };

    const matches = testCase.labels.filter((label) => label.ruleId === finding.ruleId && isMatch(label, base));
    if (matches.length === 0) return { ...base, outcome: "wrong" };
    const label = matches.find((candidate) => !found.has(candidate));
    // Saying the same thing twice must not raise the precision.
    if (!label) return { ...base, outcome: "repeat" };
    found.add(label);
    return { ...base, outcome: "right", exact: isMatch(label, base, isSame) };
  };
  // The narrow ones choose first. A finding over many lines could otherwise take the only label that fits another.
  const size = ({ range }: Diagnostic) => range.endLine - range.line;
  const judged = new Map(
    [...diagnostics].sort((a, b) => size(a) - size(b)).map((diagnostic) => [diagnostic, judge(diagnostic)]),
  );
  const findings = diagnostics.flatMap((diagnostic) => judged.get(diagnostic) ?? []);
  return { id: testCase.id, findings, missed: testCase.labels.filter((label) => !found.has(label)) };
}

function placeOf({ file, range }: Pick<Diagnostic, "file" | "range">): Place {
  // A range that ends at the very start of a line does not include that line.
  const endsBefore = range.endCharacter === 0 && range.endLine > range.line;
  return { file, startLine: range.line + 1, endLine: range.endLine + (endsBefore ? 0 : 1) };
}

type Compare = (a: Place, b: Place) => boolean;
const overlaps: Compare = (a, b) => a.file === b.file && a.startLine <= b.endLine && b.startLine <= a.endLine;
const isSame: Compare = (a, b) => a.file === b.file && a.startLine === b.startLine && a.endLine === b.endLine;

/** For a conflict both sides have to match, in either order. */
function isMatch(label: Label, finding: Place & { second?: Place }, compare: Compare = overlaps): boolean {
  if (!label.second) return compare(label, finding);
  if (!finding.second) return false;
  return (
    (compare(label, finding) && compare(label.second, finding.second)) ||
    (compare(label, finding.second) && compare(label.second, finding))
  );
}

export interface RuleScore {
  labels: number;
  right: number;
  wrong: number;
  repeats: number;
  unverified: number;
  /** Right findings among everything reported with evidence. */
  precision: Estimate | null;
  /** Labels that were found. */
  recall: Estimate | null;
  f1: Estimate | null;
  /** Right findings whose line ranges are exactly the labeled ones. */
  exactLines: Estimate | null;
  /** Findings without evidence among all findings. */
  unverifiedShare: Estimate | null;
}

export function scoreRules(ruleIds: readonly string[], scores: readonly CaseScore[]): Record<string, RuleScore> {
  return Object.fromEntries(ruleIds.map((ruleId) => [ruleId, scoreRule(ruleId, scores)]));
}

function scoreRule(ruleId: string, scores: readonly CaseScore[]): RuleScore {
  const findings = scores.flatMap((score) => score.findings).filter((finding) => finding.ruleId === ruleId);
  const count = (outcome: ScoredFinding["outcome"]) => findings.filter((found) => found.outcome === outcome).length;
  const [right, wrong, repeats, unverified] = [count("right"), count("wrong"), count("repeat"), count("unverified")];
  const perCase = scores.map((score): Counts => {
    const own = score.findings.filter((finding) => finding.ruleId === ruleId);
    return {
      right: own.filter((found) => found.outcome === "right").length,
      wrong: own.filter((found) => found.outcome === "wrong").length,
      missed: score.missed.filter((label) => label.ruleId === ruleId).length,
    };
  });
  const labels = right + perCase.reduce((sum, { missed }) => sum + missed, 0);
  return {
    labels,
    right,
    wrong,
    repeats,
    unverified,
    precision: wilson(right, right + wrong),
    recall: wilson(right, labels),
    f1: bootstrapF1(perCase),
    exactLines: wilson(findings.filter((found) => found.exact).length, right),
    unverifiedShare: wilson(unverified, findings.length),
  };
}
