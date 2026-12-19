import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type EvaluationProvider, InvalidOutputError, ProviderError } from "linejudge-core";
import { z } from "zod";

/** Runs the program with the text on standard input and returns what it printed. */
export type RunProgram = (args: string[], input: string, signal: AbortSignal) => Promise<string>;

interface Options {
  /** The full model name. Short names such as "haiku" change their meaning over time. */
  model: string;
  timeoutMs: number;
  run?: RunProgram;
}

/** Each request is a separate program of a few hundred megabytes. */
const PARALLEL_PROGRAMS = 2;

const reply = z.looseObject({
  is_error: z.boolean().optional(),
  result: z.string().nullish(),
  stop_reason: z.string().nullish(),
  structured_output: z.unknown().optional(),
  modelUsage: z
    .record(
      z.string(),
      z.looseObject({
        inputTokens: z.number(),
        outputTokens: z.number(),
        cacheReadInputTokens: z.number().default(0),
        cacheCreationInputTokens: z.number().default(0),
      }),
    )
    .default({}),
});

/**
 * Asks a model through Claude Code, for people who have a Claude subscription
 * and no API key. Every request is a new program in an empty folder, without
 * tools, settings or memory, so it knows nothing but the prompt. Claude Code adds
 * some text of its own, so the results are kept apart from those of the API.
 */
export function claudeCodeProvider({ model, timeoutMs, run = runClaude }: Options): EvaluationProvider {
  const name = `Claude Code (${model})`;
  const slots = limit(PARALLEL_PROGRAMS);
  return {
    id: "claude-code",
    model,
    host: "Anthropic, through Claude Code and your subscription",
    fingerprint: JSON.stringify({ provider: "claude-code", model }),
    evaluate: ({ system, user, schema, signal }) =>
      slots(async () => {
        const timeout = AbortSignal.timeout(timeoutMs);
        const args = [
          ...["--print", "--model", model, "--output-format", "json"],
          ...["--system-prompt", system, "--json-schema", JSON.stringify(schema)],
          ...["--tools", "", "--setting-sources", "", "--strict-mcp-config"],
          ...["--disable-slash-commands", "--no-session-persistence"],
        ];
        let output: string;
        try {
          output = await run(args, user, signal ? AbortSignal.any([signal, timeout]) : timeout);
        } catch (error) {
          signal?.throwIfAborted();
          if (timeout.aborted) throw new ProviderError(`${name} did not answer within ${timeoutMs / 1000} seconds.`);
          throw new ProviderError(`${name} could not be started: ${error instanceof Error ? error.message : error}`);
        }
        return readReply(output, name, model);
      }),
  };
}

function readReply(output: string, name: string, model: string) {
  let body: unknown;
  try {
    body = JSON.parse(output);
  } catch {
    throw new ProviderError(`${name} did not print a result. Start "claude" once to check that you are signed in.`);
  }
  // With some settings the result is the last entry of a list.
  const parsed = reply.safeParse(Array.isArray(body) ? body.at(-1) : body);
  if (!parsed.success) throw new ProviderError(`${name} printed a result in an unexpected format.`);
  const { is_error: failed, result, stop_reason: stop, structured_output: json, modelUsage } = parsed.data;
  if (failed) throw new ProviderError(`${name} reported: ${(result ?? "no reason").slice(0, 300)}`);
  if (stop === "refusal") throw new ProviderError(`${name} declined to evaluate this text.`);

  const answeredBy = Object.keys(modelUsage);
  if (answeredBy.length !== 1 || answeredBy[0] !== model) {
    // A result has to belong to exactly one model.
    throw new ProviderError(`${name} answered with ${answeredBy.join(", ") || "an unknown model"}. Use the full name.`);
  }
  const used = modelUsage[model];
  const usage = {
    inputTokens: (used?.inputTokens ?? 0) + (used?.cacheReadInputTokens ?? 0) + (used?.cacheCreationInputTokens ?? 0),
    outputTokens: used?.outputTokens ?? 0,
  };
  if (json === undefined || json === null) throw new InvalidOutputError("The answer held no JSON.", usage);
  return { json, usage };
}

/** Lets only a few tasks run at the same time, in the order they arrive. */
export function limit(slots: number): <T>(task: () => Promise<T>) => Promise<T> {
  let free = slots;
  const waiting: Array<() => void> = [];
  return async (task) => {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

let emptyFolder: string | undefined;

const runClaude: RunProgram = (args, input, signal) => {
  emptyFolder ??= mkdtempSync(join(tmpdir(), "linejudge-claude-"));
  // With a key in the environment Claude Code would bill the API instead of the subscription.
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, ...env } = process.env;
  return new Promise((resolve, reject) => {
    const child = spawn(findClaude(), args, { cwd: emptyFolder, env, signal, windowsHide: true });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (text) => {
      output += text;
    });
    child.on("error", reject);
    child.on("close", () => resolve(output));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
};

/** LINEJUDGE_CLAUDE_PATH, then the program inside the VS Code extension, then "claude" on the PATH. */
function findClaude(): string {
  if (process.env.LINEJUDGE_CLAUDE_PATH) return process.env.LINEJUDGE_CLAUDE_PATH;
  const extensions = join(homedir(), ".vscode", "extensions");
  const program = process.platform === "win32" ? "claude.exe" : "claude";
  try {
    const versions = readdirSync(extensions).filter((name) => name.startsWith("anthropic.claude-code-"));
    const newest = versions.sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1);
    if (newest) return join(extensions, newest, "resources", "native-binary", program);
  } catch {
    // No VS Code here.
  }
  return "claude";
}
