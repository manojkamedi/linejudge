import { z } from "zod";
import { TextDocument } from "./document.js";
import { KIND_IDS } from "./kinds.js";
import { PROVIDER_IDS } from "./providers/index.js";
import { RULE_IDS } from "./rules.js";
import type { Position } from "./types.js";

export const CONFIG_FILE_NAME = "linejudge.config.json";

const globs = z.array(z.string().min(1));
const positive = z.number().int().positive();

const configSchema = z.strictObject({
  $schema: z.string().optional(),
  /** Check only files matching these globs. */
  include: globs.optional(),
  /** Skip files and folders matching these globs. */
  ignore: globs.default([]),
  /** Extra files to check, each treated as one of the known kinds. */
  customGlobs: z
    .array(z.strictObject({ glob: z.string().min(1), kind: z.enum(KIND_IDS).default("instructions") }))
    .default([]),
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
      timeoutSeconds: positive.optional(),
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

export function parseConfig(text: string, source = CONFIG_FILE_NAME): Config {
  const document = new TextDocument(text);
  let data: unknown;
  try {
    data = JSON.parse(document.text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`${source} is not valid JSON: ${reason}`, brokenAt(document, reason));
  }
  const result = configSchema.safeParse(data);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => {
    const where = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
    return `  - ${where}${issue.message}`;
  });
  throw new ConfigError(`${source} has ${problems.length} problem(s):\n${problems.join("\n")}`);
}

/** The parser names the place in most of its messages. */
function brokenAt(document: TextDocument, reason: string): Position | undefined {
  if (reason.startsWith("Unexpected end")) return document.positionAt(document.text.trimEnd().length);
  const offset = / at position (\d+)/.exec(reason)?.[1];
  return offset === undefined ? undefined : document.positionAt(Number(offset));
}
