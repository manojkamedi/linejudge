import type { Config } from "./config.js";
import { builtInKind, type FileKind, globMatcher, kindById, PLAIN_KIND } from "./kinds.js";
import { join, relativeInside } from "./paths.js";
import type { Host } from "./types.js";

/** Never scanned, whatever the configuration says. */
const SKIPPED_FOLDERS = new Set(["node_modules", ".git", "dist", "build", "out", ".venv"]);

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
}

export interface Discovery {
  files: FoundFile[];
  /** Instruction files that are symlinks to somewhere outside the workspace. */
  outside: FoundFile[];
  skipped: SkippedPath[];
}

export class PathError extends Error {
  override name = "PathError";
}

function kindFinder(config: Config): (path: string) => FileKind | undefined {
  const custom = config.customGlobs.map((entry) => ({
    matches: globMatcher([entry.glob]),
    kind: kindById(entry.kind) ?? PLAIN_KIND,
  }));
  return (path) => custom.find((entry) => entry.matches(path))?.kind ?? builtInKind(path);
}

/** The kind of one workspace-relative path, or undefined when a scan would not check it. */
export function instructionKind(path: string, config: Config): string | undefined {
  const parts = path.split("/");
  const ignored = globMatcher(config.ignore);
  const isSkipped = parts.some((name, index) => {
    const isFolder = index < parts.length - 1;
    const prefix = parts.slice(0, index + 1).join("/");
    return (isFolder && SKIPPED_FOLDERS.has(name)) || ignored(prefix) || (isFolder && ignored(`${prefix}/`));
  });
  if (isSkipped || (config.include && !globMatcher(config.include)(path))) return undefined;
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
  const ignored = globMatcher(config.ignore);
  const included = config.include ? globMatcher(config.include) : () => true;
  const kindOf = kindFinder(config);

  const files = new Map<string, FoundFile>();
  const outside = new Map<string, FoundFile>();
  const skipped: SkippedPath[] = [];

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
      const realFolder = relativeInside(root, real, host.caseSensitive) ?? folder;
      const entries = await host.readDir(absolute);
      await Promise.all(
        entries.map(async (entry) => {
          const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
          if (SKIPPED_FOLDERS.has(entry.name) || ignored(path) || ignored(`${path}/`)) return;
          if (entry.type === "directory") await scan(path, chain);
          else if (entry.type === "symlink") await followSymlink(path, chain);
          else if (entry.type === "file") {
            await addFile(path, realFolder === "" ? entry.name : `${realFolder}/${entry.name}`, kindOf(path));
          }
        }),
      );
    } catch (error) {
      signal?.throwIfAborted();
      skipped.push({ path: folder || ".", reason: error instanceof Error ? error.message : String(error) });
    }
  }

  async function followSymlink(path: string, parents: readonly string[]): Promise<void> {
    const kind = kindOf(path);
    const real = await host.realPath(join(root, path));
    if (real === null) {
      if (kind) skipped.push({ path, reason: "The symlink points to nothing" });
      return;
    }
    const realPath = relativeInside(root, real, host.caseSensitive);
    if (realPath === null) {
      if (kind && included(path)) outside.set(path, { path, kind, realPath: real });
      return;
    }
    const info = await host.stat(real);
    if (info?.type === "directory") await scan(path, parents);
    else if (info?.type === "file") await addFile(path, realPath, kind);
  }

  const folders: string[] = [];
  if (paths.length === 0) await scan("");
  for (const given of paths) {
    const path =
      relativeInside(givenRoot, given, host.caseSensitive) ?? relativeInside(root, given, host.caseSensitive);
    if (path === null) throw new PathError(`${given} is outside the workspace`);
    const real = await host.realPath(join(root, path));
    const info = real === null ? null : await host.stat(real);
    if (real === null || info === null) throw new PathError(`${given} does not exist`);
    const realPath = relativeInside(root, real, host.caseSensitive);
    if (realPath === null) throw new PathError(`${given} is a symlink to a path outside the workspace`);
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
