import { PROVIDER_IDS } from "linejudge-core";
import type { RealResult } from "./real.js";
import { type RunInfo, type SeededResult, SHIPPED_STRATEGY, type Strategy } from "./run.js";
import type { RuleScore } from "./score.js";
import type { Estimate } from "./stats.js";

export type Result = SeededResult | RealResult;

export interface Current {
  corpusHash: string;
  promptVersion: string;
}

const START = "<!-- benchmark:start, written by npm run bench:table -->";
const END = "<!-- benchmark:end -->";

/** Puts the generated text between the two markers. */
export function replaceSection(document: string, section: string): string {
  const [start, end] = [document.indexOf(START), document.indexOf(END)];
  if (start < 0 || end < start) throw new Error("The benchmark markers are missing from the document");
  return `${document.slice(0, start + START.length)}\n\n${section}\n\n${document.slice(end)}`;
}

/**
 * The README section: the newest run of each model with the current prompt and corpus, asked the way the
 * published tool asks. In plain words, because most readers do not know precision and recall.
 */
export function readmeSection(results: readonly Result[], current: Current): string {
  const shipped = results.filter(isShipped);
  const seeded = newest(shipped.filter((result) => result.kind === "seeded").filter((run) => isCurrent(run, current)));
  const real = newest(
    shipped.filter((result) => result.kind === "real").filter((run) => run.promptVersion === current.promptVersion),
  );
  const parts = ["### Cases with planted problems"];
  parts.push(seeded.length > 0 ? plainSeededTable(seeded) : "No results for the current prompt and corpus yet.");
  parts.push("### Real files, marked by a person");
  parts.push(real.length > 0 ? plainRealTable(real) : "No results for the current prompt yet.");
  return parts.join("\n\n");
}

function plainSeededTable(runs: readonly SeededResult[]): string {
  const rows = runs.flatMap((run) =>
    Object.entries(run.rules).map(([ruleId, { right, wrong, labels, precision, recall }]) => [
      `${run.provider}/${run.model}`,
      `\`${ruleId}\``,
      outOf(right, right + wrong, precision),
      outOf(right, labels, recall),
    ]),
  );
  const explanation =
    "In brackets: where the true rate probably lies (95% interval). Reports that the tool itself marks as unverified " +
    "are not counted. The [full history](bench/RESULTS.md) has every number.";
  // The answer comes first. The table is for those who want to know more.
  const answers = runs.map((run) => {
    const sum = (count: (score: RuleScore) => number) =>
      Object.values(run.rules).reduce((total, score) => total + count(score), 0);
    const [right, reported, planted] = [
      sum((score) => score.right),
      sum((score) => score.right + score.wrong),
      sum((score) => score.labels),
    ];
    return (
      `- **${run.provider}/${run.model}** found ${right} of ${planted} planted problems, and ${right} of its ${reported} ` +
      `reports were right (${day(run.date)}, ${run.corpus.cases} cases).${withoutAnswer(run)}`
    );
  });
  const header = ["Model", "Check", "Reports that were right", "Planted problems found"];
  return `${answers.join("\n")}\n\n${table(header, rows)}\n\n${explanation}`;
}

function plainRealTable(runs: readonly RealResult[]): string {
  const rows = runs.flatMap((run) =>
    Object.entries(run.rules).map(([ruleId, { right, marked, precision }]) => [
      `${run.provider}/${run.model}`,
      `\`${ruleId}\``,
      outOf(right, marked, precision),
      String(run.files),
      day(run.date),
    ]),
  );
  return `${table(["Model", "Check", "Reports that were right", "Files", "Date"], rows)}${missingFromReal(runs)}`;
}

/** What the numbers for real files leave out. Empty when there is nothing to say. */
function missingFromReal(runs: readonly RealResult[]): string {
  const notes = runs.flatMap(({ provider, model, failed, unverified }) => {
    const parts: string[] = [];
    if (failed.length === 1) parts.push("1 repository got no usable answer and is not counted.");
    if (failed.length > 1) parts.push(`${failed.length} repositories got no usable answer and are not counted.`);
    if (unverified === 1) parts.push("1 report without evidence was left out.");
    if (unverified > 1) parts.push(`${unverified} reports without evidence were left out.`);
    return parts.length > 0 ? [`- ${provider}/${model}: ${parts.join(" ")}`] : [];
  });
  return notes.length > 0 ? `\n\n${notes.join("\n")}` : "";
}

/** "23 of 25 (75-98%)" */
function outOf(count: number, total: number, estimate: Estimate | null): string {
  if (!estimate) return "none";
  const percent = (value: number) => Math.round(value * 100);
  return `${count} of ${total} (${percent(estimate.low)}-${percent(estimate.high)}%)`;
}

/** Every run ever recorded, newest first. */
export function historyDocument(results: readonly Result[]): string {
  const intro =
    "# Benchmark history\n\nEvery recorded run, newest first. Written by `npm run bench:table`. Runs are comparable " +
    "only when both the prompt version and the corpus are the same.";
  const ordered = [...results].sort((a, b) => (a.date < b.date ? 1 : -1));
  const seeded = ordered.filter((result) => result.kind === "seeded");
  const real = ordered.filter((result) => result.kind === "real");
  const parts = [intro, "## Seeded corpus", seeded.length > 0 ? seededTable(seeded) : "No runs yet."];
  parts.push("## Real files, marked by hand", real.length > 0 ? realTable(real) : "No runs yet.");
  return `${parts.join("\n\n")}\n`;
}

