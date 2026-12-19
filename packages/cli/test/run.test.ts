import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import AjvDraft04 from "ajv-draft-04";
import addFormats from "ajv-formats";
import { afterEach, describe, expect, test } from "vitest";
import { formatPretty } from "../src/format-pretty.js";
import { formatSarif } from "../src/format-sarif.js";
import { type Io, run } from "../src/run.js";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const cli = (cwd: string, ...args: string[]) => cliWith({}, cwd, ...args);

async function cliWith(extra: Partial<Io>, cwd: string, ...args: string[]) {
  const output = { stdout: "", stderr: "" };
  const code = await run(args, {
    cwd,
    env: {},
    color: false,
    stdout: (text) => {
      output.stdout += text;
    },
    stderr: (text) => {
      output.stderr += text;
    },
    ...extra,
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
    const { code, stdout } = await cli(here("../../../examples/flawed"));
    expect(code).toBe(1);
    expect(stdout).toMatchSnapshot();
  });

  test("json keeps zero-based positions", async () => {
    const { code, stdout } = await cli(here("../../../examples/flawed"), "--format", "json", "CLAUDE.md");
    const output = JSON.parse(stdout);
    expect(code).toBe(1);
    expect(output.version).toBe(1);
    expect(output.files).toEqual([{ path: "CLAUDE.md", kind: "claude-memory" }]);
    expect(output.diagnostics[0]).toMatchObject({
      ruleId: "broken-reference",
      range: { line: 5, character: 0, endLine: 5, endCharacter: 15 },
    });
  });

  test("sarif is valid against the official schema and counts from one", async () => {
    const ajv = new AjvDraft04.default({ strict: false, allErrors: true });
    addFormats.default(ajv);
    const validate = ajv.compile(JSON.parse(readFileSync(here("schema/sarif-schema-2.1.0.json"), "utf8")));

    const { stdout } = await cli(here("../../../examples/flawed"), "--format", "sarif");
    const log = JSON.parse(stdout);
    validate(log);
    expect(validate.errors).toBeNull();
    // The schema really is being applied.
    expect(validate({ ...log, version: "1.0" })).toBe(false);

    const results: Array<{ message: { text: string }; locations: unknown[] }> = log.runs[0].results;
    const missing = results.find((found) => found.message.text.includes("deploy.md"));
    expect(missing?.locations).toEqual([
      {
        physicalLocation: {
          artifactLocation: { uri: "CLAUDE.md" },
          region: { startLine: 6, startColumn: 1, endLine: 6, endColumn: 16 },
        },
      },
    ]);

    const withSkipped = { files: [], diagnostics: [], skipped: [{ path: "a b.md", reason: "denied" }] };
    validate(JSON.parse(formatSarif(withSkipped, "1.0.0")));
    expect(validate.errors).toBeNull();
  });

  test("neither can what goes to the error output", async () => {
    const config = JSON.stringify({ "\u001b[2J\n::error::x": 1 });
    const { code, stderr } = await cli(workspace({ "linejudge.config.json": config }));
    expect(code).toBe(2);
    expect(stderr).not.toContain("\u001b");
    expect(stderr).not.toMatch(/^::error/m);
    const named = await cli(workspace({}), "\u001b[2J.md");
    expect(named.stderr).toContain("does not exist");
    expect(named.stderr).not.toContain("\u001b");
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

  test("1 when that file is also imported by one that could be checked", async () => {
    const folder = workspace({ "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": `${">".repeat(12_000)}a\n` });
    const { code, stderr } = await cli(folder);
    expect(code).toBe(1);
    expect(stderr.match(/Not checked: AGENTS\.md/g)).toHaveLength(1);
  });

  test("1 when an instruction file could not be checked, because silence would look like a clean result", async () => {
    const folder = workspace({ "CLAUDE.md": "x".repeat(4 * 1024 * 1024 + 1), "AGENTS.md": "Use npm.\n" });
    const pretty = await cli(folder);
    expect(pretty.code).toBe(1);
    expect(pretty.stdout).toBe("1 file checked, no problems found. 1 file could not be checked.\n");
    expect(pretty.stderr).toContain("Not checked: CLAUDE.md (The file is larger than 4 MiB");
    const sarif = JSON.parse((await cli(folder, "--format", "sarif")).stdout);
    expect(sarif.runs[0].invocations[0].executionSuccessful).toBe(false);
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

describe("--semantic", () => {
  const key = "test-key-1234567890";
  const config = {
    rules: { ambiguity: "warning" },
    customDiagnostics: [{ name: "no-yarn", description: "Mentions yarn.", severity: "error" }],
  };
  const files = { "AGENTS.md": "Write clean code.\nUse yarn.\n", "linejudge.config.json": JSON.stringify(config) };
  const args = ["--semantic", "--provider", "anthropic", "--model", "some-model"];

  const finding = (ruleId: string, startLine: number, quote: string, suggestion: string | null = null) => ({
    ...{ ruleId, severity: "warning", file: "F1", startLine, endLine: startLine, quote },
    ...{ message: `About ${quote}`, suggestion, second: null },
  });
  const vague = finding("ambiguity", 1, "Write clean code.", "Run npm run lint before you commit.");

  /** A workspace, a private cache folder and a server that gives one fixed answer. */
  function setup(findings: unknown[], status = 200, text = files) {
    const requests: string[] = [];
    const fetch: Io["fetch"] = async (url) => {
      requests.push(url);
      const usage = { input_tokens: 1200, output_tokens: 34 };
      const content = [{ type: "text", text: JSON.stringify({ findings }) }];
      const body = status === 200 ? { stop_reason: "end_turn", content, usage } : { error: { message: `bad ${key}` } };
      return { status, headers: { get: () => null }, text: async () => JSON.stringify(body) };
    };
    const cache = workspace({});
    const env = { ANTHROPIC_API_KEY: key, LINEJUDGE_CACHE_DIR: cache };
    return { io: { env, fetch }, env, cache, requests, folder: workspace(text) };
  }

  test("shows what is sent, the findings with suggestions, and the usage", async () => {
    const { io, folder } = setup([vague]);
    const { code, stdout, stderr } = await cliWith(io, folder, ...args);
    expect(code).toBe(0);
    expect(stdout).toContain("1:1     warning  About Write clean code.  ambiguity");
    expect(stdout).toContain("Suggestion: Run npm run lint before you commit.");
    expect(stderr).toMatch(/Sending 1 file\(s\) to api\.anthropic\.com \(some-model\): 1 request/);
    expect(stderr).toContain("1,200 input and 34 output tokens");
  });

  test("a second run uses the cache, and --no-cache asks again", async () => {
    const { io, folder, requests, cache } = setup([vague]);
    const first = await cliWith(io, folder, ...args);
    expect(readdirSync(cache)).toHaveLength(1);
    const second = await cliWith(io, folder, ...args);
    expect(second.stdout).toBe(first.stdout);
    expect(requests).toHaveLength(1);
    await cliWith(io, folder, ...args, "--no-cache");
    expect(requests).toHaveLength(2);
  });

  test("an unverified finding never fails the run, and a proven one does", async () => {
    const invented = setup([finding("custom/no-yarn", 1, "Use bower.")]);
    const unproven = await cliWith(invented.io, invented.folder, ...args, "--fail-on", "info");
    expect(unproven.stdout).toContain("Unverified");
    expect(unproven.code).toBe(0);
    const proven = setup([finding("custom/no-yarn", 2, "Use yarn.")]);
    expect((await cliWith(proven.io, proven.folder, ...args)).code).toBe(1);
  });

  test("sarif stays valid with model findings and the user's own rules", async () => {
    const ajv = new AjvDraft04.default({ strict: false, allErrors: true });
    addFormats.default(ajv);
    const validate = ajv.compile(JSON.parse(readFileSync(here("schema/sarif-schema-2.1.0.json"), "utf8")));
    const { io, folder } = setup([vague, finding("custom/no-yarn", 2, "Use yarn."), finding("ambiguity", 1, "Nope.")]);
    const { stdout } = await cliWith(io, folder, ...args, "--format", "sarif");
    const log = JSON.parse(stdout);
    validate(log);
    expect(validate.errors).toBeNull();
    const { results, tool } = log.runs[0];
    expect(results).toHaveLength(3);
    for (const result of results) expect(tool.driver.rules[result.ruleIndex].id).toBe(result.ruleId);
  });

  test.each([
    [["--semantic"], "--semantic needs a provider"],
    [["--semantic", "--provider", "nobody"], "--provider must be one of"],
    [["--semantic", "--provider", "openai"], "--semantic needs a model"],
    [["--semantic", "--provider", "openai", "--model", "m"], "OPENAI_API_KEY"],
    [["--semantic", "--provider", "custom", "--model", "m"], "LINEJUDGE_BASE_URL"],
  ])("2 when something is missing: %j", async (given, expected) => {
    const { io, folder, requests } = setup([]);
    const { code, stderr } = await cliWith(io, folder, ...given);
    expect(code).toBe(2);
    expect(stderr).toContain(expected);
    expect(requests).toEqual([]);
  });

  test("2 for a provider error, without the key", async () => {
    const { io, folder } = setup([], 401);
    const { code, stdout, stderr } = await cliWith(io, folder, ...args);
    expect({ code, stdout }).toEqual({ code: 2, stdout: "" });
    expect(stderr).toContain("rejected the API key");
    expect(stderr).not.toContain(key);
  });

  test("a custom server is taken from the environment", async () => {
    const { io, env, folder, requests } = setup([]);
    const custom = { ...env, LINEJUDGE_BASE_URL: "https://llm.example/v1" };
    const given = ["--semantic", "--provider", "custom", "--model", "m"];
    await cliWith({ ...io, env: custom }, folder, ...given);
    expect(requests).toEqual(["https://llm.example/v1/chat/completions"]);
  });

  test("without --semantic nothing is sent", async () => {
    const { io, folder, requests } = setup([vague]);
    await cliWith(io, folder);
    expect(requests).toEqual([]);
  });
});
