import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  type AnswerCache,
  createFileCache,
  PROMPT_VERSION,
  PROVIDER_IDS,
  PROVIDERS,
  ProviderError,
  type ProviderId,
  providerFromEnvironment,
} from "linejudge-core";
import { claudeCodeProvider } from "./claude-code.js";
import { corpusHash, loadCorpus } from "./corpus.js";
import { claimsDocument, collectClaims, compareClaims, parseClaims } from "./disputes.js";
import { createReview, loadReal, MarksError, parseManifest, parseMarks, parseReviewRun, scoreMarks } from "./real.js";
import { type JudgeOptions, judgeAll, planRun, runInfo, runSeeded, type SeededResult, type Workspace } from "./run.js";
import {
  historyDocument,
  measuredModule,
  measuredPrecision,
  type Result,
  readmeSection,
  replaceSection,
  strategyName,
} from "./table.js";

const bench = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(bench, "..");
const folders = {
  seeded: join(bench, "corpus/seeded"),
  manifest: join(bench, "corpus/real/manifest.txt"),
  answers: join(bench, "cache/answers"),
  downloads: join(bench, "cache/real"),
  review: join(bench, "review"),
  results: join(bench, "results"),
};
const SAMPLE_OF_UNDISPUTED_LABELS = 25;

const HELP = `Usage:
  npm run bench -- --provider <name> --model <name>        Score a model on the seeded corpus
  npm run bench:real -- --provider <name> --model <name>   Collect findings on real files for you to mark
  npm run bench:marks -- <review file>                     Compute the precision from your marks
  npm run bench:table                                      Update the README, the history and the defaults
  npm run bench:claims                                     Write claims about the corpus for a blind second opinion
  npm run bench:claims -- <review file>                    Compare that second opinion with the labels

Options for the first two:
  --plan                        Show the number of requests and tokens, and send nothing
  --rules <together|separate>   One request for all rules, or one for each (default: together)
  --recheck                     Ask the model to confirm each finding
  --only <text>                 Only names that contain this text. The result does not count.
  --timeout <seconds>           For one request (default: 60)
  --no-cache                    Ask again for answers that are already stored, and store the new ones

Providers: ${PROVIDER_IDS.join(", ")}. Keys come from the same environment variables as for linejudge.
With a Claude subscription and no API key, use --provider claude-code and a full model name.
`;

class UsageError extends Error {}

