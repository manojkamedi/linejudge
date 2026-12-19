import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { toPosix } from "./paths.js";
import type { EntryType, Host } from "./types.js";

/** File-system access for Node programs such as the CLI. */
export function createNodeHost(): Host {
  return {
    caseSensitive: process.platform !== "win32" && process.platform !== "darwin",
    readFile: (path) => readFile(path, "utf8"),
    async readDir(path) {
      const entries = await readdir(path, { withFileTypes: true });
      return entries.map((entry) => {
        let type: EntryType = "other";
        if (entry.isSymbolicLink()) type = "symlink";
        else if (entry.isDirectory()) type = "directory";
        else if (entry.isFile()) type = "file";
        return { name: entry.name, type };
      });
    },
    realPath: (path) => orNullWhenMissing(async () => toPosix(await realpath(path))),
    stat: (path) =>
      orNullWhenMissing(async () => {
        const info = await stat(path);
        return { type: info.isFile() ? "file" : info.isDirectory() ? "directory" : "other", size: info.size };
      }),
  };
}

const MISSING = new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG", "EINVAL"]);

async function orNullWhenMissing<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Error && "code" in error && MISSING.has(String(error.code))) return null;
    throw error;
  }
}
