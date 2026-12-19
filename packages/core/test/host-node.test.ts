import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createNodeHost, lint } from "../src/index.js";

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
  expect(diagnostics.map((found) => found.ruleId)).toEqual(["outside-workspace"]);
});
