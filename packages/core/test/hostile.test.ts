// Files from a repository that belongs to a stranger.
import { describe, expect, test } from "vitest";
import { DEFAULT_CONFIG, lint, parseConfig } from "../src/index.js";
import { brief, lintTree, MemoryHost, ROOT } from "./memory-host.js";

/** Every case here took many seconds or never ended before. */
const QUICK_MS = 1500;
async function quick<T>(work: () => Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await work();
  expect(performance.now() - start).toBeLessThan(QUICK_MS);
  return result;
}

describe("names with a backslash, which Linux and macOS allow", () => {
  const outside = { "/CLAUDE.md": "private @gone.md", "/.aws/credentials": "private" };

  test("a folder called ..\\.. does not lead out of the workspace", async () => {
    const { diagnostics, files, skipped, host } = await lintTree({ "..\\../CLAUDE.md": "x", ...outside });
    expect(host.opened).toEqual([]);
    expect({ diagnostics, files }).toEqual({ diagnostics: [], files: [] });
    expect(skipped).toEqual([{ path: "..\\..", reason: expect.stringContaining("backslash") }]);
  });

  test("neither does a file, even when the configuration asks for every file", async () => {
    const customGlobs = [{ glob: "**/*", kind: "instructions" }];
    const { host } = await lintTree({ "..\\.aws\\credentials": "", ...outside }, { customGlobs });
    expect(host.opened).toEqual([]);
  });
});

test("a file is opened only after its real place was checked", async () => {
  // The folder is replaced by a link between the listing and the reading.
  class Moving extends MemoryHost {
    override async readDir() {
      return [{ name: "CLAUDE.md", type: "file" as const }];
    }
  }
  const host = new Moving({ "CLAUDE.md": { link: "/elsewhere/CLAUDE.md" }, "/elsewhere/CLAUDE.md": "private" });
  const { skipped } = await lint({ host, root: ROOT });
  expect(host.opened).toEqual([]);
  expect(skipped.map(({ path }) => path)).toEqual(["CLAUDE.md"]);
});

