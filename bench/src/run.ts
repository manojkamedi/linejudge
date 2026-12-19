import {
  type AnswerCache,
  DEFAULT_CONFIG,
  type Diagnostic,
  type DirEntry,
  type EvaluationProvider,
  type Host,
  lint,
  PROMPT_VERSION,
  ProviderError,
  type SendPlan,
  type TokenUsage,
} from "linejudge-core";
import { type Case, corpusHash } from "./corpus.js";
import { type RuleScore, type ScoredFinding, scoreCase, scoreRules } from "./score.js";

/** The rules that have labeled cases. */
export const BENCHMARKED_RULES = ["contradiction", "cross-file-conflict", "cross-tool-drift", "ambiguity"] as const;

export interface Strategy {
  /** Ask about all rules in one request, or about each rule in its own. */
  rules: "together" | "separate";
  /** Show every finding to the model again and keep only what it confirms. */
  recheck: boolean;
}

/** What the published tool does. Only results with this strategy decide the defaults. */
export const SHIPPED_STRATEGY: Strategy = { rules: "together", recheck: false };

export interface RunInfo {
  date: string;
  provider: string;
  model: string;
  promptVersion: string;
  strategy: Strategy;
  /** Requests and tokens behind all answers, including those that came from the cache. */
  requests: number;
  usage: TokenUsage;
  cachedAnswers: number;
}

export interface SeededResult extends RunInfo {
  kind: "seeded";
  corpus: { cases: number; hash: string };
  /** Cases the provider gave no usable answer for. Their labels count as missed. */
  failed: Array<{ case: string; reason: string }>;
  rules: Record<string, RuleScore>;
  findings: Array<ScoredFinding & { case: string }>;
  missed: Array<{ case: string; ruleId: string; file: string; startLine: number; endLine: number }>;
}

/** Files held in memory, as a workspace. */
export function memoryHost(files: Readonly<Record<string, string>>): Host {
  const root = "/case";
  const below = (path: string) => (path === root ? "" : `${path.slice(root.length + 1)}/`);
  const text = (path: string) => files[path.slice(root.length + 1)];
  const isFolder = (path: string) => path === root || Object.keys(files).some((name) => name.startsWith(below(path)));
  return {
    caseSensitive: true,
    async readFile(path) {
      const content = text(path);
      if (content === undefined) throw new Error(`No such file: ${path}`);
      return content;
    },
    async readDir(path) {
      const entries = new Map<string, DirEntry>();
      for (const file of Object.keys(files)) {
        if (!file.startsWith(below(path))) continue;
        const [name = "", ...rest] = file.slice(below(path).length).split("/");
        entries.set(name, { name, type: rest.length > 0 ? "directory" : "file" });
      }
      return [...entries.values()];
    },
    realPath: async (path) => (text(path) !== undefined || isFolder(path) ? path : null),
    async stat(path) {
      const content = text(path);
      if (content !== undefined) return { type: "file", size: content.length };
      return isFolder(path) ? { type: "directory", size: 0 } : null;
    },
  };
}

export interface Workspace {
  id: string;
  files: Record<string, string>;
}

export interface JudgeOptions {
  provider: EvaluationProvider;
  strategy: Strategy;
  cache?: AnswerCache | undefined;
  onProgress?: ((done: number, total: number) => void) | undefined;
}

const PARALLEL_WORKSPACES = 4;
const FAILURES_IN_A_ROW = 5;

