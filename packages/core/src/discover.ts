import type { Config } from "./config.js";
import { compileGlob } from "./globs.js";
import { builtInKind, type FileKind, kindById, type Matcher, PLAIN_KIND } from "./kinds.js";
import { join, relativeInside } from "./paths.js";
import type { Host } from "./types.js";

const SKIPPED_FOLDERS = new Set(["node_modules", ".git", "dist", "build", "out", ".venv"]);

/** Never scanned, whatever the configuration says. Claude Code keeps copies of other branches in its worktrees. */
function isSkippedFolder(path: string): boolean {
  return SKIPPED_FOLDERS.has(path.slice(path.lastIndexOf("/") + 1)) || /(?:^|\/)\.claude\/worktrees$/.test(path);
}

export interface FoundFile {
  /** Workspace-relative path. */
  path: string;
  kind: FileKind;
  /** Workspace-relative path after resolving symlinks. */
  realPath: string;
}

export interface SkippedPath {
  path: string;
  reason: string;
  /** Set when this is an instruction file that exists and could not be checked. */
  kind?: string;
}

export interface Discovery {
  files: FoundFile[];
  /** Instruction files, and folders for them, that are symlinks to somewhere outside the workspace. */
  outside: Array<{ path: string; isFolder: boolean }>;
  skipped: SkippedPath[];
}

export class PathError extends Error {
  override name = "PathError";
}

/** In these lists, wildcards also match hidden files and folders. */
function anyOf(globs: readonly string[]): Matcher {
  const matchers = globs.map((glob) => compileGlob(glob, true));
  return (path) => matchers.some((matches) => matches(path));
}

function kindFinder(config: Config): (path: string) => FileKind | undefined {
  const custom = config.customGlobs.map((entry) => ({
    // A pattern such as "**/*" must not pick up .env. One that names a hidden file or folder still finds it.
    matches: compileGlob(entry.glob, false),
    kind: kindById(entry.kind) ?? PLAIN_KIND,
  }));
  return (path) => custom.find((entry) => entry.matches(path))?.kind ?? builtInKind(path);
}

/** The kind of one workspace-relative path, or undefined when a scan would not check it. */
export function instructionKind(path: string, config: Config): string | undefined {
  const parts = path.split("/");
  const ignored = anyOf(config.ignore);
  const isSkipped = parts.some((_, index) => {
    const isFolder = index < parts.length - 1;
    const prefix = parts.slice(0, index + 1).join("/");
    return ignored(prefix) || (isFolder && (isSkippedFolder(prefix) || ignored(`${prefix}/`)));
  });
  if (isSkipped || (config.include && !anyOf(config.include)(path))) return undefined;
  return kindFinder(config)(path)?.id;
}

