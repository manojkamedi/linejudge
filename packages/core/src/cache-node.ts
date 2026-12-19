import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AnswerCache } from "./semantic/evaluate.js";

/**
 * The user's own cache folder. Keeping answers out of the repository means they
 * cannot be committed, and a repository cannot bring forged answers with it.
 */
export function defaultCacheFolder(env: Readonly<Record<string, string | undefined>> = process.env): string {
  if (env.LINEJUDGE_CACHE_DIR) return env.LINEJUDGE_CACHE_DIR;
  if (process.platform === "win32" && env.LOCALAPPDATA) return join(env.LOCALAPPDATA, "linejudge", "cache");
  if (process.platform === "darwin") return join(homedir(), "Library", "Caches", "linejudge");
  return join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "linejudge");
}

/** One small file per answer. Any problem with the folder only costs a repeat request. */
export function createFileCache(folder: string): AnswerCache {
  return {
    async get(key) {
      try {
        return await readFile(join(folder, `${key}.json`), "utf8");
      } catch {
        return null;
      }
    },
    async set(key, value) {
      const temporary = join(folder, `${key}.${process.pid}.tmp`);
      try {
        await mkdir(folder, { recursive: true });
        await writeFile(temporary, value, { mode: 0o600 });
        // Renaming last means a run that is cut off leaves no half-written answer.
        await rename(temporary, join(folder, `${key}.json`));
      } catch {
        // Not saved. The next run asks again.
      }
    },
  };
}
