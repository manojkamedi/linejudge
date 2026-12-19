import { describe, expect, test } from "vitest";
import { GitIgnore } from "../src/gitignore.js";
import { DEFAULT_CONFIG, lint } from "../src/index.js";
import { lintTree, MemoryHost, ROOT, type Tree } from "./memory-host.js";

/** The level and the message of each finding. */
async function found(tree: Tree) {
  return (await lintTree(tree)).diagnostics.map(({ severity, message }) => `${severity}: ${message}`);
}

describe("a missing target that Git ignores", () => {
  test("is information and says why, as in a skill that downloads its references", async () => {
    const tree = {
      "skills/migrate/SKILL.md": "---\nname: migrate\ndescription: x\n---\n[log](references/log.txt)",
      "skills/migrate/.gitignore": "# made by the skill\nreferences/\n",
    };
    expect(await found(tree)).toEqual([
      'info: The linked file "references/log.txt" does not exist here. skills/migrate/.gitignore ignores it on line 2, so it is probably created later.',
    ]);
  });

  test("is information for an import too", async () => {
    const tree = { "CLAUDE.md": "@docs/local.md", ".gitignore": "*.local.md\n/docs/local.md\n" };
    expect(await found(tree)).toEqual([
      'info: The import "@docs/local.md" does not exist here. .gitignore ignores it on line 2, so it is probably created later.',
    ]);
  });

  test("stays an error when no pattern covers it", async () => {
    const tree = {
      "CLAUDE.md": "[a](docs/gone.md) @b.md",
      ".gitignore": "gone.md/\n/gone.md\ndoc/\n#b.md\n",
      "other/.gitignore": "*",
    };
    expect(await found(tree)).toEqual([
      'error: The linked file "docs/gone.md" does not exist.',
      'error: The import "@b.md" does not exist. Claude Code looks for b.md.',
    ]);
  });

  test("follows the nearest file and the last pattern", async () => {
    const tree = {
      "a/CLAUDE.md": "[1](out/x.md) [2](out/keep.md) [3](gen/x.md) [4](y.log)",
      ".gitignore": "*.log\n/a/out/*\n!keep.md\n",
      "a/.gitignore": "gen\n!*.log\n",
    };
    expect((await found(tree)).map((text) => text.slice(0, 5))).toEqual(["info:", "error", "info:", "error"]);
  });

  test("cannot be brought back from an ignored folder", async () => {
    const tree = {
      "CLAUDE.md": "[x](out/keep.md)",
      ".gitignore": "out/\n!out/keep.md\n",
      "out/.gitignore": "!keep.md",
    };
    expect((await found(tree))[0]).toContain(".gitignore ignores it on line 1");
  });

  test("stays information when the configuration gives the rule a level, and can be switched off", async () => {
    const tree = { "CLAUDE.md": "@out/a.md @gone.md", ".gitignore": "out" };
    const levels = async (level: "error" | "warning" | "off") =>
      (await lintTree(tree, { rules: { "broken-reference": level } })).diagnostics.map(({ severity }) => severity);
    expect(await levels("error")).toEqual(["info", "error"]);
    expect(await levels("warning")).toEqual(["info", "warning"]);
    expect(await levels("off")).toEqual([]);
  });

  test("is looked for where the symlinks lead", async () => {
    const tree = {
      "skills/a/SKILL.md": "---\nname: a\ndescription: x\n---\n[x](out/x.md)",
      "skills/.gitignore": "out/",
      ".agents/skills": { link: "/repo/skills" },
    };
    const { diagnostics } = await lintTree(tree, {}, ["/repo/.agents/skills"]);
    expect(diagnostics[0]).toMatchObject({ severity: "info", message: expect.stringContaining("skills/.gitignore") });
  });
});

