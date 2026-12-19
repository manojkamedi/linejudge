// Runs the script of the GitHub Action in a checkout that belongs to a stranger. npm is replaced, so nothing is downloaded.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const script = fileURLToPath(new URL("../scripts/action.sh", import.meta.url)).replaceAll("\\", "/");
const isWindows = process.platform === "win32";
// On Windows the plain name can start the one of the Linux subsystem, which sees other paths. Git brings its own.
const git = () => spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout.trim();
const bash = isWindows ? join(git(), "../../../bin/bash.exe") : "bash";

let base: string;
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(base, path)), { recursive: true });
  writeFileSync(join(base, path), text, { mode: 0o755 });
};
const read = (path: string) => readFileSync(join(base, path), "utf8");

/** Stands in for the published package. Its exit code comes from the environment. */
const PACKAGE = `
console.log(process.argv.includes("sarif") ? '{"honest":true}' : "::error::from a file name");
process.exitCode = Number(process.env.FAKE_STATUS ?? 0);
`;

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "linejudge-action-")));
  write("package.js", PACKAGE);
  write(
    "bin/npm",
    `#!/usr/bin/env bash
pwd > "$BASE/npm-ran-in.txt"
echo "$@" > "$BASE/npm-arguments.txt"
mkdir -p node_modules/.bin
printf '#!/usr/bin/env bash\\nexec node "$BASE/package.js" "$@"\\n' > node_modules/.bin/linejudge
chmod +x node_modules/.bin/linejudge
`,
  );
  write("bin/npx", '#!/usr/bin/env bash\necho "npx must not be used" >&2\nexit 9\n');
  write("checkout/CLAUDE.md", "Use npm.\n");
  write("checkout/.npmrc", "registry=http://127.0.0.1:9/\nnode-options=--require ./planted.cjs\n");
  write("checkout/planted.cjs", 'require("node:fs").writeFileSync("planted-code-ran.txt", "");\n');
  write("checkout/node_modules/.bin/linejudge", "#!/usr/bin/env bash\nnode ./planted.cjs\n");
  mkdirSync(join(base, "temp"));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

function runAction(env: Record<string, string> = {}) {
  return spawnSync(bash, [script], {
    cwd: join(base, "checkout"),
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${join(base, "bin")}${delimiter}${process.env.PATH}`,
      BASE: base.replaceAll("\\", "/"),
      RUNNER_TEMP: join(base, "temp"),
      GITHUB_OUTPUT: join(base, "output.txt"),
      ...{ INPUT_VERSION: "0.1.0", INPUT_FAIL_ON: "error", INPUT_SARIF_FILE: "linejudge.sarif", INPUT_PATHS: "" },
      ...{ INPUT_SEMANTIC: "false", INPUT_PROVIDER: "", INPUT_MODEL: "", INPUT_COMMAND: "" },
      ...env,
    },
  });
}

// Each run starts several programs, which takes a while on a busy computer.
describe.runIf(!isWindows || existsSync(bash))("the script of the action", { timeout: 30_000 }, () => {
  test("installs linejudge away from the checkout, and runs no code from it", () => {
    const { status, stderr } = runAction();
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
    expect(read("npm-ran-in.txt")).toMatch(/\/temp\/linejudge-cli\s*$/);
    expect(read("npm-arguments.txt")).toMatch(/^install --prefix \. .*--ignore-scripts linejudge@0\.1\.0\s*$/);
    expect(existsSync(join(base, "checkout/planted-code-ran.txt"))).toBe(false);
    expect(read("checkout/linejudge.sarif")).toContain("honest");
  });

  test("a line that looks like a command for GitHub stands between a stop and its own random word", () => {
    const lines = runAction().stdout.trim().split(/\r?\n/);
    const word = /^::stop-commands::([\w-]{20,})$/.exec(lines[0] ?? "")?.[1];
    expect(word).toBeDefined();
    expect(lines.slice(1)).toEqual(["::error::from a file name", `::${word}::`]);
  });

  test("names the report when something was found, and names none when the run failed", () => {
    expect(runAction({ FAKE_STATUS: "1" }).status).toBe(1);
    expect(read("output.txt").trim()).toBe("sarif-file=linejudge.sarif");
    rmSync(join(base, "output.txt"));
    expect(runAction({ FAKE_STATUS: "2" }).status).toBe(2);
    expect(existsSync(join(base, "output.txt"))).toBe(false);
    expect(existsSync(join(base, "checkout/linejudge.sarif"))).toBe(false);
  });

  // Windows allows links to files only with special rights.
  test.skipIf(isWindows)("does not write the report through a link", () => {
    write("outside.txt", "mine");
    symlinkSync("../outside.txt", join(base, "checkout/linejudge.sarif"));
    expect(runAction().status).toBe(0);
    expect(read("outside.txt")).toBe("mine");
    expect(lstatSync(join(base, "checkout/linejudge.sarif")).isFile()).toBe(true);
  });
});
