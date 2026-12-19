import picomatch from "picomatch";
import { z } from "zod";
import type { FrontmatterRules } from "./frontmatter.js";

export interface ImportSyntax {
  /** The tool that expands "@path" imports in this kind of file. */
  tool: string;
  /** How many imports deep the tool follows. */
  maxDepth: number;
  /** The only file name of this kind in which the tool expands imports. */
  onlyIn?: string;
}

export interface SizeLimits {
  maxLines?: number | undefined;
  maxTokens?: number | undefined;
  maxBytes?: number | undefined;
}

export interface FileKind {
  id: string;
  label: string;
  /** Files with the same tool are read by the same agent. */
  tool: string;
  /** True when the tool loads the file by itself, false when a user or the agent picks it. */
  loadsTogether: boolean;
  patterns: readonly string[];
  frontmatter?: FrontmatterRules & { required?: boolean };
  imports?: ImportSyntax;
  /** Only limits that a tool documents. `reason` is shown to the user. */
  limits?: SizeLimits & { reason: string };
}

// --- Frontmatter fields. Unknown fields are never reported: tools add them often. ---

function message(expected: string) {
  return (issue: { input?: unknown }) => (issue.input === undefined ? "is required" : `must be ${expected}`);
}

const text = z.string({ error: message("text") });
const filledText = text.trim().min(1, { error: "must not be empty" });
const flag = z.boolean({ error: message("true or false") });
/** Claude Code also accepts these spellings in any letter case, which YAML 1.2 reads as text or numbers. */
const looseFlag = z.union([z.boolean(), z.string().regex(/^(?:yes|no|on|off)$/i), z.literal(0), z.literal(1)], {
  error: message("true or false"),
});
/** Claude Code turns a bare number such as "name: 3000" into text. */
const looseText = z.union([z.string(), z.number()], { error: message("text") });
const textOrList = z.union([z.string(), z.array(z.string())], { error: message("text or a list of text") });

const fields = (shape: z.ZodRawShape) => z.looseObject(shape);

const claudeSkillFields = {
  description: looseText.optional(),
  when_to_use: text.optional(),
  "disable-model-invocation": looseFlag.optional(),
  "user-invocable": looseFlag.optional(),
  "allowed-tools": textOrList.optional(),
  "disallowed-tools": textOrList.optional(),
  model: text.optional(),
};

const UNQUOTED_GLOBS = ["globs", "applyTo"];
/** Claude Code and VS Code read "description: Use it for: x" and "argument-hint: [a] [b]" as plain text. */
const isLenient = true;

// --- Tool behaviour. Sources and check dates are listed in docs/SOURCES.md. ---

const CLAUDE_IMPORTS: ImportSyntax = { tool: "Claude Code", maxDepth: 4 };
const GEMINI_IMPORTS: ImportSyntax = { tool: "Gemini CLI", maxDepth: 5 };
const SKILL_LIMITS = { maxLines: 500, reason: "The Agent Skills specification recommends under 500 lines" };