test("hundreds of ignored targets with an ordinary .gitignore stay within the limit", async () => {
  const links = Array.from({ length: 1000 }, (_, index) => `[x](packages/app/dist/a${index}.md)`).join("\n\n");
  const patterns = Array.from({ length: 150 }, (_, index) =>
    index % 3 ? `/packages/p${index}/out/` : `*.tmp${index}`,
  );
  const { diagnostics } = await lintTree({ "CLAUDE.md": links, ".gitignore": `${patterns.join("\n")}\ndist\n` });
  const missing = diagnostics.filter(({ ruleId }) => ruleId === "broken-reference");
  expect(missing.map(({ severity }) => severity)).toEqual(Array(1000).fill("info"));
});

describe("which .gitignore files are read", () => {
  test("only when something is missing", async () => {
    const { host } = await lintTree({ "CLAUDE.md": "[x](a.md)", "a.md": "x", ".gitignore": "*" });
    expect(host.opened).toEqual(["/repo/CLAUDE.md"]);
  });

  test("none outside the workspace, above it or through a link", async () => {
    const { diagnostics, host } = await lintTree({
      "CLAUDE.md": "[x](gone.md) [y](linked/gone.md)",
      ".gitignore": { link: "/elsewhere/.gitignore" },
      linked: { link: "/elsewhere" },
      "/elsewhere/.gitignore": "*",
      "/.gitignore": "*",
    });
    expect(diagnostics.map(({ ruleId }) => ruleId)).toEqual(["broken-reference", "outside-workspace"]);
    expect(host.opened).toEqual(["/repo/CLAUDE.md"]);
  });

  test("one that cannot be read changes nothing", async () => {
    class Locked extends MemoryHost {
      override async readFile(path: string) {
        if (path.endsWith(".gitignore")) throw new Error("denied");
        return super.readFile(path);
      }
    }
    const host = new Locked({ "CLAUDE.md": "[x](gone.md)", ".gitignore": "*" });
    const { diagnostics } = await lint({ host, root: ROOT, config: DEFAULT_CONFIG });
    expect(diagnostics.map(({ severity }) => severity)).toEqual(["error"]);
  });
});

// Every answer here is the one of `git check-ignore`.
describe("patterns", () => {
  test.each([
    ["foo", ["foo", "a/foo", "foo/x"], ["foo.md", "afoo"]],
    ["/foo", ["foo", "foo/x"], ["a/foo"]],
    ["foo/", ["foo/x", "a/foo/x"], ["foo", "a/foo"]],
    ["a/b", ["a/b", "a/b/c"], ["x/a/b"]],
    ["*.txt", ["a.txt", "b/.txt"], ["a.txt2"]],
    ["a/*", ["a/b", "a/.b"], ["a", "b/a/c"]],
    ["a/**", ["a/b", "a/b/c"], ["a", "b/a/c"]],
    ["**/b", ["b", "x/y/b"], ["xb"]],
    ["a/**/b", ["a/b", "a/x/b", "a/x/y/b"], ["a/xb", "x/a/b"]],
    ["a**b", ["ab", "x/axb"], ["a/b"]],
    ["f?o[0-9]", ["fxo1"], ["fo1", "fxoa"]],
    ["[!a]x", ["bx"], ["ax"]],
    ["v[[:digit:]]", ["v1"], ["vd", "v:"]],
    ["\\!a", ["!a"], ["a"]],
    ["\\#a", ["#a"], ["a"]],
    ["\\a[\\d]", ["ad"], ["a1"]],
    ["\\\\a", [], ["a"]],
    ["{a,b}", ["{a,b}"], ["a", "b"]],
    ["[*", [], ["[a", "a"]],
    ["a  ", ["a"], ["a  "]],
    ["a\\ ", ["a "], ["a"]],
    ["a\r", ["a"], []],
    ["", [], ["a"]],
    ["/", [], ["a"]],
    ["*\n!*/\n!*.md", ["a/b.txt"], ["a/b.md"]],
  ])("%j", async (text, ignored, others) => {
    const gitIgnore = new GitIgnore(new MemoryHost({ ".gitignore": text }), ROOT);
    const isIgnored = async (path: string) => (await gitIgnore.find(path, "", false)) !== null;
    for (const path of ignored) expect(await isIgnored(path), path).toBe(true);
    for (const path of others) expect(await isIgnored(path), path).toBe(false);
  });
});
