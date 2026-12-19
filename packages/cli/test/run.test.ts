import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import AjvDraft04 from "ajv-draft-04";
import addFormats from "ajv-formats";
import { afterEach, describe, expect, test } from "vitest";
import { formatPretty } from "../src/format-pretty.js";
import { formatSarif } from "../src/format-sarif.js";
import { run } from "../src/run.js";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

async function cli(cwd: string, ...args: string[]) {
  const output = { stdout: "", stderr: "" };
  const code = await run(args, {
    cwd,
    color: false,
    stdout: (text) => {
      output.stdout += text;
    },
    stderr: (text) => {
      output.stderr += text;
    },
  });
  return { code, ...output };
}

const temporary: string[] = [];
function workspace(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "linejudge-cli-"));
  temporary.push(folder);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
}
afterEach(() => {
  for (const folder of temporary.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("formats", () => {
  test("pretty", async () => {
    const { code, stdout } = await cli(here("fixtures/flawed"));
    expect(code).toBe(1);
    expect(stdout).toMatchSnapshot();
  });

  test("json keeps zero-based positions", async () => {
    const { code, stdout } = await cli(here("fixtures/flawed"), "--format", "json", "CLAUDE.md");
    const output = JSON.parse(stdout);
    expect(code).toBe(1);
    expect(output.version).toBe(1);
    expect(output.files).toEqual([{ path: "CLAUDE.md", kind: "claude-memory" }]);
    expect(output.diagnostics[0]).toMatchObject({
      ruleId: "broken-reference",
      range: { line: 3, character: 0, endLine: 3, endCharacter: 16 },
    });
  });

  test("sarif is valid against the official schema and counts from one", async () => {
    const ajv = new AjvDraft04.default({ strict: false, allErrors: true });
    addFormats.default(ajv);
    const validate = ajv.compile(JSON.parse(readFileSync(here("schema/sarif-schema-2.1.0.json"), "utf8")));

    const { stdout } = await cli(here("fixtures/flawed"), "--format", "sarif");
    const log = JSON.parse(stdout);
    validate(log);
    expect(validate.errors).toBeNull();
    // The schema really is being applied.
    expect(validate({ ...log, version: "1.0" })).toBe(false);

    const results: Array<{ message: { text: string }; locations: unknown[] }> = log.runs[0].results;
    const missing = results.find((found) => found.message.text.includes("missing.md"));
    expect(missing?.locations).toEqual([
      {
        physicalLocation: {
          artifactLocation: { uri: "CLAUDE.md" },
          region: { startLine: 4, startColumn: 1, endLine: 4, endColumn: 17 },
        },
      },
    ]);

    const withSkipped = { files: [], diagnostics: [], skipped: [{ path: "a b.md", reason: "denied" }] };
    validate(JSON.parse(formatSarif(withSkipped, "1.0.0")));
    expect(validate.errors).toBeNull();
  });

  test("pretty output cannot be used to send control codes to the terminal", () => {
    const range = { line: 0, character: 0, endLine: 0, endCharacter: 0 };
    const message = "\u001b]0;hi\u0007";
    const found = { ruleId: "x", severity: "error" as const, file: "a\u001b[2J.md", range, message };
    const text = formatPretty({ files: [], diagnostics: [found], skipped: [] }, false);
    expect(text).not.toContain("\u001b");
    expect(text).not.toContain("\u0007");
  });
});

describe("exit codes", () => {
  test("0 for a clean workspace, and for one without instruction files", async () => {
    const stdout = "2 files checked, no problems found.\n";
    expect(await cli(here("fixtures/clean"))).toEqual({ code: 0, stdout, stderr: "" });
    expect(await cli(workspace({}))).toEqual({ code: 0, stdout: "No instruction files found.\n", stderr: "" });
  });

  test("--fail-on decides which severities fail the run", async () => {
    const folder = workspace({ "AGENTS.md": "" });
    expect((await cli(folder)).code).toBe(0);
    expect((await cli(folder, "--fail-on", "warning")).code).toBe(1);
    expect((await cli(folder, "--fail-on", "info")).code).toBe(1);
  });

  test.each([
    [["--format", "xml"], "--format must be one of pretty, json, sarif"],
    [["--fail-on", "never"], "--fail-on must be one of"],
    [["--nope"], "--nope"],
    [["gone.md"], "does not exist"],
    [[".."], "outside the workspace"],
  ])("2 for wrong usage: %j", async (args, expected) => {
    const { code, stdout, stderr } = await cli(workspace({}), ...args);
    expect({ code, stdout }).toEqual({ code: 2, stdout: "" });
    expect(stderr).toContain(expected);
  });

  test("2 for a bad configuration file, naming the field", async () => {
    const folder = workspace({ "linejudge.config.json": '{"rules":{"oversized":"loud"}}' });
    const { code, stderr } = await cli(folder);
    expect(code).toBe(2);
    expect(stderr).toContain("linejudge.config.json");
    expect(stderr).toContain("rules.oversized");
  });
});

test("reads the configuration in the current folder", async () => {
  const config = JSON.stringify({ rules: { "empty-file": "error" } });
  const folder = workspace({ "AGENTS.md": "", "linejudge.config.json": config });
  expect((await cli(folder)).code).toBe(1);
});

test("--help and --version", async () => {
  expect((await cli(".", "--help")).stdout).toContain("Usage: linejudge");
  expect((await cli(".", "--version")).stdout).toMatch(/^\d+\.\d+\.\d+\n$/);
});
