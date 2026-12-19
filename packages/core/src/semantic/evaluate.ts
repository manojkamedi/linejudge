import { createHash } from "node:crypto";
import { z } from "zod";
import type { Config } from "../config.js";
import type { FoundFile } from "../discover.js";
import { estimateTokens } from "../file-rules.js";
import type { Finding } from "../import-rules.js";
import { type EvaluationProvider, InvalidOutputError, ProviderError, type TokenUsage } from "../providers/types.js";
import { locateQuote } from "../quotes.js";
import type { Workspace } from "../source.js";
import type { Range } from "../types.js";
import { type PlannedFile, planUnits, type Unit } from "./plan.js";
import {
  type Answer,
  answerFormat,
  correctionPrompt,
  fileBlocks,
  jsonSchema,
  PROMPT_VERSION,
  type RawFinding,
  recheckPrompt,
  recheckSystemPrompt,
  systemPrompt,
  userPrompt,
  VERDICTS,
} from "./prompt.js";
import { isOnByDefault, SEMANTIC_RULES, type SemanticRule } from "./rules.js";

/** Stores answers between runs. A failure to read or write must not throw. */
export interface AnswerCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

/** What is about to be sent, for the user to see first. */
export interface SendPlan {
  host: string;
  model: string;
  files: string[];
  requests: number;
  /** Close to what Claude counts. Other models can differ. */
  estimatedInputTokens: number;
}

export interface SemanticOptions {
  provider: EvaluationProvider;
  cache?: AnswerCache | undefined;
  /** Called once before the first request. Returning false sends nothing. */
  beforeSend?: ((plan: SendPlan) => boolean | Promise<boolean>) | undefined;
  /** Ask about each rule in its own request. */
  separateRules?: boolean | undefined;
  /** Show the findings to the model again and keep only those it confirms. */
  recheck?: boolean | undefined;
}

export interface Cost {
  requests: number;
  usage: TokenUsage;
}

export interface SemanticSummary {
  provider: string;
  model: string;
  promptVersion: string;
  rules: string[];
  requests: number;
  cached: number;
  /** What the answers from the cache cost when they were first given. */
  cachedCost: Cost;
  /** Requests that were not sent because the caller declined. */
  declined: number;
  usage: TokenUsage;
}

const DEFAULT_MAX_INPUT_TOKENS = 100_000;
const PARALLEL_REQUESTS = 4;
const START: Range = { line: 0, character: 0, endLine: 0, endCharacter: 0 };

/** The model rules that are switched on, including the user's own. */
export function enabledSemanticRules(config: Config, provider: { id: string; model: string }): SemanticRule[] {
  const builtIn = SEMANTIC_RULES.filter((rule) => {
    const setting = config.rules[rule.id];
    return setting === undefined ? isOnByDefault(rule.id, provider) : setting !== "off";
  });
  const custom = config.customDiagnostics.map(
    (rule): SemanticRule => ({
      id: `custom/${rule.name}`,
      summary: rule.description,
      defaultSeverity: rule.severity,
      scope: "file",
      isConflict: false,
      instructions: rule.description,
    }),
  );
  return [...builtIn, ...custom];
}

interface Request {
  unit: Unit;
  format: ReturnType<typeof answerFormat>;
  system: string;
  /** The numbered files alone, for a second question about them. */
  blocks: string;
  user: string;
  key: string;
  answer: Answer | null;
  cost: Cost;
}

const noCost = (): Cost => ({ requests: 0, usage: { inputTokens: 0, outputTokens: 0 } });

function addCost(total: Cost, { requests, usage }: Cost): void {
  total.requests += requests;
  total.usage.inputTokens += usage.inputTokens;
  total.usage.outputTokens += usage.outputTokens;
}