/** Every supported file. The first kind whose pattern matches wins. */
export const FILE_KINDS: readonly FileKind[] = [
  {
    id: "claude-memory",
    tool: "claude",
    loadsTogether: true,
    label: "Claude Code instructions",
    patterns: ["**/CLAUDE.md", "**/CLAUDE.local.md"],
    imports: CLAUDE_IMPORTS,
    limits: { maxLines: 200, reason: "Claude Code's documentation recommends under 200 lines" },
  },
  {
    id: "claude-skill",
    tool: "claude",
    loadsTogether: false,
    label: "Claude Code skill",
    patterns: ["**/.claude/skills/**/SKILL.md"],
    frontmatter: { isLenient, schema: fields({ name: looseText.optional(), ...claudeSkillFields }) },
    limits: SKILL_LIMITS,
  },
  {
    id: "claude-rule",
    tool: "claude",
    loadsTogether: true,
    label: "Claude Code rule",
    patterns: ["**/.claude/rules/**/*.md"],
    frontmatter: { isLenient, schema: fields({ paths: textOrList.optional() }) },
    imports: CLAUDE_IMPORTS,
  },
  {
    id: "claude-agent",
    tool: "claude",
    loadsTogether: false,
    label: "Claude Code subagent",
    patterns: ["**/.claude/agents/**/*.md"],
    frontmatter: {
      isLenient,
      // Without a name, Claude Code takes the file for a note beside the subagents.
      onlyWith: "name",
      schema: fields({
        name: filledText.max(256, { error: "must be at most 256 characters" }),
        description: filledText,
        tools: textOrList.optional(),
        disallowedTools: textOrList.optional(),
        model: text.optional(),
      }),
    },
  },
  {
    id: "claude-command",
    tool: "claude",
    loadsTogether: false,
    label: "Claude Code command",
    patterns: ["**/.claude/commands/**/*.md"],
    frontmatter: { isLenient, schema: fields(claudeSkillFields) },
  },
  {
    id: "skill",
    tool: "skills",
    loadsTogether: false,
    label: "Agent skill",
    patterns: ["**/SKILL.md"],
    frontmatter: {
      required: true,
      schema: fields({
        name: text
          .max(64, { error: "must be at most 64 characters" })
          .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { error: "may only use lowercase letters, numbers and single hyphens" }),
        description: filledText.max(1024, { error: "must be at most 1024 characters" }),
      }),
    },
    limits: SKILL_LIMITS,
  },
  {
    id: "cursor-rule",
    tool: "cursor",
    loadsTogether: true,
    label: "Cursor rule",
    patterns: ["**/.cursor/rules/**/*.mdc"],
    frontmatter: {
      schema: fields({
        description: text.nullish(),
        globs: textOrList.nullish(),
        alwaysApply: flag.nullish(),
      }),
      unquotedGlobKeys: UNQUOTED_GLOBS,
    },
    limits: { maxLines: 500, reason: "Cursor's documentation recommends under 500 lines" },
  },
  {
    id: "cursor-legacy",
    tool: "cursor",
    loadsTogether: true,
    label: "Cursor rules (legacy file)",
    patterns: ["**/.cursorrules"],
  },
  {
    id: "devin-rule",
    tool: "devin",
    loadsTogether: true,
    label: "Devin Desktop (Windsurf) rule",
    patterns: ["**/.devin/rules/**/*.md", "**/.windsurf/rules/**/*.md"],
    frontmatter: {
      schema: fields({
        trigger: z
          .enum(["always_on", "glob", "model_decision", "manual"], {
            error: message("one of always_on, glob, model_decision or manual"),
          })
          .optional(),
        description: text.nullish(),
        globs: textOrList.nullish(),
      }),
      unquotedGlobKeys: UNQUOTED_GLOBS,
    },
  },
  {
    id: "devin-global",
    tool: "devin",
    loadsTogether: true,
    label: "Devin Desktop (Windsurf) rules file",
    patterns: ["**/.windsurfrules", "**/.devin/global_rules.md", "**/.windsurf/global_rules.md"],
  },
  {
    id: "copilot-instructions",
    tool: "copilot",
    loadsTogether: true,
    label: "Copilot instructions",
    patterns: ["**/.github/copilot-instructions.md"],
  },
  {
    id: "vscode-instructions",
    tool: "copilot",
    loadsTogether: true,
    label: "Copilot scoped instructions",
    patterns: ["**/*.instructions.md"],
    frontmatter: {
      isLenient,
      schema: fields({ name: text.optional(), description: text.optional(), applyTo: text.optional() }),
      unquotedGlobKeys: UNQUOTED_GLOBS,
    },
  },
  {
    id: "vscode-prompt",
    tool: "copilot",
    loadsTogether: false,
    label: "Copilot prompt",
    patterns: ["**/*.prompt.md"],
    frontmatter: {
      isLenient,
      schema: fields({ name: text.optional(), description: text.optional(), agent: text.optional() }),
    },
  },
  {
    id: "vscode-agent",
    tool: "copilot",
    loadsTogether: false,
    label: "Copilot custom agent",
    patterns: ["**/*.agent.md", "**/.github/agents/*.md"],
    frontmatter: {
      isLenient,
      schema: fields({
        name: text.optional(),
        description: text.optional(),
        tools: textOrList.optional(),
        model: textOrList.optional(),
        agents: z.array(z.string(), { error: message("a list of text") }).optional(),
        "user-invocable": flag.optional(),
        "disable-model-invocation": flag.optional(),
      }),
    },
  },
  {
    id: "agents-md",
    tool: "agents",
    loadsTogether: true,
    label: "Shared agent instructions",
    patterns: ["**/AGENTS.md", "**/AGENTS.override.md", "**/AGENTS.local.md", "**/AGENT.md"],
    // Claude Code does not read the other three, and the tools that do have no imports.
    imports: { ...CLAUDE_IMPORTS, onlyIn: "AGENTS.md" },
    limits: { maxBytes: 32 * 1024, reason: "Codex stops reading project instructions at 32 KiB by default" },
  },
  {
    id: "gemini-md",
    tool: "gemini",
    loadsTogether: true,
    label: "Gemini CLI instructions",
    patterns: ["**/GEMINI.md"],
    imports: GEMINI_IMPORTS,
  },
];

/** For user-defined globs and files named on the command line. */
export const PLAIN_KIND: FileKind = {
  id: "instructions",
  tool: "other",
  loadsTogether: false,
  label: "Instructions",
  patterns: [],
};

export const KIND_IDS: readonly string[] = [...FILE_KINDS.map((kind) => kind.id), PLAIN_KIND.id];

export function kindById(id: string): FileKind | undefined {
  return id === PLAIN_KIND.id ? PLAIN_KIND : FILE_KINDS.find((kind) => kind.id === id);
}

export type Matcher = (path: string) => boolean;

const TEXT_FILE = /\.(?:md|mdx|mdc|markdown|txt)$/i;

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Files that usually hold keys and passwords. */
const SECRET_NAME =
  /^(?:id_(?:rsa|dsa|ecdsa|ed25519)|(?:credentials?|secrets?)(?:\..*)?)$|\.(?:pem|key|p12|pfx|jks|keystore|kdbx|tfvars|tfstate)$/i;

/**
 * A file that the user named may have any ending. But a link with a harmless name can lead to a file such as .env, and
 * a pattern in a stranger's configuration can name one. So some stay here: links to another name, everything hidden,
 * and files that usually hold secrets.
 */
export function mayBeSent({ path, realPath }: { path: string; realPath: string }): boolean {
  const name = baseName(realPath);
  if (TEXT_FILE.test(name) || builtInKind(realPath) !== undefined) return true;
  const isHidden = realPath.split("/").some((part) => part.startsWith("."));
  return name === baseName(path) && !isHidden && !SECRET_NAME.test(name);
}

/** The import rules for one file, or undefined when its tool expands none in it. */
export function importSyntax({ imports }: FileKind, path: string): ImportSyntax | undefined {
  const isRead = !imports?.onlyIn || baseName(path) === imports.onlyIn;
  return isRead ? imports : undefined;
}

const KIND_MATCHERS = FILE_KINDS.map((kind) => ({
  kind,
  matches: picomatch([...kind.patterns], { dot: true }) as Matcher,
}));

export function builtInKind(path: string): FileKind | undefined {
  return KIND_MATCHERS.find((entry) => entry.matches(path))?.kind;
}
