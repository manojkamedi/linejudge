import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createNodeHost, lint, loadConfig } from "../src/index.js";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "linejudge-"));
  mkdirSync(join(folder, "repo/.claude"), { recursive: true });
  mkdirSync(join(folder, "outside"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

test("checks real files and reports forward-slash relative paths", async () => {
  mkdirSync(join(folder, "repo/packages/api"), { recursive: true });
  writeFileSync(join(folder, "repo/packages/api/CLAUDE.md"), "@gone.md");
  const { diagnostics } = await lint({ host: createNodeHost(), root: join(folder, "repo") });
  expect(diagnostics.map((found) => found.file)).toEqual(["packages/api/CLAUDE.md"]);
});

test("does not follow a folder link that leaves the workspace", async () => {
  writeFileSync(join(folder, "outside/a.md"), "@gone.md");
  writeFileSync(join(folder, "repo/CLAUDE.md"), "@linked/a.md");
  // A junction needs no special rights on Windows. Elsewhere the type is ignored.
  symlinkSync(join(folder, "outside"), join(folder, "repo/linked"), "junction");
  symlinkSync(join(folder, "outside"), join(folder, "repo/.claude/rules"), "junction");
  const { diagnostics, files } = await lint({ host: createNodeHost(), root: join(folder, "repo") });
  expect(files.map((file) => file.path)).toEqual(["CLAUDE.md"]);
  expect(diagnostics.map((found) => `${found.file} ${found.ruleId}`)).toEqual([
    ".claude/rules outside-workspace",
    "CLAUDE.md outside-workspace",
  ]);
});

test("links in a linked folder of skills start from the real folder, and Git's ignored files are information", async () => {
  mkdirSync(join(folder, "repo/skills/add"), { recursive: true });
  mkdirSync(join(folder, "repo/docs"));
  writeFileSync(join(folder, "repo/docs/a.md"), "x");
  writeFileSync(join(folder, "repo/skills/add/.gitignore"), "references/\r\n");
  const text = "---\nname: add\ndescription: x\n---\n[a](../../docs/a.md) [b](../../docs/b.md) [c](references/c.txt)";
  writeFileSync(join(folder, "repo/skills/add/SKILL.md"), text);
  symlinkSync(join(folder, "repo/skills"), join(folder, "repo/.claude/skills"), "junction");
  for (const paths of [[], [join(folder, "repo/.claude/skills")]]) {
    const { diagnostics } = await lint({ host: createNodeHost(), root: join(folder, "repo"), paths });
    expect(diagnostics.map(({ severity, range }) => `${severity} ${range.character}`)).toEqual(["error 25", "info 46"]);
  }
});

test("a link with a null byte or below a loop is a broken link", async () => {
  symlinkSync(join(folder, "repo/loop"), join(folder, "repo/loop"), "junction");
  writeFileSync(join(folder, "repo/CLAUDE.md"), "[a](a%00b.md) [b](loop/x.md)");
  const { diagnostics, skipped } = await lint({ host: createNodeHost(), root: join(folder, "repo") });
  expect(diagnostics.map((found) => found.ruleId)).toEqual(["broken-reference", "broken-reference"]);
  expect(skipped).toEqual([]);
});

test.each(["utf16le", "utf16be"])("reads a file in %s, as Windows PowerShell writes it", async (encoding) => {
  const bytes = Buffer.from("\uFEFF@gone.md\r\n", "utf16le");
  writeFileSync(join(folder, "repo/CLAUDE.md"), encoding === "utf16le" ? bytes : bytes.swap16());
  const { diagnostics } = await lint({ host: createNodeHost(), root: join(folder, "repo") });
  expect(diagnostics.map((found) => found.range)).toEqual([{ line: 0, character: 0, endLine: 0, endCharacter: 8 }]);
});

test.runIf(process.platform === "win32")("a name in another letter case is the same file on Windows", async () => {
  mkdirSync(join(folder, "repo/Docs"));
  writeFileSync(join(folder, "repo/CLAUDE.md"), "@docs/A.md");
  writeFileSync(join(folder, "repo/Docs/a.md"), "@gone.md");
  const check = (...paths: string[]) => lint({ host: createNodeHost(), root: join(folder, "repo"), paths });
  for (const name of ["claude.md", "CLAUDE.md"]) {
    const { files, diagnostics } = await check(join(folder, "repo", name));
    expect(files.map(({ path, kind }) => `${path} ${kind}`)).toEqual(["CLAUDE.md claude-memory"]);
    expect(diagnostics.map((found) => found.file)).toEqual(["Docs/a.md"]);
  }
});

test("the configuration is not read through a link that leaves the workspace", async () => {
  mkdirSync(join(folder, "outside/config"));
  writeFileSync(join(folder, "outside/config/linejudge.config.json"), "made-up-token-4711");
  symlinkSync(join(folder, "outside/config"), join(folder, "repo/linejudge.config.json"), "junction");
  const error = await loadConfig(createNodeHost(), join(folder, "repo")).catch((reason: unknown) => String(reason));
  expect(error).toContain("outside");
  expect(error).not.toContain("made-up");
});
