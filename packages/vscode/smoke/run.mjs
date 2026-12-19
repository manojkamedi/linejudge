// Starts a real editor with the packaged extension files and a copy of the example folder.
// The default is the oldest supported version. Another one: node run.mjs stable
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runTests } from "@vscode/test-electron";

const here = dirname(fileURLToPath(import.meta.url));
const extension = join(here, "..");
const temporary = mkdtempSync(join(tmpdir(), "linejudge-smoke-"));
const workspace = join(temporary, "flawed");
cpSync(join(extension, "../../examples/flawed"), workspace, { recursive: true });
// The example switches model rules on. This test is about the offline rules.
rmSync(join(workspace, "linejudge.config.json"));

// Set when this runs inside another editor, where it would change how the new one starts.
delete process.env.ELECTRON_RUN_AS_NODE;

try {
  process.exitCode = await runTests({
    version: process.argv[2] ?? "1.128.0",
    cachePath: join(extension, ".vscode-test"),
    extensionDevelopmentPath: extension,
    extensionTestsPath: join(here, "suite.cjs"),
    launchArgs: [
      workspace,
      "--disable-extensions",
      "--disable-workspace-trust",
      `--user-data-dir=${join(temporary, "data")}`,
    ],
  });
} finally {
  try {
    rmSync(temporary, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    // The editor may still hold a file for a moment. It is only a temporary folder.
  }
}
