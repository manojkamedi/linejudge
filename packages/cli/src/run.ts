import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  CONFIG_FILE_NAME,
  type Config,
  ConfigError,
  createFileCache,
  createNodeHost,
  createProvider,
  DEFAULT_CONFIG,
  defaultCacheFolder,
  type HttpFetch,
  type LintResult,
  lint,
  PathError,
  PROVIDER_IDS,
  PROVIDERS,
  ProviderError,
  parseConfig,
  type SemanticOptions,
  type Severity,
} from "linejudge-core";
import packageJson from "../package.json" with { type: "json" };
import { formatJson } from "./format-json.js";
import { formatPretty } from "./format-pretty.js";
import { formatSarif } from "./format-sarif.js";

export interface Io {
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  color: boolean;
  stdout: (text: string) => unknown;
  stderr: (text: string) => unknown;
  /** Replaces the network in tests. */
  fetch?: HttpFetch;
}

export const EXIT = { clean: 0, findings: 1, usage: 2 } as const;

const HELP = `Usage: linejudge [paths] [options]

Checks the instruction files that AI coding agents read: CLAUDE.md, AGENTS.md,
Cursor rules, Copilot instructions and similar. Without paths it checks every
supported file below the current folder. It never changes a file.

Options:
  --format <pretty|json|sarif>     Output format (default: pretty)
  --fail-on <error|warning|info>   Lowest severity that fails the run (default: error)
  --semantic                       Also ask a language model (see below)
  --provider <name>                ${PROVIDER_IDS.join(", ")}
  --model <name>                   The model to ask, as the provider names it
  --no-cache                       Ask again even when nothing has changed
  --help                           Show this help
  --version                        Show the version

--semantic sends the text of your instruction files to the provider you choose.
Credentials are replaced first. The key comes from ANTHROPIC_API_KEY,
OPENAI_API_KEY, OPENROUTER_API_KEY or GEMINI_API_KEY. For another server with an
OpenAI-style API use --provider custom with LINEJUDGE_BASE_URL and, if it needs
one, LINEJUDGE_API_KEY.

Configuration is read from ${CONFIG_FILE_NAME} in the current folder.

Exit codes: 0 nothing at the --fail-on level, 1 something was found, 2 wrong
usage, wrong configuration or a provider error.
`;

const FORMATS = ["pretty", "json", "sarif"] as const;
const SEVERITIES = ["info", "warning", "error"] as const satisfies readonly Severity[];

class UsageError extends Error {
  override name = "UsageError";
}

export async function run(args: string[], io: Io): Promise<number> {
  try {
    const options = readOptions(args);
    if (options.help) {
      io.stdout(HELP);
      return EXIT.clean;
    }
    if (options.version) {
      io.stdout(`${packageJson.version}\n`);
      return EXIT.clean;
    }
    const config = await readConfig(io.cwd);
    const result = await lint({
      host: createNodeHost(),
      root: io.cwd,
      config,
      paths: options.paths.map((path) => resolve(io.cwd, path)),
      ...(options.semantic && { semantic: semanticOptions(options, config, io) }),
    });
    io.stdout(format(result, options.format, io.color));
    for (const { path, reason } of result.skipped) io.stderr(`Not checked: ${path} (${reason})\n`);
    if (result.semantic) io.stderr(semanticSummary(result.semantic));
    const threshold = SEVERITIES.indexOf(options.failOn);
    const failed = result.diagnostics.some(
      (found) => found.verified !== false && SEVERITIES.indexOf(found.severity) >= threshold,
    );
    return failed ? EXIT.findings : EXIT.clean;
  } catch (error) {
    const expected = [UsageError, ConfigError, PathError, ProviderError].some((kind) => error instanceof kind);
    const detail = error instanceof Error ? error.message : String(error);
    io.stderr(expected ? `${detail}\n` : `linejudge stopped unexpectedly: ${detail}\n`);
    if (error instanceof UsageError) io.stderr("Run linejudge --help to see the options.\n");
    return EXIT.usage;
  }
}

type Options = ReturnType<typeof readOptions>;

function semanticOptions(options: Options, config: Config, io: Io): SemanticOptions {
  const settings = config.semantic;
  const provider = options.provider ?? settings.provider;
  const model = options.model ?? settings.model;
  if (!provider) throw new UsageError(`--semantic needs a provider: --provider ${PROVIDER_IDS.join("|")}`);
  if (!model) throw new UsageError("--semantic needs a model: --model <name>");
  return {
    provider: createProvider({
      provider,
      model,
      apiKey: io.env[PROVIDERS[provider].keyVariable],
      // Only from the environment. A repository's own configuration must not decide where a key is sent.
      baseUrl: provider === "custom" ? io.env.LINEJUDGE_BASE_URL : undefined,
      temperature: settings.temperature,
      timeoutMs: settings.timeoutSeconds && settings.timeoutSeconds * 1000,
      fetch: io.fetch,
    }),
    cache: options.cache ? createFileCache(defaultCacheFolder(io.env)) : undefined,
    beforeSend(plan) {
      const tokens = plan.estimatedInputTokens.toLocaleString("en-US");
      const what = `${plan.files.length} file(s) to ${plan.host} (${plan.model})`;
      io.stderr(`Sending ${what}: ${plan.requests} request(s), about ${tokens} input tokens.\n`);
      return true;
    },
  };
}

function semanticSummary({ requests, cached, usage }: NonNullable<LintResult["semantic"]>): string {
  const [input, output] = [usage.inputTokens, usage.outputTokens].map((count) => count.toLocaleString("en-US"));
  return `Model check: ${requests} request(s), ${cached} answer(s) from the cache, ${input} input and ${output} output tokens.\n`;
}

function readOptions(args: string[]) {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(args);
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  return {
    help: values.help,
    version: values.version,
    paths: positionals,
    semantic: values.semantic,
    provider: values.provider === undefined ? undefined : oneOf("--provider", values.provider, PROVIDER_IDS),
    model: values.model,
    cache: !values["no-cache"],
    format: oneOf("--format", values.format, FORMATS),
    failOn: oneOf("--fail-on", values["fail-on"], SEVERITIES),
  };
}

function parse(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      format: { type: "string", default: "pretty" },
      "fail-on": { type: "string", default: "error" },
      semantic: { type: "boolean", default: false },
      provider: { type: "string" },
      model: { type: "string" },
      "no-cache": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });
}

function oneOf<T extends string>(option: string, value: string, allowed: readonly T[]): T {
  const match = allowed.find((candidate) => candidate === value);
  if (match === undefined) throw new UsageError(`${option} must be one of ${allowed.join(", ")}, not "${value}"`);
  return match;
}

async function readConfig(folder: string): Promise<Config> {
  let text: string;
  try {
    text = await readFile(join(folder, CONFIG_FILE_NAME), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return DEFAULT_CONFIG;
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`${CONFIG_FILE_NAME} could not be read: ${detail}`);
  }
  return parseConfig(text);
}

function format(result: LintResult, name: (typeof FORMATS)[number], color: boolean): string {
  if (name === "json") return formatJson(result);
  if (name === "sarif") return formatSarif(result, packageJson.version);
  return formatPretty(result, color);
}