export async function evaluate(
  workspace: Workspace,
  files: readonly FoundFile[],
  config: Config,
  options: SemanticOptions,
  signal?: AbortSignal,
): Promise<{ findings: Finding[]; summary: SemanticSummary }> {
  const { provider, cache } = options;
  const rules = enabledSemanticRules(config, provider);
  const maxInputTokens = config.semantic.maxInputTokens ?? DEFAULT_MAX_INPUT_TOKENS;
  const separateRules = options.separateRules ?? false;
  const plan = await planUnits({ workspace, files, rules, maxInputTokens, separateRules, signal });
  const requests = await Promise.all(plan.units.map((unit) => prepare(unit, options)));

  const open = requests.filter((request) => request.answer === null);
  const summary: SemanticSummary = {
    provider: provider.id,
    model: provider.model,
    promptVersion: PROMPT_VERSION,
    rules: rules.map((rule) => rule.id),
    ...noCost(),
    cached: requests.length - open.length,
    cachedCost: noCost(),
    declined: 0,
  };
  for (const { cost } of requests) addCost(summary.cachedCost, cost);
  const allowed = open.length === 0 || !options.beforeSend || (await options.beforeSend(sendPlan(open, provider)));
  if (!allowed) summary.declined = open.length;
  else {
    await inParallel(open, signal, async (request, runSignal) => {
      const send = async <T>(format: z.ZodType<T>, system: string, user: string): Promise<T> => {
        const reply = await ask(provider, format, system, user, runSignal);
        addCost(request.cost, reply);
        addCost(summary, reply);
        return reply.answer;
      };
      let answer = await send(request.format, request.system, request.user);
      if (options.recheck && answer.findings.length > 0) {
        const { verdicts } = await send(
          VERDICTS,
          recheckSystemPrompt(request.unit.rules),
          recheckPrompt(request.blocks, answer),
        );
        const confirmed = new Set(verdicts.filter((verdict) => verdict.keep).map((verdict) => verdict.finding));
        answer = { findings: answer.findings.filter((_, index) => confirmed.has(index + 1)) };
      }
      request.answer = answer;
      await cache?.set(request.key, JSON.stringify({ answer, ...request.cost }));
    });
  }

  const findings = requests.flatMap(({ unit, answer }) =>
    (answer?.findings ?? []).map((finding) => toFinding(unit, finding)),
  );
  for (const { subject, paths } of plan.leftOut) {
    findings.push({
      ruleId: "partly-evaluated",
      file: subject,
      range: START,
      // Two requests for one file can leave out different files. Both notes count.
      identity: `partly:${JSON.stringify([subject, paths])}`,
      message: `The model did not see ${paths.join(", ")}, because the limit is ${maxInputTokens} tokens for one request.`,
    });
  }
  return { findings, summary };
}

async function prepare(unit: Unit, { provider, cache, recheck = false }: SemanticOptions): Promise<Request> {
  const format = answerFormat(unit.rules);
  const system = systemPrompt(unit.rules);
  const blocks = fileBlocks(unit.files.map((file, index) => ({ ...file, id: `F${index + 1}` })));
  const user = userPrompt(blocks);
  // The prompts hold the rules, the paths and the full text of every file.
  const identity = JSON.stringify([PROMPT_VERSION, provider.fingerprint, recheck, system, user]);
  const key = createHash("sha256").update(identity).digest("hex");
  const stored = readStored(format, (await cache?.get(key)) ?? null);
  const { answer = null, requests = 0, usage = noCost().usage } = stored ?? {};
  return { unit, format, system, blocks, user, key, answer, cost: { requests, usage } };
}

/** Returns null for a damaged entry, which is then asked for again. */
function readStored(format: Request["format"], stored: string | null): (Cost & { answer: Answer }) | null {
  if (stored === null) return null;
  const usage = z.strictObject({ inputTokens: z.number(), outputTokens: z.number() });
  const entry = z.strictObject({ answer: format, requests: z.number(), usage });
  try {
    return entry.safeParse(JSON.parse(stored)).data ?? null;
  } catch {
    return null;
  }
}

/**
 * Claude counts more than the simple estimate, and every request also carries the answer format. Fitted to the 462
 * benchmark answers, where the sum comes within 0.1%.
 */
const TOKENS_PER_REQUEST = 529;
const TOKENS_PER_ESTIMATED = 1.58;

function sendPlan(requests: readonly Request[], provider: EvaluationProvider): SendPlan {
  const estimated = requests.reduce((sum, { system, user }) => sum + estimateTokens(system + user), 0);
  return {
    host: provider.host,
    model: provider.model,
    files: [...new Set(requests.flatMap(({ unit }) => unit.files.map((file) => file.path)))].sort(),
    requests: requests.length,
    estimatedInputTokens: Math.round(requests.length * TOKENS_PER_REQUEST + estimated * TOKENS_PER_ESTIMATED),
  };
}

