// Starts vitest from the folder's real spelling. On Windows a terminal may be in
// "c:\repo" while Node resolves modules to "C:\repo". Vitest is then loaded twice
// and fails with "failed to find the current suite".
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync.native(fileURLToPath(new URL("..", import.meta.url)));
const vitest = join(root, "node_modules", "vitest", "vitest.mjs");
const { status } = spawnSync(process.execPath, [vitest, "run", ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
});
process.exitCode = status ?? 1;