const [command = "", ...rest] = process.argv.slice(2);
const { values, positionals } = parseArgs({
  args: rest,
  allowPositionals: true,
  options: {
    provider: { type: "string" },
    model: { type: "string" },
    rules: { type: "string", default: "together" },
    recheck: { type: "boolean", default: false },
    plan: { type: "boolean", default: false },
    only: { type: "string" },
    timeout: { type: "string", default: "60" },
    "no-cache": { type: "boolean", default: false },
    check: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

try {
  if (values.help) console.log(HELP);
  else if (command === "seeded") await seeded();
  else if (command === "real") await real();
  else if (command === "marks") marks();
  else if (command === "table") table();
  else if (command === "claims") claims();
  else throw new UsageError(`Unknown command "${command}"`);
} catch (error) {
  if (error instanceof UsageError) console.error(`${error.message}\n\n${HELP}`);
  else if (error instanceof ProviderError || error instanceof MarksError) console.error(error.message);
  else throw error;
  process.exitCode = 2;
}

function judgeOptions(): JudgeOptions {
  const { provider, model, rules, recheck } = values;
  const id = PROVIDER_IDS.find((candidate): candidate is ProviderId => candidate === provider);
  if (!id && provider !== "claude-code") {
    throw new UsageError(`--provider must be claude-code or one of ${PROVIDER_IDS.join(", ")}`);
  }
  if (!model) throw new UsageError("--model is missing");
  if (rules !== "together" && rules !== "separate") throw new UsageError("--rules must be together or separate");
  const seconds = Number(values.timeout);
  if (!(seconds > 0)) throw new UsageError("--timeout must be a number of seconds");
  // A plan sends nothing, so it needs no key.
  const env =
    id && values.plan ? { [PROVIDERS[id].keyVariable]: "not-needed-for-a-plan", ...process.env } : process.env;
  return {
    provider: id
      ? providerFromEnvironment({ provider: id, model, timeoutMs: seconds * 1000 }, env)
      : claudeCodeProvider({ model, timeoutMs: seconds * 1000 }),
    strategy: { rules, recheck },
    cache: answerCache(!values["no-cache"]),
    onProgress: (done, total) => {
      if (done % 10 === 0 || done === total) console.log(`${done} of ${total}`);
    },
  };
}

/** With --no-cache every answer is asked for again and then stored, so that a run that stops can go on. */
function answerCache(canRead: boolean): AnswerCache {
  const cache = createFileCache(folders.answers);
  return canRead ? cache : { get: async () => null, set: cache.set };
}

async function showPlan(workspaces: readonly Workspace[], options: JudgeOptions): Promise<void> {
  const plan = await planRun(workspaces, options);
  const { host, model } = options.provider;
  console.log(`Sends to:              ${host} (${model})`);
  console.log(`Strategy:              ${strategyName(options.strategy)}`);
  console.log(`Workspaces:            ${plan.workspaces}`);
  console.log(
    `Requests to send:      ${plan.requests}${options.strategy.recheck ? ", plus one for each with findings" : ""}`,
  );
  console.log(`Answers already here:  ${plan.cachedAnswers}`);
  console.log(`Input tokens, roughly: ${plan.estimatedInputTokens.toLocaleString("en-US")}`);
  console.log("Output tokens:         unknown before the run. Thinking counts as output for most providers.");
}

async function seeded(): Promise<void> {
  const options = judgeOptions();
  const { only } = values;
  const all = loadCorpus(folders.seeded);
  const cases = only === undefined ? all : all.filter((testCase) => testCase.id.includes(only));
  if (cases.length === 0) throw new UsageError(`No case name contains "${only}"`);
  if (values.plan) return showPlan(cases, options);

  const result = await runSeeded(cases, options, new Date());
  for (const [ruleId, score] of Object.entries(result.rules)) {
    const percent = (share: { value: number } | null) => (share ? `${Math.round(share.value * 100)}%` : "none");
    const counts = `${score.right} right, ${score.wrong} wrong, ${score.labels - score.right} missed`;
    console.log(
      `${ruleId.padEnd(22)} precision ${percent(score.precision)}, recall ${percent(score.recall)} (${counts})`,
    );
  }
  for (const failure of result.failed) console.log(`No usable answer for ${failure.case}: ${failure.reason}`);
  if (result.failed.length > 0)
    console.log("Run the same command again to retry only these. The other answers are stored.");
  if (cases.length < all.length) console.log("Only part of the corpus was used, so nothing was saved.");
  else save(result);
}

async function real(): Promise<void> {
  const options = judgeOptions();
  const sources = parseManifest(readFileSync(folders.manifest, "utf8"));
  const everything = await loadReal(sources, folders.downloads, (url) => fetch(url, { redirect: "error" }));
  const workspaces = everything.filter(({ id }) => id.includes(values.only ?? ""));
  if (workspaces.length === 0) throw new UsageError(`No repository name contains "${values.only}"`);
  if (values.plan) return showPlan(workspaces, options);

  const date = new Date();
  const outcome = await judgeAll(workspaces, options);
  const info = runInfo(options, outcome, date);
  const { run, markdown } = createReview(workspaces, outcome.findings, [...outcome.failed.keys()], info);
  const file = join(folders.review, `${fileName(info)}.md`);
  mkdirSync(folders.review, { recursive: true });
  writeFileSync(file, markdown);
  const isPartial = workspaces.length < everything.length;
  writeFileSync(
    file.replace(/\.md$/, ".json"),
    JSON.stringify({ ...run, ...(isPartial && { partial: true }) }, null, 2),
  );
  for (const [id, reason] of outcome.failed) console.log(`No usable answer for ${id}: ${reason}`);
  const path = relative(process.cwd(), file);
  console.log(`${run.findings.length} findings to mark in ${path}`);
  console.log(`Then run: npm run bench:marks -- ${path}`);
}

function marks(): void {
  const file = positionals[0];
  if (!file?.endsWith(".md")) throw new UsageError("Name the review file, which ends in .md");
  const run = parseReviewRun(readFileSync(file.replace(/\.md$/, ".json"), "utf8"));
  const result = scoreMarks(run, parseMarks(readFileSync(file, "utf8")));
  for (const [ruleId, { right, marked }] of Object.entries(result.rules)) {
    console.log(`${ruleId.padEnd(22)} ${right} of ${marked} right`);
  }
  if (run.partial) console.log("Only part of the files was used, so nothing was saved.");
  else save(result);
}

function save(result: Result): void {
  const folder = join(folders.results, result.kind);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${fileName(result)}.json`);
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`Saved ${relative(process.cwd(), file)}. Run npm run bench:table to update the README.`);
}

function fileName({
  date,
  provider,
  model,
  strategy,
}: Pick<Result, "date" | "provider" | "model" | "strategy">): string {
  const stamp = date.slice(0, 19).replaceAll(":", "-");
  const name = [stamp, provider, model, strategy.rules, ...(strategy.recheck ? ["recheck"] : [])].join("_");
  return name.replace(/[^\w.-]+/g, "-");
}

function readResults(): Result[] {
  return ["seeded", "real"].flatMap((kind) => {
    const folder = join(folders.results, kind);
    const names = readdirSync(folder).filter((name) => name.endsWith(".json"));
    return names.sort().map((name) => JSON.parse(readFileSync(join(folder, name), "utf8")) as Result);
  });
}

function claims(): void {
  const given = positionals[0];
  if (given) {
    if (!given.endsWith(".md")) throw new UsageError("Name the review file, which ends in .md");
    const written = parseClaims(readFileSync(given.replace(/\.md$/, ".key.json"), "utf8"));
    console.log(compareClaims(written, parseMarks(readFileSync(given, "utf8"))));
    return;
  }
  const cases = loadCorpus(folders.seeded);
  const hash = corpusHash(cases);
  const isCurrent = (result: Result): result is SeededResult => result.kind === "seeded" && result.corpus.hash === hash;
  const collected = collectClaims(cases, readResults().filter(isCurrent), SAMPLE_OF_UNDISPUTED_LABELS);
  const file = join(folders.review, `claims-${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}.md`);
  mkdirSync(folders.review, { recursive: true });
  writeFileSync(file, claimsDocument(collected, cases));
  writeFileSync(file.replace(/\.md$/, ".key.json"), JSON.stringify(collected, null, 2));
  const path = relative(process.cwd(), file);
  console.log(
    `${collected.length} claims in ${path}. The .key.json file next to it holds the origins: do not open it.`,
  );
  console.log(`After marking, run: npm run bench:claims -- ${path}`);
}

/** With --check it changes nothing and fails when a file is out of date. */
function table(): void {
  const results = readResults();
  const current = { corpusHash: corpusHash(loadCorpus(folders.seeded)), promptVersion: PROMPT_VERSION };
  const readme = join(root, "README.md");
  const outputs: Array<[string, string]> = [
    [readme, replaceSection(readFileSync(readme, "utf8"), readmeSection(results, current))],
    [join(bench, "RESULTS.md"), historyDocument(results)],
    [join(root, "packages/core/src/semantic/measured.ts"), measuredModule(measuredPrecision(results, current))],
  ];
  for (const [file, text] of outputs) {
    const path = relative(process.cwd(), file);
    if (!values.check) {
      writeFileSync(file, text);
      console.log(`Wrote ${path}`);
    } else if (readIfPresent(file) !== text) {
      console.error(`${path} does not match the result files. Run npm run bench:table.`);
      process.exitCode = 1;
    }
  }
}

function readIfPresent(file: string): string | null {
  try {
    return readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  } catch {
    return null;
  }
}