/** Asks once, and once more with the problem explained when the answer is unusable. */
async function ask<T>(
  provider: EvaluationProvider,
  format: z.ZodType<T>,
  system: string,
  user: string,
  signal: AbortSignal,
): Promise<{ answer: T; usage: TokenUsage; requests: number }> {
  const usage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
  const count = (used: TokenUsage) => {
    usage.inputTokens += used.inputTokens;
    usage.outputTokens += used.outputTokens;
  };
  const schema = jsonSchema(format);
  let problem = "";
  for (const requests of [1, 2]) {
    const prompt = requests === 1 ? user : correctionPrompt(user, problem);
    try {
      const reply = await provider.evaluate({ system, user: prompt, schema, signal });
      count(reply.usage);
      const parsed = format.safeParse(reply.json);
      if (parsed.success) return { answer: parsed.data, usage, requests };
      problem = z.prettifyError(parsed.error);
    } catch (error) {
      if (!(error instanceof InvalidOutputError)) throw error;
      count(error.usage);
      problem = error.message;
    }
  }
  throw new ProviderError(
    `${provider.id} (${provider.model}) twice gave an answer in the wrong format. ` +
      "Try again, or choose a model that supports structured output.",
  );
}

/** Runs a few tasks at a time. The first failure cancels the others. */
async function inParallel<T>(
  items: readonly T[],
  signal: AbortSignal | undefined,
  task: (item: T, signal: AbortSignal) => Promise<void>,
): Promise<void> {
  const stop = new AbortController();
  const combined = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const queue = items.values();
  const worker = async () => {
    for (const item of queue) {
      combined.throwIfAborted();
      await task(item, combined);
    }
  };
  const workers = Array.from({ length: Math.min(PARALLEL_REQUESTS, items.length) }, worker);
  try {
    await Promise.all(workers);
  } catch (error) {
    stop.abort();
    await Promise.allSettled(workers);
    throw error;
  }
}

interface Evidence {
  file: PlannedFile;
  range: Range;
}

/** Checks the model's evidence against the files and places the finding. */
function toFinding(unit: Unit, raw: RawFinding): Finding {
  const rule = unit.rules.find((candidate) => candidate.id === raw.ruleId);
  const first = findEvidence(unit, raw);
  const second = raw.second && findEvidence(unit, raw.second);
  const needsSecond = rule?.isConflict ?? false;
  const isProven = first && (!needsSecond || (second && !isSamePlace(first, second)));
  const severity = rule?.id.startsWith("custom/") ? rule.defaultSeverity : raw.severity;

  if (!first || !isProven) {
    const file = fileOf(unit, raw.file)?.path ?? unit.subject;
    return {
      ruleId: raw.ruleId,
      severity: "info",
      verified: false,
      file,
      range: START,
      message: `Unverified, because the model's evidence is not in the file: ${raw.message}`,
      identity: `unverified:${JSON.stringify([file, raw.ruleId, raw.message])}`,
    };
  }

  const finding: Finding = {
    ruleId: raw.ruleId,
    severity,
    verified: true,
    file: first.file.path,
    range: first.range,
    message: raw.message,
  };
  const suggestion = raw.suggestion && visible(raw.suggestion);
  if (suggestion) finding.suggestion = suggestion;
  if (needsSecond && second) {
    const place = `${second.file.path}:${second.range.line + 1}`;
    finding.message += ` It conflicts with ${place}.`;
    finding.related = { file: second.file.path, range: second.range, message: "The other side of the conflict" };
    // The same pair can come back from several requests, in either order.
    const pair = [first, second].map(({ file, range }) => JSON.stringify([file.path, range])).sort();
    finding.identity = `conflict:${raw.ruleId}:${pair.join()}`;
  }
  return finding;
}

/** A suggestion can be applied with one click, so it must not hold text that nobody can see. Emoji need the two joiners. */
function visible(text: string): string {
  return text.replace(/(?![\t\n\r\u200C\u200D])[\p{Cc}\p{Cf}]/gu, "");
}

/** Models are asked for the short id, but some answer with the path. Both name one file exactly. */
function fileOf(unit: Unit, name: string): PlannedFile | undefined {
  return unit.files.find((file, index) => name === `F${index + 1}` || name === file.path);
}

function findEvidence(unit: Unit, evidence: NonNullable<RawFinding["second"]>): Evidence | null {
  const file = fileOf(unit, evidence.file);
  const span = file && locateQuote(file.document, evidence.quote, evidence.startLine, evidence.endLine);
  if (!file || !span) return null;
  const { toOriginal } = file.redacted;
  return { file, range: file.source.document.rangeAt(toOriginal(span.start), toOriginal(span.end)) };
}

function isSamePlace(a: Evidence, b: Evidence): boolean {
  return a.file.path === b.file.path && JSON.stringify(a.range) === JSON.stringify(b.range);
}