/** Precision per model and rule, for the defaults of the published tool. */
export function measuredPrecision(
  results: readonly Result[],
  current: Current,
): Record<string, Record<string, number>> {
  const seeded = results.filter((result) => result.kind === "seeded").filter((run) => isCurrent(run, current));
  // A default needs an answer for every case. Otherwise a few easy ones could switch a rule on.
  const runs = newest(seeded.filter(isComplete));
  // Claude Code can be measured here, but the published tool cannot use it, so it has no defaults.
  const usable = runs.filter((run) => PROVIDER_IDS.some((id) => id === run.provider));
  const shipped = usable.filter(isShipped);
  return Object.fromEntries(
    shipped.map((run) => [
      `${run.provider}/${run.model}`,
      Object.fromEntries(
        Object.entries(run.rules).flatMap(([id, { precision }]) =>
          precision ? [[id, Number(precision.value.toFixed(4))]] : [],
        ),
      ),
    ]),
  );
}

/** In the form that the formatter would give it, because the lint step checks this file too. */
export function measuredModule(measured: Record<string, Record<string, number>>): string {
  const key = (name: string) => (/^[a-z_$][\w$]*$/i.test(name) ? name : JSON.stringify(name));
  const block = (lines: readonly string[], indent: string) =>
    lines.length === 0 ? "{}" : `{\n${lines.map((line) => `${indent}  ${line},\n`).join("")}${indent}}`;
  const models = Object.entries(measured).map(([model, rules]) => {
    const precision = Object.entries(rules).map(([id, value]) => `${key(id)}: ${value}`);
    return `${key(model)}: ${block(precision, "  ")}`;
  });
  return `/** Written by \`npm run bench:table\` from bench/results. Do not edit. */
export const MEASURED_PRECISION: Readonly<Record<string, Readonly<Record<string, number>>>> = ${block(models, "")};
`;
}

function isShipped(run: RunInfo): boolean {
  return strategyName(run.strategy) === strategyName(SHIPPED_STRATEGY);
}

function isCurrent(run: SeededResult, current: Current): boolean {
  return run.corpus.hash === current.corpusHash && run.promptVersion === current.promptVersion;
}

function isComplete(run: Result): boolean {
  return run.failed.length === 0;
}

/** The last run of each model and strategy, in a stable order. One with gaps never replaces a complete one. */
function newest<T extends Result>(runs: readonly T[]): T[] {
  const key = (run: T) => `${run.provider}/${run.model} ${strategyName(run.strategy)}`;
  const latest = new Map<string, T>();
  const order = (run: T) => `${isComplete(run) ? 1 : 0} ${run.date}`;
  for (const run of [...runs].sort((a, b) => (order(a) < order(b) ? -1 : 1))) latest.set(key(run), run);
  return [...latest.values()].sort((a, b) => (key(a) < key(b) ? -1 : 1));
}

export function strategyName({ rules, recheck }: Strategy): string {
  return `${rules === "together" ? "all rules at once" : "one rule at a time"}${recheck ? ", re-checked" : ""}`;
}

function seededTable(runs: readonly SeededResult[]): string {
  const measures = ["Precision", "Recall", "F1", "Exact lines", "Unverified"];
  const header = ["Model", "Requests", "Rule", ...measures, "Date", "Prompt", "Corpus"];
  const rows = runs.flatMap((run) =>
    Object.entries(run.rules).map(([ruleId, score]) => [
      `${run.provider}/${run.model}`,
      strategyName(run.strategy),
      `\`${ruleId}\``,
      `${share(score.precision)} of ${score.right + score.wrong}`,
      `${share(score.recall)} of ${score.labels}`,
      share(score.f1),
      share(score.exactLines, false),
      share(score.unverifiedShare, false),
      day(run.date),
      run.promptVersion,
      run.corpus.hash,
    ]),
  );
  const notes = runs.map((run) => {
    const { inputTokens, outputTokens } = run.usage;
    const tokens = `${number(inputTokens)} input and ${number(outputTokens)} output tokens`;
    return `- ${run.provider}/${run.model}, ${strategyName(run.strategy)}: ${day(run.date)}, ${run.corpus.cases} cases, ${number(run.requests)} requests, ${tokens}.${withoutAnswer(run)}`;
  });
  const explanation =
    "In brackets: the 95% interval. It is left out for an F1 without any mistake, because drawing the cases again " +
    "cannot show how uncertain such a score is.";
  return `${table(header, rows)}\n\n${explanation}\n\n${notes.join("\n")}`;
}

function withoutAnswer({ failed }: SeededResult): string {
  if (failed.length === 1) return " 1 case got no usable answer and counts as missed.";
  return failed.length > 1 ? ` ${failed.length} cases got no usable answer and count as missed.` : "";
}

function realTable(runs: readonly RealResult[]): string {
  const rows = runs.flatMap((run) =>
    Object.entries(run.rules).map(([ruleId, score]) => [
      `${run.provider}/${run.model}`,
      strategyName(run.strategy),
      `\`${ruleId}\``,
      `${share(score.precision)} of ${score.marked}`,
      String(run.files),
      day(run.date),
    ]),
  );
  return `${table(["Model", "Requests", "Rule", "Precision", "Files", "Date"], rows)}${missingFromReal(runs)}`;
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
}

function share(estimate: Estimate | null, withInterval = true): string {
  if (!estimate) return "none";
  const percent = (value: number) => `${Math.round(value * 100)}`;
  const interval =
    withInterval && estimate.high > estimate.low ? ` [${percent(estimate.low)}-${percent(estimate.high)}]` : "";
  return `${percent(estimate.value)}%${interval}`;
}

function number(value: number): string {
  return value.toLocaleString("en-US");
}

/** mm-dd-yyyy */
function day(date: string): string {
  return `${date.slice(5, 7)}-${date.slice(8, 10)}-${date.slice(0, 4)}`;
}