/** Runs the benchmarked model rules on every workspace and returns only their findings. */
export async function judgeAll(workspaces: readonly Workspace[], options: JudgeOptions) {
  const findings = new Map<string, Diagnostic[]>();
  const failed = new Map<string, string>();
  const totals = { requests: 0, cachedAnswers: 0, usage: { inputTokens: 0, outputTokens: 0 } };
  let failuresInARow = 0;
  let stopped: ProviderError | undefined;
  const queue = workspaces.values();

  async function work(): Promise<void> {
    for (const { id, files } of queue) {
      if (stopped) return;
      try {
        const result = await judge(files, options);
        findings.set(id, result.diagnostics.filter(isBenchmarked));
        failuresInARow = 0;
        if (result.semantic) {
          totals.cachedAnswers += result.semantic.cached;
          // An answer from the cache still cost something once. Leaving that out would make a repeated run look free.
          for (const { requests, usage } of [result.semantic, result.semantic.cachedCost]) {
            totals.requests += requests;
            totals.usage.inputTokens += usage.inputTokens;
            totals.usage.outputTokens += usage.outputTokens;
          }
        }
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        failed.set(id, error.message);
        // A wrong key or a used-up limit fails every case from here on. The answers so far are stored.
        if (++failuresInARow >= FAILURES_IN_A_ROW) {
          stopped ??= new ProviderError(
            `Stopped after ${FAILURES_IN_A_ROW} failures in a row. The last one: ${error.message}`,
          );
        }
      }
      options.onProgress?.(findings.size + failed.size, workspaces.length);
    }
  }

  await Promise.all(Array.from({ length: PARALLEL_WORKSPACES }, work));
  if (stopped) throw stopped;
  return { findings, failed, ...totals };
}

function isBenchmarked({ ruleId }: Diagnostic): boolean {
  return BENCHMARKED_RULES.some((id) => id === ruleId);
}

function judge(files: Record<string, string>, options: JudgeOptions, beforeSend?: (plan: SendPlan) => boolean) {
  return lint({
    host: memoryHost(files),
    root: "/case",
    config: { ...DEFAULT_CONFIG, rules: Object.fromEntries(BENCHMARKED_RULES.map((id) => [id, "warning"])) },
    semantic: {
      provider: options.provider,
      cache: options.cache,
      separateRules: options.strategy.rules === "separate",
      recheck: options.strategy.recheck,
      beforeSend,
    },
  });
}

/** Counts what a run would send, without sending anything. */
export async function planRun(workspaces: readonly Workspace[], options: JudgeOptions) {
  const total = { workspaces: workspaces.length, requests: 0, cachedAnswers: 0, estimatedInputTokens: 0 };
  for (const { files } of workspaces) {
    const { semantic } = await judge(files, options, (plan) => {
      total.requests += plan.requests;
      total.estimatedInputTokens += plan.estimatedInputTokens;
      return false;
    });
    total.cachedAnswers += semantic?.cached ?? 0;
  }
  return total;
}

export async function runSeeded(cases: readonly Case[], options: JudgeOptions, date: Date): Promise<SeededResult> {
  const run = await judgeAll(cases, options);
  const scores = cases.map((testCase) => scoreCase(testCase, run.findings.get(testCase.id) ?? []));
  return {
    kind: "seeded",
    ...runInfo(options, run, date),
    corpus: { cases: cases.length, hash: corpusHash(cases) },
    failed: [...run.failed].map(([id, reason]) => ({ case: id, reason })),
    rules: scoreRules(BENCHMARKED_RULES, scores),
    findings: scores.flatMap((score) => score.findings.map((finding) => ({ case: score.id, ...finding }))),
    missed: scores.flatMap((score) =>
      score.missed.map(({ ruleId, file, startLine, endLine }) => ({
        case: score.id,
        ruleId,
        file,
        startLine,
        endLine,
      })),
    ),
  };
}

export function runInfo(
  { provider, strategy }: JudgeOptions,
  run: Pick<RunInfo, "requests" | "cachedAnswers" | "usage">,
  date: Date,
): RunInfo {
  return {
    date: date.toISOString(),
    provider: provider.id,
    model: provider.model,
    promptVersion: PROMPT_VERSION,
    strategy,
    requests: run.requests,
    cachedAnswers: run.cachedAnswers,
    usage: run.usage,
  };
}
