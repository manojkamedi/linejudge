import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { toPosix } from "./paths.js";
import type { EntryType, Host } from "./types.js";

const IS_WINDOWS = process.platform === "win32";

/** File-system access for Node programs such as the CLI. */
export function createNodeHost(): Host {
  return {
    caseSensitive: !IS_WINDOWS && process.platform !== "darwin",
    readFile: async (path) => decode(await readFile(path)),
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
    realPath: (path) =>
      orNullWhenMissing(async () => {
        const real = await realpath(path);
        if (IS_WINDOWS) return toPosix(real);
        // Elsewhere a backslash is part of a name. Read as a separator, it could lead to another file.
        return real.includes("\\") ? null : real;
      }),
    stat: (path) =>
      orNullWhenMissing(async () => {
        const info = await stat(path);
        return { type: info.isFile() ? "file" : info.isDirectory() ? "directory" : "other", size: info.size };
      }),
  };
}

/** UTF-8, or UTF-16 when the file says so. Windows PowerShell writes UTF-16 with ">". */
function decode(bytes: Uint8Array): string {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
}

/** ELOOP is a link that leads back to itself. The last one is Node's answer to a path with a null byte. */
const MISSING = new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG", "EINVAL", "ELOOP", "ERR_INVALID_ARG_VALUE"]);

async function orNullWhenMissing<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Error && "code" in error && MISSING.has(String(error.code))) return null;
    throw error;
  }
}