describe("a small file cannot hang the tool", () => {
  test.each([
    ["comments before the first field", `---\n${"# ".repeat(45)}\n!\n`],
    ["a long row of dots after an @", `See @${".".repeat(160_000)}x for more.\n`],
    [
      "quotes in a heading above many others",
      `# ${'"'.repeat(3000)}\n## a\n### b\n#### c\n##### d\n${Array.from({ length: 2000 }, (_, index) => `###### ${index}\n`).join("")}`,
    ],
    ["pairs of stars and underscores", "a**b_".repeat(16_000)],
    ["a key line with many headers", `-----BEGIN ${"PRIVATE"} KEY-----${"Version:".repeat(40)}`],
    ["a key line with many blank lines", `-----BEGIN ${"PRIVATE"} KEY-----${"\n".repeat(60_000)}x`],
    ["a key and many blank lines", `-----BEGIN ${"PRIVATE"} KEY-----\n${"a8Kd93mZ".repeat(8)}${"\n".repeat(60_000)}x`],
    ["a key line with many backslashes", `-----BEGIN ${"PRIVATE"} KEY-----${"\\".repeat(60_000)}x`],
    ["many key lines", `-----BEGIN ${"PRIVATE"} KEY-----\n`.repeat(5_000)],
    ["many words before a key line", `-----BEGIN ${"A ".repeat(100_000)}`],
  ])("%s", async (_, text) => {
    await quick(() => lintTree({ "CLAUDE.md": text }));
  });

  test("thousands of fields", async () => {
    const yaml = Array.from({ length: 16_000 }, (_, index) => `k${index}: 1`).join("\n");
    const { diagnostics } = await quick(() => lintTree({ ".cursor/rules/a.mdc": `---\n${yaml}\n---\nUse npm.\n` }));
    expect(diagnostics.map(({ message }) => message)).toContainEqual(expect.stringContaining("larger than 64 KiB"));
  });

  test("a model that reports the same passage again and again", async () => {
    const text = "Write clean code in every file of the project, please.\n".repeat(950);
    const found = { ruleId: "ambiguity", severity: "warning", file: "F1", startLine: 900, endLine: 900, message: "m" };
    const findings = Array(200).fill({ ...found, quote: "project, please.", suggestion: null, second: null });
    const provider = {
      ...{ id: "x", model: "m", host: "h", fingerprint: "f" },
      evaluate: async () => ({ json: { findings }, usage: { inputTokens: 0, outputTokens: 0 } }),
    };
    const config = { ...DEFAULT_CONFIG, rules: { ambiguity: "warning" as const } };
    await quick(() =>
      lint({ host: new MemoryHost({ "CLAUDE.md": text }), root: ROOT, config, semantic: { provider } }),
    );
  });

  test.each([
    "(a+)+b",
    "+(a|aa)b",
    "{a,aa}+b",
    `${"[a]+".repeat(20)}b`,
    "*a*a*a*a*a*a*ab",
    "**/a/**/a/**/a/**/a/**/a/**/a/**/a/b",
  ])("the pattern %s in a configuration", async (glob) => {
    const name = `${"a".repeat(60)}/${"a/".repeat(30)}CLAUDE.md`;
    await quick(async () => {
      try {
        await lintTree({ [name]: "x" }, parseConfig(JSON.stringify({ ignore: [glob] })));
      } catch (error) {
        expect(String(error)).toMatch(/ignore\.0: (?:has too many|may not use)/);
      }
    });
  });

  test("the hardest patterns within the limits end too", async () => {
    const deep = `${"a/".repeat(60)}${"a".repeat(200)}/CLAUDE.md`;
    const patterns = [
      "*a*a*b",
      "**/*a*a*b/**/*a*a*b",
      "**/a/**/a/**/a/**/b",
      "{a,aa}{a,aa}{a,aa}{a,aa}b",
      "**/*a*a/**/*a*a/**/*b",
    ];
    const config = parseConfig(JSON.stringify({ ignore: patterns }));
    await quick(() => lintTree({ [deep]: "x" }, config));
  });

  test.each([
    ["stars in many folders", "**/*a*a*a/**/*a*a*a/**/*a*a*a/**/*a*a*b", `${"a".repeat(20)}/`.repeat(8)],
    ["empty quotes", `{a,[a]""+}""+b`, "a".repeat(60)],
    ["a slash inside braces", "*a*a*a{/,a}*a*a*a{/,a}*a*a*a{/,a}*a*a*a{/,a}*a*a*ab", "a".repeat(60)],
    ["a slash inside brackets", "*a*a*a[^/]*a*a*a[^/]*a*a*a[^/]*a*a*ab", "a".repeat(60)],
    ["many lists", `${"{a,aa,aaa,aaaa,aaaaa,aaaaaa}".repeat(4)}*a*a*b`, "a".repeat(200)],
  ])("a pattern with %s", async (_, glob, folder) => {
    await quick(async () => {
      try {
        await lintTree(
          { [`${folder}/CLAUDE.md`.replace("//", "/")]: "x" },
          parseConfig(JSON.stringify({ ignore: [glob] })),
        );
      } catch (error) {
        expect(String(error)).toMatch(/ignore\.0: (?:has too many|may not use)/);
      }
    });
  });

  test("ordinary patterns still work", () => {
    const globs = [
      "**/*.md",
      "docs/**",
      "packages/*/src/**/*.{md,mdc}",
      "**/a/**/b/**/*.test.*",
      "!x",
      "[ab]*.md",
      "c++/**",
    ];
    expect(parseConfig(JSON.stringify({ ignore: globs, include: globs })).ignore).toEqual(globs);
  });
});

