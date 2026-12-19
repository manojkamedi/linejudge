import { PROVIDER_IDS } from "linejudge-core";
import type { RealResult } from "./real.js";
import { type RunInfo, type SeededResult, SHIPPED_STRATEGY, type Strategy } from "./run.js";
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

/** The README section: the newest run of each model with the current prompt and corpus. */
export function readmeSection(results: readonly Result[], current: Current): string {
  const seeded = newest(results.filter((result) => result.kind === "seeded").filter((run) => isCurrent(run, current)));
  const real = newest(
    results.filter((result) => result.kind === "real").filter((run) => run.promptVersion === current.promptVersion),
  );
  const parts = ["### Seeded corpus"];
  parts.push(seeded.length > 0 ? seededTable(seeded) : "No results for the current prompt and corpus yet.");
  parts.push("### Real files, marked by hand");
  parts.push(real.length > 0 ? realTable(real) : "No results for the current prompt yet.");
  return parts.join("\n\n");
}

/** Every run ever recorded, newest first. */
export function historyDocument(results: readonly Result[]): string {
  const intro =
    "# Benchmark history\n\nEvery recorded run, newest first. Written by `npm run bench:table`. Runs are comparable " +
    "only when both the prompt version and the corpus are the same.";
  const ordered = [...results].sort((a, b) => (a.date < b.date ? 1 : -1));
  const seeded = ordered.filter((result) => result.kind === "seeded");
  const real = ordered.filter((result) => result.kind === "real");
  const parts = [intro, "## Seeded corpus", seeded.length > 0 ? seededTable(seeded, true) : "No runs yet."];
  parts.push("## Real files, marked by hand", real.length > 0 ? realTable(real) : "No runs yet.");
  return `${parts.join("\n\n")}\n`;
}

/** Precision per model and rule, for the defaults of the published tool. */
export function measuredPrecision(
  results: readonly Result[],
  current: Current,
): Record<string, Record<string, number>> {
  const runs = newest(results.filter((result) => result.kind === "seeded").filter((run) => isCurrent(run, current)));
  // Claude Code can be measured here, but the published tool cannot use it, so it has no defaults.
  const usable = runs.filter((run) => PROVIDER_IDS.some((id) => id === run.provider));
  const shipped = usable.filter((run) => strategyName(run.strategy) === strategyName(SHIPPED_STRATEGY));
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

function isCurrent(run: SeededResult, current: Current): boolean {
  return run.corpus.hash === current.corpusHash && run.promptVersion === current.promptVersion;
}

/** The last run of each model and strategy, in a stable order. */
function newest<T extends RunInfo>(runs: readonly T[]): T[] {
  const key = (run: T) => `${run.provider}/${run.model} ${strategyName(run.strategy)}`;
  const latest = new Map<string, T>();
  for (const run of [...runs].sort((a, b) => (a.date < b.date ? -1 : 1))) latest.set(key(run), run);
  return [...latest.values()].sort((a, b) => (key(a) < key(b) ? -1 : 1));
}

export function strategyName({ rules, recheck }: Strategy): string {
  return `${rules === "together" ? "all rules at once" : "one rule at a time"}${recheck ? ", re-checked" : ""}`;
}

function seededTable(runs: readonly SeededResult[], history = false): string {
  const header = ["Model", "Requests", "Rule", "Precision", "Recall", "F1", "Exact lines", "Unverified"];
  if (history) header.push("Date", "Prompt", "Corpus");
  const rows = runs.flatMap((run) =>
    Object.entries(run.rules).map(([ruleId, score]) => {
      const row = [
        `${run.provider}/${run.model}`,
        strategyName(run.strategy),
        `\`${ruleId}\``,
        `${share(score.precision)} of ${score.right + score.wrong}`,
        `${share(score.recall)} of ${score.labels}`,
        share(score.f1),
        share(score.exactLines, false),
        share(score.unverifiedShare, false),
      ];
      if (history) row.push(day(run.date), run.promptVersion, run.corpus.hash);
      return row;
    }),
  );
  const notes = runs.map((run) => {
    const failed = run.failed.length > 0 ? ` ${run.failed.length} cases got no usable answer and count as missed.` : "";
    const { inputTokens, outputTokens } = run.usage;
    const tokens = `${number(inputTokens)} input and ${number(outputTokens)} output tokens`;
    return `- ${run.provider}/${run.model}, ${strategyName(run.strategy)}: ${day(run.date)}, ${run.corpus.cases} cases, ${number(run.requests)} requests, ${tokens}.${failed}`;
  });
  return `${table(header, rows)}\n\nIn brackets: the 95% interval.\n\n${notes.join("\n")}`;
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
  return table(["Model", "Requests", "Rule", "Precision", "Files", "Date"], rows);
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
}

function share(estimate: Estimate | null, withInterval = true): string {
  if (!estimate) return "none";
  const percent = (value: number) => `${Math.round(value * 100)}`;
  const interval = withInterval ? ` [${percent(estimate.low)}-${percent(estimate.high)}]` : "";
  return `${percent(estimate.value)}%${interval}`;
}

function number(value: number): string {
  return value.toLocaleString("en-US");
}

/** mm-dd-yyyy */
function day(date: string): string {
  return `${date.slice(5, 7)}-${date.slice(8, 10)}-${date.slice(0, 4)}`;
}
