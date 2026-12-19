import type { Config, Diagnostic, EntryType, Host } from "../src/index.js";
import { DEFAULT_CONFIG, lint } from "../src/index.js";

export const ROOT = "/repo";

export type Tree = Record<string, string | { link: string }>;

/**
 * In-memory file system. Keys are absolute paths, or paths below /repo.
 * A value of `{ link }` is a symlink to an absolute path.
 */
export class MemoryHost implements Host {
  readonly caseSensitive = true;
  /** Every file whose content was read. */
  readonly opened: string[] = [];
  private readonly files = new Map<string, string>();
  private readonly links = new Map<string, string>();

  constructor(tree: Tree) {
    for (const [name, value] of Object.entries(tree)) {
      const path = name.startsWith("/") ? name : `${ROOT}/${name}`;
      if (typeof value === "string") this.files.set(path, value);
      else this.links.set(path, value.link);
    }
  }

  private follow(path: string): string {
    for (const [link, target] of this.links) {
      if (path === link || path.startsWith(`${link}/`)) return this.follow(target + path.slice(link.length));
    }
    return path;
  }

  private isFolder(path: string): boolean {
    const inside = (name: string) => name.startsWith(`${path}/`);
    return path === ROOT || [...this.files.keys(), ...this.links.keys()].some(inside);
  }

  async readFile(path: string): Promise<string> {
    const real = this.follow(path);
    const text = this.files.get(real);
    if (text === undefined) throw new Error(`Cannot read ${path}`);
    this.opened.push(real);
    return text;
  }

  async readDir(path: string) {
    const folder = this.follow(path);
    const entries = new Map<string, EntryType>();
    const add = (name: string, type: EntryType) => {
      if (!name.startsWith(`${folder}/`)) return;
      const [first = "", ...rest] = name.slice(folder.length + 1).split("/");
      entries.set(first, rest.length > 0 ? "directory" : type);
    };
    for (const name of this.files.keys()) add(name, "file");
    for (const name of this.links.keys()) add(name, "symlink");
    return [...entries].map(([name, type]) => ({ name, type }));
  }

  async realPath(path: string) {
    const real = this.follow(path);
    return this.files.has(real) || this.isFolder(real) ? real : null;
  }

  async stat(path: string) {
    const real = this.follow(path);
    const text = this.files.get(real);
    if (text !== undefined) return { type: "file" as const, size: text.length };
    return this.isFolder(real) ? { type: "directory" as const, size: 0 } : null;
  }
}

export async function lintTree(tree: Tree, config: Partial<Config> = {}, paths: string[] = []) {
  const host = new MemoryHost(tree);
  const result = await lint({ host, root: ROOT, config: { ...DEFAULT_CONFIG, ...config }, paths });
  return { ...result, host };
}

/** "CLAUDE.md:3:1 broken-reference" with one-based positions, for short assertions. */
export function brief(diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.map(({ file, range, ruleId }) => `${file}:${range.line + 1}:${range.character + 1} ${ruleId}`);
}

/** The exact text a single-line diagnostic points at. */
export function textAt(text: string, { range }: Diagnostic): string {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  if (range.line !== range.endLine) return lines.slice(range.line, range.endLine + 1).join("\n");
  return (lines[range.line] ?? "").slice(range.character, range.endCharacter);
}