describe("an odd file or link does not hide the other problems", () => {
  const broken = "@gone.md";

  test("a link that may not be looked at", async () => {
    class Strict extends MemoryHost {
      override async realPath(path: string) {
        if (path.includes("\0")) throw Object.assign(new Error("null byte"), { code: "ERR_INVALID_ARG_VALUE" });
        return super.realPath(path);
      }
    }
    const host = new Strict({ "CLAUDE.md": `${broken}\n\n[y](a%00b.md)\n` });
    const { diagnostics, skipped } = await lint({ host, root: ROOT });
    expect(brief(diagnostics)).toEqual(["CLAUDE.md:1:1 broken-reference"]);
    expect(skipped).toEqual([]);
  });

  test("one entry that cannot be read does not hide the rest of its folder", async () => {
    class Locked extends MemoryHost {
      override async realPath(path: string) {
        if (path.endsWith("/locked")) throw new Error("denied");
        return super.realPath(path);
      }
    }
    const host = new Locked({ locked: { link: "/repo/a" }, "a/b/c/CLAUDE.md": broken, "CLAUDE.md": broken });
    const { diagnostics, skipped } = await lint({ host, root: ROOT });
    expect(brief(diagnostics)).toEqual(["CLAUDE.md:1:1 broken-reference", "a/b/c/CLAUDE.md:1:1 broken-reference"]);
    expect(skipped).toEqual([{ path: "locked", reason: "denied" }]);
  });

  test("a file that could not be checked stays named when another file imports it", async () => {
    const tree = { "CLAUDE.md": "@AGENTS.md", "AGENTS.md": "x".repeat(4 * 1024 * 1024 + 1) };
    const { files, skipped } = await lintTree(tree);
    expect(files.map(({ path }) => path)).toEqual(["CLAUDE.md"]);
    expect(skipped.map(({ path, kind }) => `${path} ${kind}`)).toEqual(["AGENTS.md agents-md"]);
  });

  test("a file that could not be checked is named, and not counted as checked", async () => {
    const tree = {
      "CLAUDE.md": `${">".repeat(12_000)}a\n`,
      "AGENTS.md": "x".repeat(4 * 1024 * 1024 + 1),
      "GEMINI.md": "x",
    };
    const { files, skipped } = await lintTree(tree);
    expect(files.map(({ path }) => path)).toEqual(["GEMINI.md"]);
    expect(skipped.map(({ path, kind }) => `${path} ${kind}`)).toEqual([
      "AGENTS.md agents-md",
      "CLAUDE.md claude-memory",
    ]);
  });
});

test("a message cannot carry control characters from a configuration", () => {
  const parse = () => parseConfig('{ "\\u001b[2J\\n::error::x": 1 }');
  expect(parse).toThrow(/Unrecognized key/);
  try {
    parse();
  } catch (error) {
    expect(String(error)).not.toContain("\u001b");
    expect(String(error)).not.toContain("\n::error");
  }
});

describe("a .gitignore cannot hang the tool", () => {
  const links = Array.from({ length: 1000 }, (_, index) => `[x](${"a".repeat(60)}/${index}/${"a/".repeat(30)}b.md)`);
  const deep = `${"a/".repeat(1000)}b.md`;
  test.each([
    ["many stars", "*a*a*a*a*a*a*a*b\n".repeat(20_000), links.join("\n\n")],
    ["many folders", `${"**/a/".repeat(60)}*a*a*c\n`.repeat(1000), links.join("\n\n")],
    ["open brackets", `${"[".repeat(900)}\n`.repeat(500), "[x](a.md)"],
    ["a long path", "a/**/a/**/a/**/c\n*a*b\n".repeat(5000), `[x](${deep})`],
    ["a very long line", "*a".repeat(250_000), "[x](aaaa.md)"],
    ["more than it may hold", "c\n".repeat(400_000), "[x](a.md)"],
  ])("with %s", async (_, ignore, text) => {
    const { diagnostics } = await quick(() => lintTree({ "CLAUDE.md": text, ".gitignore": ignore }));
    // Whatever was not looked at stays an error.
    const missing = diagnostics.filter(({ ruleId }) => ruleId === "broken-reference");
    expect(new Set(missing.map(({ severity }) => severity))).toEqual(new Set(["error"]));
  });
});
