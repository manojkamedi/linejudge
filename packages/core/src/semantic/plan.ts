import type { FoundFile } from "../discover.js";
import { TextDocument } from "../document.js";
import { estimateTokens } from "../file-rules.js";
import { CAN_HOLD_IMPORTS, checkImports } from "../import-rules.js";
import { importSyntax, mayBeSent } from "../kinds.js";
import { dirname } from "../paths.js";
import { numberLines } from "../quotes.js";
import { type Redacted, redact } from "../secrets.js";
import type { SourceFile, Workspace } from "../source.js";
import type { RuleScope, SemanticRule } from "./rules.js";

export interface PlannedFile {
  path: string;
  source: SourceFile;
  redacted: Redacted;
  /** The redacted text, which is all the model ever sees. */
  document: TextDocument;
  numberedText: string;
}

/** One request: some files, and the rules to check them against. */
export interface Unit {
  /** The file that problems with the whole request are reported on. */
  subject: string;
  rules: SemanticRule[];
  files: PlannedFile[];
}

export interface Plan {
  units: Unit[];
  /** Files that did not fit the token budget, by subject. */
  leftOut: Array<{ subject: string; paths: string[] }>;
}

export interface PlanOptions {
  workspace: Workspace;
  files: readonly FoundFile[];
  rules: readonly SemanticRule[];
  maxInputTokens: number;
  /** Ask about each rule in its own request instead of all together. */
  separateRules: boolean;
  signal?: AbortSignal | undefined;
}

export async function planUnits(options: PlanOptions): Promise<Plan> {
  const { files, rules, separateRules } = options;
  const plan: Plan = { units: [], leftOut: [] };
  const rulesFor = (scope: RuleScope) => rules.filter((rule) => rule.scope === scope);

  async function add(paths: readonly string[], scope: RuleScope): Promise<void> {
    const scoped = rulesFor(scope);
    const subject = paths[0];
    // A conflict between files needs two files, before and after the budget is applied.
    const needed = scope === "file" ? 1 : 2;
    if (scoped.length === 0 || subject === undefined || paths.length < needed) return;
    const planned = await selectFiles(options, paths);
    if (planned.leftOut.length > 0) plan.leftOut.push({ subject, paths: planned.leftOut });
    if (planned.files.length < needed) return;
    const groups = separateRules ? scoped.map((rule) => [rule]) : [scoped];
    for (const group of groups) plan.units.push({ subject, rules: group, files: planned.files });
  }

  for (const file of files) await add([file.path], "file");

  if (rulesFor("load-set").length > 0) {
    for (const set of await loadSets(options, replacedInOneTool)) await add(set.paths, "load-set");
  }
  if (rulesFor("workspace").length === 0) return plan;
  const sets = await loadSets(options, replacedAmongTools);
  const top = sets.filter((set) => set.folder === "");
  const everything = [...new Set(top.flatMap((set) => set.paths))];
  // When one tool already loads all of these files, their conflicts are not drift.
  const isOneSet = top.some((set) => set.paths.length === everything.length);
  if (new Set(top.map((set) => set.tool)).size > 1 && !isOneSet) await add(everything, "workspace");
  return plan;
}

interface LoadSet {
  tool: string;
  folder: string;
  /** Nearest first: the folder's own files, what they import, then parent folders. */
  paths: string[];
}

/** `replacement` names the file that is read in place of the given one, if it is there. */
async function loadSets(
  { workspace, files, signal }: PlanOptions,
  replacement: (path: string) => string,
): Promise<LoadSet[]> {
  // Codex skips an empty file and reads the next one.
  const hasText = await Promise.all(files.map(async ({ path }) => !isEmpty(await workspace.read(path))));
  const present = new Set(files.filter((_, index) => hasText[index]).map((file) => file.path));
  const isReplaced = (path: string) => replacement(path) !== path && present.has(replacement(path));
  const loaded = files.filter(({ path, kind }) => kind.loadsTogether && !isReplaced(path));
  const groups = new Map<string, { tool: string; folder: string }>();
  for (const { path, kind } of loaded) {
    const folder = scopeFolder(path);
    groups.set(`${kind.tool}:${folder}`, { tool: kind.tool, folder });
  }

  const withImports = async (file: FoundFile) => {
    const syntax = importSyntax(file.kind, file.path);
    if (!syntax) return [file.path];
    const { loaded: imported } = await checkImports(workspace, file.path, syntax, signal);
    return [file.path, ...imported.filter((path) => path !== file.path && CAN_HOLD_IMPORTS.test(path))];
  };

  const sets: LoadSet[] = [];
  for (const { tool, folder } of groups.values()) {
    const members = loaded
      .filter((file) => file.kind.tool === tool && isInside(folder, scopeFolder(file.path)))
      .sort((a, b) => scopeFolder(b.path).length - scopeFolder(a.path).length);
    const paths: string[] = [];
    for (const member of members) paths.push(...(await withImports(member)));
    sets.push({ tool, folder, paths: [...new Set(paths)] });
  }
  return sets;
}

const isEmpty = (source: SourceFile) => source.document.text.trim() === "";

/** Devin Desktop prefers its new folder to the old one. */
const inNewFolder = (path: string) => path.replace(/(^|\/)\.windsurf\/global_rules\.md$/, "$1.devin/global_rules.md");

/** Codex reads at most one file per folder, and prefers the override. */
const replacedInOneTool = (path: string) => inNewFolder(path).replace(/(^|\/)AGENTS\.md$/, "$1AGENTS.override.md");

/** Other tools do not know the override and read AGENTS.md, so that one is compared with their files. */
const replacedAmongTools = (path: string) => inNewFolder(path).replace(/(^|\/)AGENTS\.override\.md$/, "$1AGENTS.md");

/** The folder a file applies to: "pkg" for both pkg/CLAUDE.md and pkg/.claude/rules/a.md. */
function scopeFolder(path: string): string {
  const hidden = /(?:^|\/)\.(?:claude|cursor|devin|windsurf|github)\//.exec(path);
  return hidden ? path.slice(0, hidden.index) : dirname(path);
}

function isInside(folder: string, parent: string): boolean {
  return parent === "" || folder === parent || folder.startsWith(`${parent}/`);
}

/** Reads and redacts the files in priority order, as many as the budget allows. */
async function selectFiles({ workspace, maxInputTokens }: PlanOptions, paths: readonly string[]) {
  const files: PlannedFile[] = [];
  const leftOut: string[] = [];
  let tokens = 0;
  for (const path of paths) {
    // The offline check has already named the files that cannot be read.
    const source = await workspace.read(path).catch(() => null);
    if (!source || isEmpty(source) || !mayBeSent(source)) continue;
    const redacted = redact(source.document.text);
    const numberedText = numberLines(redacted.text);
    const size = estimateTokens(numberedText);
    if (tokens + size > maxInputTokens) {
      leftOut.push(path);
      continue;
    }
    tokens += size;
    files.push({ path, source, redacted, document: new TextDocument(redacted.text), numberedText });
  }
  return { files, leftOut };
}
