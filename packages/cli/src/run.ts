import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  CONFIG_FILE_NAME,
  type Config,
  ConfigError,
  createNodeHost,
  DEFAULT_CONFIG,
  type LintResult,
  lint,
  PathError,
  parseConfig,
  type Severity,
} from "linejudge-core";
import packageJson from "../package.json" with { type: "json" };
import { formatJson } from "./format-json.js";
import { formatPretty } from "./format-pretty.js";
import { formatSarif } from "./format-sarif.js";

export interface Io {
  cwd: string;
  color: boolean;
  stdout: (text: string) => unknown;
  stderr: (text: string) => unknown;
}

export const EXIT = { clean: 0, findings: 1, usage: 2 } as const;

const HELP = `Usage: linejudge [paths] [options]

Checks the instruction files that AI coding agents read: CLAUDE.md, AGENTS.md,
Cursor rules, Copilot instructions and similar. Without paths it checks every
supported file below the current folder. It never changes a file.

Options:
  --format <pretty|json|sarif>     Output format (default: pretty)
  --fail-on <error|warning|info>   Lowest severity that fails the run (default: error)
  --help                           Show this help
  --version                        Show the version

Configuration is read from ${CONFIG_FILE_NAME} in the current folder.

Exit codes: 0 nothing at the --fail-on level, 1 something was found, 2 wrong
usage or configuration.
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
    const result = await lint({
      host: createNodeHost(),
      root: io.cwd,
      config: await readConfig(io.cwd),
      paths: options.paths.map((path) => resolve(io.cwd, path)),
    });
    io.stdout(format(result, options.format, io.color));
    for (const { path, reason } of result.skipped) io.stderr(`Not checked: ${path} (${reason})\n`);
    const threshold = SEVERITIES.indexOf(options.failOn);
    const failed = result.diagnostics.some((found) => SEVERITIES.indexOf(found.severity) >= threshold);
    return failed ? EXIT.findings : EXIT.clean;
  } catch (error) {
    const expected = error instanceof UsageError || error instanceof ConfigError || error instanceof PathError;
    const detail = error instanceof Error ? error.message : String(error);
    io.stderr(expected ? `${detail}\n` : `linejudge stopped unexpectedly: ${detail}\n`);
    if (error instanceof UsageError) io.stderr("Run linejudge --help to see the options.\n");
    return EXIT.usage;
  }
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
