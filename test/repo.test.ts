// Keeps the documentation, the workflows and the versions in step with the code.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHost, DEFAULT_CONFIG, lint, parseConfig, RULE_IDS } from "linejudge-core";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { run } from "../packages/cli/src/run.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8").replaceAll("\r\n", "\n");

describe("documentation", () => {
  test("every rule has a page, and no page is left over", () => {
    const pages = readdirSync(join(root, "docs/rules")).map((name) => name.replace(/\.md$/, ""));
    expect(pages.sort()).toEqual([...RULE_IDS].sort());
    for (const id of RULE_IDS) {
      const page = read(`docs/rules/${id}.md`);
      expect(page.startsWith(`# ${id}\n`), id).toBe(true);
      for (const part of ["## What it catches", "## Example", "## Why it matters", "## How to turn it"]) {
        expect(page, `${id}: ${part}`).toContain(part);
      }
      // This one is about the run itself, so there is no outside source for it.
      if (id !== "partly-evaluated") expect(page, `${id} cites a source`).toContain("https://");
    }
  });

  test("the README names every rule", () => {
    for (const id of RULE_IDS) expect(read("README.md")).toContain(`(docs/rules/${id}.md)`);
  });

  test("the example in the README is the real output", async () => {
    let output = "";
    const stdout = (text: string) => {
      output += text;
    };
    await run([], { cwd: join(root, "examples/flawed"), env: {}, color: false, stdout, stderr: stdout });
    expect(read("README.md")).toContain(`\`\`\`text\n${output}\`\`\``);
  });

  test("no link in the documentation is broken", async () => {
    const customGlobs = ["*.md", "docs/**/*.md", "bench/*.md", "examples/*.md", "packages/*/README.md"].map((glob) => ({
      glob,
      kind: "instructions",
    }));
    const config = {
      ...DEFAULT_CONFIG,
      ignore: ["prompts/**", "examples/flawed/**", "packages/cli/test/fixtures/**"],
      customGlobs,
    };
    const { diagnostics, files } = await lint({ host: createNodeHost(), root, config });
    expect(files.length).toBeGreaterThan(25);
    expect(diagnostics.filter(({ ruleId }) => ruleId === "broken-reference")).toEqual([]);
  });
});

test("this repository's own instruction files have no problems", async () => {
  const config = parseConfig(read("linejudge.config.json"));
  const { diagnostics, files } = await lint({ host: createNodeHost(), root, config });
  expect(files.map(({ path }) => path)).toEqual(["AGENTS.md", "CLAUDE.md"]);
  expect(diagnostics).toEqual([]);
});

describe("workflows", () => {
  const files = [
    "action.yml",
    ...readdirSync(join(root, ".github/workflows")).map((name) => `.github/workflows/${name}`),
  ];

  test.each(files)("%s is valid YAML and pins every action to a commit", (file) => {
    const text = read(file);
    expect(parse(text)).toBeTypeOf("object");
    const used = [...text.matchAll(/^\s*(?:- )?uses: (\S+)(.*)$/gm)].map(([, action, note]) => `${action}${note}`);
    for (const action of used.filter((name) => name !== "./")) {
      expect(action).toMatch(/^[\w-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    }
  });

  test.each(files.slice(1))("%s gives each job only the permissions it names", (file) => {
    const workflow = parse(read(file));
    expect(workflow.permissions).toBeDefined();
    expect(Object.values(workflow.permissions)).not.toContain("write");
  });

  test("text from outside never becomes part of a script", () => {
    for (const file of files) {
      const steps = Object.values(parse(read(file)).jobs ?? { action: parse(read(file)).runs }).flatMap(
        (job) => (job as { steps: Array<{ run?: string }> }).steps,
      );
      for (const { run: script = "" } of steps) expect(script, file).not.toContain("${{");
    }
  });
});

test("the version is the same everywhere", () => {
  const { version } = JSON.parse(read("packages/cli/package.json"));
  const script = join(root, "scripts/version.mjs");
  const check = (wanted: string) => spawnSync(process.execPath, [script, "check", wanted], { encoding: "utf8" });
  expect(check(`v${version}`)).toMatchObject({ status: 0, stderr: "" });
  expect(check("v99.0.0").status).toBe(1);
  expect(check("latest").status).toBe(2);
});

test("no script starts before its constants are set", () => {
  // The bundler turns a constant that comes too late into an empty variable, without an error.
  const declaration = /^(?:import|export|const|let|async|function|class|interface|type)\b/;
  for (const file of ["bench/src/cli.ts", "packages/cli/src/cli.ts"]) {
    const lines = read(file).split("\n");
    const start = lines.findIndex((line) => /^[a-z]/.test(line) && !declaration.test(line));
    expect(start, file).toBeGreaterThan(0);
    expect(
      lines.slice(start).filter((line) => /^(?:const|let) /.test(line)),
      file,
    ).toEqual([]);
  }
});
