import { z } from "zod";
import { TextDocument } from "./document.js";
import { expandBraces } from "./globs.js";
import { KIND_IDS } from "./kinds.js";
import { join, relativeInside, toPosix } from "./paths.js";
import { PROVIDER_IDS } from "./providers/index.js";
import { RULE_IDS } from "./rules.js";
import type { Host, Position } from "./types.js";

export const CONFIG_FILE_NAME = "linejudge.config.json";

/**
 * The configuration can belong to a stranger. No real pattern comes close to these limits.
 */
const glob = z
  .string()
  .min(1)
  .refine((pattern) => !/[()]/.test(pattern), { error: "may not use parentheses" })
  // In a regular expression it means "one or more" there. In a pattern it would silently never match.
  .refine((pattern) => !/[\]}]\+/.test(pattern), { error: 'may not use "+" after "]" or "}"' })
  .refine(
    (pattern) =>
      pattern.length <= 200 &&
      pattern.split("**").length - 1 <= 4 &&
      pattern.split("{").length - 1 <= 4 &&
      expandBraces(pattern) !== null &&
      pattern.split("/").every((part) => part === "**" || part.split("*").length - 1 <= 3),
    { error: "has too many wildcards" },
  );
const globs = z.array(glob);
const positive = z.number().int().positive();

const configSchema = z.strictObject({
  $schema: z.string().optional(),
  /** Check only files matching these globs. */
  include: globs.optional(),
  /** Skip files and folders matching these globs. */
  ignore: globs.default([]),
  /** Extra files to check, each treated as one of the known kinds. */
  customGlobs: z.array(z.strictObject({ glob, kind: z.enum(KIND_IDS).default("instructions") })).default([]),
  rules: z.partialRecord(z.enum(RULE_IDS), z.enum(["error", "warning", "info", "off"])).default({}),
  /** Size limits by kind. These replace the built-in limits of that kind. */
  limits: z
    .partialRecord(
      z.enum(KIND_IDS),
      z.strictObject({ maxLines: positive.optional(), maxTokens: positive.optional(), maxBytes: positive.optional() }),
    )
    .default({}),
  /** The model check. Server addresses and keys come from the environment, never from this file. */
  semantic: z
    .strictObject({
      provider: z.enum(PROVIDER_IDS).optional(),
      model: z.string().min(1).optional(),
      // Node ends a request by itself when no answer has started after five minutes.
      timeoutSeconds: positive.max(300, { error: "must be at most 300" }).optional(),
      temperature: z.number().min(0).max(2).optional(),
      maxInputTokens: positive.optional(),
    })
    .default({}),
  /** Your own model rules, described in plain words. */
  customDiagnostics: z
    .array(
      z.strictObject({
        name: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
          error: "may only use lowercase letters, numbers and single hyphens",
        }),
        description: z.string().min(1),
        severity: z.enum(["error", "warning", "info"]).default("warning"),
      }),
    )
    .default([])
    .refine((rules) => new Set(rules.map((rule) => rule.name)).size === rules.length, {
      error: "two rules have the same name",
    }),
});

export type Config = z.infer<typeof configSchema>;

export const DEFAULT_CONFIG: Config = configSchema.parse({});

export class ConfigError extends Error {
  override name = "ConfigError";

  constructor(
    message: string,
    /** Where the file stops being valid JSON, if the parser says so. */
    readonly position?: Position,
  ) {
    super(message);
  }
}

/** Reads the configuration of a folder. Throws a ConfigError when it has a mistake. */
export async function loadConfig(host: Host, folder: string): Promise<Config> {
  const root = await host.realPath(toPosix(folder));
  const real = root && (await host.realPath(join(root, CONFIG_FILE_NAME)));
  if (!root || !real) return DEFAULT_CONFIG;
  // An error message quotes the start of the file, so a link must not lead to somebody's private one.
  if (relativeInside(root, real, host.caseSensitive) === null) {
    throw new ConfigError(`${CONFIG_FILE_NAME} is a symlink to a path outside this folder, so it was not read`);
  }
  if ((await host.stat(real))?.type !== "file") throw new ConfigError(`${CONFIG_FILE_NAME} is not a file`);
  let text: string;
  try {
    text = await host.readFile(real);
  } catch (error) {
    throw new ConfigError(`${CONFIG_FILE_NAME} could not be read: ${error instanceof Error ? error.message : error}`);
  }
  return parseConfig(text);
}

/** Names in the file are untrusted, and control characters could drive a terminal. */
const printable = (text: string) => text.replace(/\p{Cc}/gu, " ");

export function parseConfig(text: string, source = CONFIG_FILE_NAME): Config {
  const document = new TextDocument(text);
  let data: unknown;
  try {
    data = JSON.parse(document.text);
  } catch (error) {
    const reason = printable(error instanceof Error ? error.message : String(error));
    throw new ConfigError(`${source} is not valid JSON: ${reason}`, brokenAt(document, reason));
  }
  const result = configSchema.safeParse(data);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => {
    const where = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
    return printable(`  - ${where}${issue.message}`);
  });
  throw new ConfigError(`${source} has ${problems.length} problem(s):\n${problems.join("\n")}`);
}

/** The parser names the place in most of its messages. */
function brokenAt(document: TextDocument, reason: string): Position | undefined {
  if (reason.startsWith("Unexpected end")) return document.positionAt(document.text.trimEnd().length);
  const offset = / at position (\d+)/.exec(reason)?.[1];
  return offset === undefined ? undefined : document.positionAt(Number(offset));
}