/** Finds instruction files below `root`, which must already be a real path. */
export async function discover(
  host: Host,
  root: string,
  config: Config,
  paths: readonly string[] = [],
  signal?: AbortSignal,
  /** The root as the caller wrote it. It can differ from the real path, as /tmp does on macOS. */
  givenRoot = root,
): Promise<Discovery> {
  const ignored = anyOf(config.ignore);
  const included = config.include ? anyOf(config.include) : () => true;
  const kindOf = kindFinder(config);

  const files = new Map<string, FoundFile>();
  const outside = new Map<string, { path: string; isFolder: boolean }>();
  const skipped: SkippedPath[] = [];

  function skip(path: string, error: unknown): void {
    signal?.throwIfAborted();
    skipped.push({ path, reason: error instanceof Error ? error.message : String(error) });
  }

  /** Whether a tool looks for instructions in a folder with this path. "SKILL.md" alone can be anywhere. */
  const isInstructionFolder = (path: string) =>
    ["a.md", "a.mdc", "a/SKILL.md", "rules/a.md", "rules/a.mdc"].some((inside) => {
      const kind = builtInKind(`${path}/${inside}`);
      return kind !== undefined && kind.id !== "skill";
    });

  async function addFile(path: string, realPath: string, kind: FileKind | undefined): Promise<void> {
    if (kind && included(path)) files.set(path, { path, kind, realPath });
  }

  /** `parents` holds the real paths above this folder, so a symlink loop ends. */
  async function scan(folder: string, parents: readonly string[] = []): Promise<void> {
    signal?.throwIfAborted();
    const absolute = join(root, folder);
    try {
      const real = await host.realPath(absolute);
      if (real === null || parents.includes(real)) return;
      const chain = [...parents, real];
      const realFolder = relativeInside(root, real, host.caseSensitive);
      if (realFolder === null) return;
      const entries = await host.readDir(absolute);
      await Promise.all(
        entries.map(async (entry) => {
          const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
          if (isSkippedFolder(path) || ignored(path) || ignored(`${path}/`)) return;
          // Linux and macOS allow this. Read as a separator, the name could lead out of the workspace.
          if (entry.name.includes("\\")) {
            if (entry.type !== "file" || kindOf(path)) skip(path, "Names with a backslash are not supported");
            return;
          }
          if (entry.type === "directory") await scan(path, chain);
          else if (entry.type === "symlink") await followSymlink(path, chain).catch((error) => skip(path, error));
          else if (entry.type === "file") {
            await addFile(path, realFolder === "" ? entry.name : `${realFolder}/${entry.name}`, kindOf(path));
          }
        }),
      );
    } catch (error) {
      skip(folder || ".", error);
    }
  }

  async function followSymlink(path: string, parents: readonly string[]): Promise<void> {
    const kind = kindOf(path);
    const real = await host.realPath(join(root, path));
    if (real === null) {
      if (kind || isInstructionFolder(path)) skip(path, "The symlink points to nothing");
      return;
    }
    const realPath = relativeInside(root, real, host.caseSensitive);
    const info = await host.stat(real);
    if (realPath === null) {
      const isFolder = info?.type === "directory";
      if (isFolder ? isInstructionFolder(path) : kind && included(path)) outside.set(path, { path, isFolder });
      return;
    }
    if (info?.type === "directory") await scan(path, parents);
    else if (info?.type === "file") await addFile(path, realPath, kind);
  }

  const folders: string[] = [];
  if (paths.length === 0) await scan("");
  for (const given of paths) {
    const written =
      relativeInside(givenRoot, given, host.caseSensitive) ?? relativeInside(root, given, host.caseSensitive);
    if (written === null) throw new PathError(`${given} is outside the workspace`);
    const real = await host.realPath(join(root, written));
    const info = real === null ? null : await host.stat(real);
    if (real === null || info === null) throw new PathError(`${given} does not exist`);
    const realPath = relativeInside(root, real, host.caseSensitive);
    if (realPath === null) throw new PathError(`${given} is a symlink to a path outside the workspace`);
    // On Windows and macOS "claude.md" opens CLAUDE.md, but only the real name tells which kind of file it is.
    const isSameName = !host.caseSensitive && realPath.toLowerCase() === written.toLowerCase();
    const path = isSameName ? realPath : written;
    if (info.type === "directory") {
      await scan(path);
      folders.push(path);
    }
    // A file named explicitly is checked even when no known kind matches it.
    else files.set(path, { path, kind: kindOf(path) ?? PLAIN_KIND, realPath });
  }

  // Someone who names a folder expects it to be checked. Silence would look like a clean result.
  for (const folder of folders) {
    const isInside = (path: string) => folder === "" || path.startsWith(`${folder}/`);
    if ([...files.keys(), ...outside.keys()].some(isInside)) continue;
    skipped.push({ path: folder || ".", reason: "It has no instruction files, or the configuration ignores them" });
  }

  const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return {
    files: [...files.values()].sort(byPath),
    outside: [...outside.values()].sort(byPath),
    skipped: skipped.sort(byPath),
  };
}
