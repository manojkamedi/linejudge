import { matchesPath, type Part, toTokens } from "./globs.js";
import { join } from "./paths.js";
import type { Host } from "./types.js";

export interface IgnoringRule {
  /** Workspace-relative path of the .gitignore file. */
  file: string;
  /** Counts from one. */
  line: number;
}

interface Rule {
  parts: Part[];
  isNegated: boolean;
  isForFolders: boolean;
  /** With a slash at the start or in the middle, a pattern counts from the folder of its file. Otherwise at any depth. */
  isAnchored: boolean;
  hasWildcard: boolean;
  length: number;
  line: number;
}

/** A real .gitignore has some hundred short lines. */
const MAX_FILE_BYTES = 512 * 1024;
const MAX_PATTERN_LENGTH = 1000;
const MAX_PATH_LENGTH = 4096;
/** About the number of characters that may be compared in one run, so that a stranger's files cannot hang the tool. */
const MAX_WORK = 10_000_000;

/**
 * Answers which line of a .gitignore file ignores a path, by the rules of https://git-scm.com/docs/gitignore. When an
 * answer is impossible or would take too long, the path counts as not ignored, so that a missing file stays an error.
 */
export class GitIgnore {
  private readonly rules = new Map<string, Promise<Rule[]>>();
  /** The last rule for a folder that was looked at. Many targets share their folders. */
  private readonly decided = new Map<string, IgnoringRule | null>();
  private work = 0;

  constructor(
    private readonly host: Host,
    private readonly root: string,
  ) {}

  /** `folder` is the part of `path` that exists. Both are workspace-relative and contain no symlinks. */
  async find(path: string, folder: string, isFolder: boolean): Promise<IgnoringRule | null> {
    if (path === "" || path.length > MAX_PATH_LENGTH) return null;
    const names = path.split("/");
    const existing = folder === "" ? 0 : folder.split("/").length;
    /** The file nearest to the path comes first, because it has the last word. */
    const files: Array<{ depth: number; rules: Rule[] }> = [];
    // From the top, because nothing in an ignored folder can be brought back.
    for (let depth = 0, end = 0; depth < names.length; depth++) {
      if (this.work > MAX_WORK) return null;
      if (depth <= existing) files.unshift({ depth, rules: await this.read(path.slice(0, Math.max(0, end - 1))) });
      end += (names[depth]?.length ?? 0) + 1;
      const isInFolder = isFolder || depth < names.length - 1;
      const part = path.slice(0, end - 1) + (isInFolder ? "/" : "");
      this.work += end;
      let found = this.decided.get(part);
      if (found === undefined) {
        found = this.decide(files, names.slice(0, depth + 1), isInFolder);
        this.decided.set(part, found);
      }
      if (found) return found;
    }
    return null;
  }

  private decide(
    files: ReadonlyArray<{ depth: number; rules: Rule[] }>,
    names: readonly string[],
    isFolder: boolean,
  ): IgnoringRule | null {
    for (const { depth, rules } of files) {
      const rule = this.lastMatch(rules, names.slice(depth), isFolder);
      if (rule?.isNegated) return null;
      if (rule) return { file: [...names.slice(0, depth), ".gitignore"].join("/"), line: rule.line };
    }
    return null;
  }

  private lastMatch(rules: readonly Rule[], names: readonly string[], isFolder: boolean): Rule | undefined {
    const name = names.slice(-1);
    const pathLength = names.reduce((sum, { length }) => sum + length + 1, 0);
    this.work += names.length;
    return rules.findLast((rule) => {
      const compared = rule.isAnchored ? pathLength : (name[0]?.length ?? 0);
      this.work += rule.hasWildcard ? rule.length * compared : rule.length;
      if (this.work > MAX_WORK || (rule.isForFolders && !isFolder)) return false;
      return matchesPath(rule.parts, rule.isAnchored ? names : name, true);
    });
  }

  private read(folder: string): Promise<Rule[]> {
    let rules = this.rules.get(folder);
    if (!rules) {
      rules = this.load(folder).catch(() => []);
      this.rules.set(folder, rules);
    }
    return rules;
  }

  private async load(folder: string): Promise<Rule[]> {
    const path = join(this.root, folder === "" ? ".gitignore" : `${folder}/.gitignore`);
    const real = await this.host.realPath(path);
    // Git does not follow a .gitignore that is a symlink. Here it could also lead out of the workspace.
    const fold = (text: string) => (this.host.caseSensitive ? text : text.toLowerCase());
    if (real === null || fold(real) !== fold(path)) return [];
    const info = await this.host.stat(path);
    if (info?.type !== "file" || info.size > MAX_FILE_BYTES) return [];
    const lines = (await this.host.readFile(path)).replace(/^\uFEFF/, "").split("\n");
    return lines.flatMap((text, index) => this.parse(text.replace(/\r$/, ""), index + 1) ?? []);
  }

  private parse(text: string, line: number): Rule | null {
    if (text.startsWith("#") || text.length > MAX_PATTERN_LENGTH) return null;
    const isNegated = text.startsWith("!");
    let pattern = withoutSpacesAtEnd(isNegated ? text.slice(1) : text);
    const isForFolders = pattern.endsWith("/");
    if (isForFolders) pattern = pattern.slice(0, -1);
    const isAnchored = pattern.includes("/");
    if (isAnchored) pattern = pattern.replace(/^\//, "");
    // Every bracket is looked at up to the end of the line.
    this.work += pattern.length * pattern.split("[").length;
    if (pattern === "" || this.work > MAX_WORK || hasOpenBracket(pattern)) return null;
    const names = isAnchored ? pattern.split("/") : [pattern];
    const parts = names.map((name): Part => (isAnchored && name === "**" ? name : toTokens(withClasses(name))));
    // "a/**" is everything in the folder, and not the folder itself.
    if (parts.at(-1) === "**") parts.push(toTokens("*"));
    const hasWildcard = /[*?[]/.test(pattern);
    return { parts, isNegated, isForFolders, isAnchored, hasWildcard, length: pattern.length + 1, line };
  }
}

/** Spaces at the end do not count, unless a backslash stands before them. */
function withoutSpacesAtEnd(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === " ") end--;
  let backslashes = 0;
  while (text[end - 1 - backslashes] === "\\") backslashes++;
  return text.slice(0, backslashes % 2 === 1 ? end + 1 : end);
}

/** Git never matches a pattern with a "[" that no "]" closes. */
function hasOpenBracket(pattern: string): boolean {
  return pattern.replace(/\\.|\[[!^]?\]?(?:\\.|[^\]\\])*\]/g, "").includes("[");
}

const CLASSES: Record<string, string> = {
  alnum: "A-Za-z0-9",
  alpha: "A-Za-z",
  blank: " \\t",
  digit: "0-9",
  lower: "a-z",
  punct: "!-\\/:-@\\[-`{-~",
  space: "\\s",
  upper: "A-Z",
  xdigit: "A-Fa-f0-9",
};

/** "[[:digit:]]" becomes "[0-9]". In Git, "\\d" is only the letter d. */
function withClasses(name: string): string {
  return name
    .replace(/\\(.)/g, (found, after: string) => (/[A-Za-z0-9]/.test(after) ? after : found))
    .replace(/\[:([a-z]{5,6}):\]/g, (found, id: string) => CLASSES[id] ?? found);
}
