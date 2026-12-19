import { describe, expect, test } from "vitest";
import { DEFAULT_CONFIG, instructionKind, lint } from "../src/index.js";
import { brief, lintTree, MemoryHost, ROOT, textAt } from "./memory-host.js";

describe("broken-reference", () => {
  test("reports missing links and imports, and points at the exact text", async () => {
    const text = "# Guide\n\nRead [setup](docs/setup.md) and @docs/style.md first.\n";
    const { diagnostics } = await lintTree({ "CLAUDE.md": text });
    expect(brief(diagnostics)).toEqual(["CLAUDE.md:3:14 broken-reference", "CLAUDE.md:3:33 broken-reference"]);
    expect(diagnostics.map((found) => textAt(text, found))).toEqual(["docs/setup.md", "@docs/style.md"]);
  });

  test("keeps positions right with CRLF, a byte-order mark, tabs, emoji and CJK", async () => {
    const text = "\uFEFF# 標題\r\n\r\n\t\r\n- 😀 漢字 @missing.md\r\n";
    const { diagnostics } = await lintTree({ "CLAUDE.md": text });
    expect(diagnostics.map((found) => found.range)).toEqual([{ line: 3, character: 8, endLine: 3, endCharacter: 19 }]);
    expect(diagnostics.map((found) => textAt(text, found))).toEqual(["@missing.md"]);
  });

  test("accepts references that resolve, from the folder of the file", async () => {
    const { diagnostics } = await lintTree({
      "packages/api/CLAUDE.md": "@./notes.md [root](../../README.md) [folder](../api)\n",
      "packages/api/notes.md": "Notes",
      "README.md": "Hi",
    });
    expect(diagnostics).toEqual([]);
  });

  test("does not report packages, people, e-mail addresses or code", async () => {
    const text =
      "Use @types/node and @scope/pkg. Ask @alice or a@b.md.\n\n```\n@gone.md [x](gone.md)\n```\n`@gone.md`\n";
    expect((await lintTree({ "CLAUDE.md": text })).diagnostics).toEqual([]);
  });

  test("does not read @path as an import in tools that have none", async () => {
    const { diagnostics } = await lintTree({ ".cursorrules": "@gone.md", ".cursor/rules/a.mdc": "@gone.md" });
    expect(diagnostics).toEqual([]);
  });

  test("says so when a link would work from the workspace root", async () => {
    const { diagnostics } = await lintTree({
      ".github/copilot-instructions.md": "[style](docs/style.md)",
      "docs/style.md": "x",
    });
    expect(diagnostics[0]?.message).toContain("exists at the workspace root");
  });

  test("marks the target of a link whose label is the same text", async () => {
    const text = "See [docs/setup.md](docs/setup.md).\n";
    expect(brief((await lintTree({ "CLAUDE.md": text })).diagnostics)).toEqual(["CLAUDE.md:1:21 broken-reference"]);
  });

  test("marks the target of a link whose title repeats it", async () => {
    const tree = { "CLAUDE.md": '[x](docs/a.md "see docs/a.md here")\n\n![docs/b.png](docs/b.png)\n\n[c.md]: c.md\n' };
    expect(brief((await lintTree(tree)).diagnostics)).toEqual([
      "CLAUDE.md:1:5 broken-reference",
      "CLAUDE.md:3:15 broken-reference",
      "CLAUDE.md:5:9 broken-reference",
    ]);
  });

  test("marks the target of a link in angle brackets, with escapes, and around an image", async () => {
    const text = "---\na: 1\n---\n[x](<a b.md>)\n\n[y](c\\_d.md)\n\n[![i](i.png)](e.md)\n";
    const { diagnostics } = await lintTree({ ".claude/rules/r.md": text });
    expect(diagnostics.map((found) => textAt(text, found))).toEqual(["a b.md", "c\\_d.md", "i.png", "e.md"]);
  });

  test("resolves from the real file or from the link to it, whichever works", async () => {
    const { diagnostics } = await lintTree({
      "shared/rules/a.md": "[style](../style.md) [gone](../gone.md)",
      "shared/style.md": "x",
      ".claude/rules": { link: "/repo/shared/rules" },
      ".github/copilot-instructions.md": { link: "/repo/AGENTS.md" },
      "AGENTS.md": "[style](shared/style.md)",
    });
    expect(brief(diagnostics)).toEqual([".claude/rules/a.md:1:29 broken-reference"]);
  });

  test("does not take a template or a commented example for an import", async () => {
    const text = "Read @docs/{feature}.md and @docs/*.md.\n\n<div>\n<!-- @gone.md -->\n</div>\n";
    expect((await lintTree({ "CLAUDE.md": text })).diagnostics).toEqual([]);
  });

  test("does not expect imports in files that no tool expands them in", async () => {
    const tree = { "AGENTS.override.md": "@gone.md", "AGENTS.local.md": "@gone.md" };
    expect((await lintTree(tree)).diagnostics).toEqual([]);
  });

  test("checks imports inside imported files", async () => {
    const { diagnostics } = await lintTree({ "CLAUDE.md": "@docs/a.md", "docs/a.md": "@b.md" });
    expect(brief(diagnostics)).toEqual(["docs/a.md:1:1 broken-reference"]);
  });
});

describe("outside-workspace", () => {
  test("reports references that leave the workspace and never opens them", async () => {
    const { diagnostics, host } = await lintTree({
      "CLAUDE.md": "@../secret.md [up](../../etc/passwd.txt) @~/notes.md @linked.md",
      "linked.md": { link: "/elsewhere/real.md" },
      "/secret.md": "private",
      "/elsewhere/real.md": "private",
    });
    expect(diagnostics.map((found) => `${found.ruleId} ${found.severity}`)).toEqual(
      Array(4).fill("outside-workspace info"),
    );
    expect(host.opened).toEqual(["/repo/CLAUDE.md"]);
  });

  test("does not read an instruction file that is a symlink to the outside", async () => {
    const { diagnostics, files, host } = await lintTree({
      "CLAUDE.md": { link: "/elsewhere/CLAUDE.md" },
      "/elsewhere/CLAUDE.md": "@gone.md",
    });
    expect(brief(diagnostics)).toEqual(["CLAUDE.md:1:1 outside-workspace"]);
    expect(files).toEqual([]);
    expect(host.opened).toEqual([]);
  });
});

test("mentions a linked folder of instructions that leads outside, and one that leads nowhere", async () => {
  const { diagnostics, skipped, host } = await lintTree({
    ".claude/rules/shared": { link: "/home/shared" },
    "/home/shared/a.md": "private",
    ".cursor/rules": { link: "/gone" },
    "data/big": { link: "/home/shared" },
  });
  expect(brief(diagnostics)).toEqual([".claude/rules/shared:1:1 outside-workspace"]);
  expect(diagnostics[0]?.message).toContain("This folder is a symlink to a path outside the workspace");
  expect(skipped).toEqual([{ path: ".cursor/rules", reason: "The symlink points to nothing" }]);
  expect(host.opened).toEqual([]);
});

describe("imports", () => {
  test("reports a loop once, at the import that closes it", async () => {
    const { diagnostics } = await lintTree({
      "CLAUDE.md": "@AGENTS.md",
      "AGENTS.md": "Intro\n\n@docs/a.md",
      "docs/a.md": "@../CLAUDE.md",
    });
    expect(diagnostics.map((found) => found.ruleId)).toEqual(["import-cycle"]);
    expect(diagnostics[0]?.message).toMatch(/ -> .* -> .* -> /);
  });

  test("reports a file that imports itself", async () => {
    const { diagnostics } = await lintTree({ "CLAUDE.md": "@./CLAUDE.md" });
    expect(diagnostics.map((found) => found.message)).toEqual(["This file imports itself."]);
  });

  test("importing one file twice is not a loop", async () => {
    const tree = { "CLAUDE.md": "@a.md @b.md", "a.md": "@c.md", "b.md": "@c.md", "c.md": "x" };
    expect((await lintTree(tree)).diagnostics).toEqual([]);
  });

  /** entry -> f1 -> f2 -> ... with `length` files after the entry. */
  const chain = (entry: string, length: number): Record<string, string> => {
    const tree: Record<string, string> = { [entry]: "@f1.md" };
    for (let i = 1; i <= length; i++) tree[`f${i}.md`] = i < length ? `@f${i + 1}.md` : "end";
    return tree;
  };

  test("allows Claude Code's four hops and reports the fifth", async () => {
    expect((await lintTree(chain("CLAUDE.md", 4))).diagnostics).toEqual([]);
    const { diagnostics } = await lintTree(chain("CLAUDE.md", 6));
    expect(brief(diagnostics)).toEqual(["f4.md:1:1 import-depth"]);
    expect(diagnostics[0]?.message).toContain("f5.md is 5 imports away from CLAUDE.md");
  });

  test("uses Gemini CLI's own limit of five", async () => {
    expect((await lintTree(chain("GEMINI.md", 5))).diagnostics).toEqual([]);
    expect(brief((await lintTree(chain("GEMINI.md", 6))).diagnostics)).toEqual(["f5.md:1:1 import-depth"]);
  });

  test("judges a file by its shortest import path", async () => {
    const tree = { ...chain("CLAUDE.md", 5), "CLAUDE.md": "@f1.md @f5.md" };
    expect((await lintTree(tree)).diagnostics).toEqual([]);
  });

  test("an unreadable import is listed, and the other imports are still checked", async () => {
    const { diagnostics, skipped } = await lintTree({
      "CLAUDE.md": "@big.md @small.md",
      "big.md": "x".repeat(4 * 1024 * 1024 + 1),
      "small.md": "@gone.md",
    });
    expect(brief(diagnostics)).toEqual(["small.md:1:1 broken-reference"]);
    expect(skipped).toEqual([{ path: "big.md", reason: expect.stringContaining("larger than 4 MiB") }]);
  });
});

describe("oversized", () => {
  const lines = (count: number) => "line\n".repeat(count);

  test("applies each tool's documented guidance", async () => {
    const { diagnostics } = await lintTree({
      "CLAUDE.md": lines(201),
      "ok/CLAUDE.md": lines(200),
      "AGENTS.md": "x".repeat(32 * 1024 + 1),
      ".cursor/rules/a.mdc": lines(501),
    });
    expect(brief(diagnostics)).toEqual([
      ".cursor/rules/a.mdc:501:1 oversized",
      "AGENTS.md:1:1 oversized",
      "CLAUDE.md:201:1 oversized",
    ]);
  });

  test("limits from the configuration replace the built-in ones", async () => {
    const limits = { "claude-memory": { maxTokens: 10 } };
    const { diagnostics } = await lintTree({ "CLAUDE.md": lines(300) }, { limits });
    expect(diagnostics.map((found) => found.message)).toEqual([
      "This file has about 375 tokens. The limit comes from your configuration.",
    ]);
  });
});

describe("empty-file", () => {
  test("reports blank files and frontmatter without instructions", async () => {
    const { diagnostics } = await lintTree({
      "AGENTS.md": " \r\n\t\n",
      "CLAUDE.md": "",
      ".cursor/rules/a.mdc": "---\nalwaysApply: true\n---\n\n",
    });
    expect(diagnostics.map((found) => found.ruleId)).toEqual(Array(3).fill("empty-file"));
  });
});

describe("invalid-frontmatter", () => {
  const check = async (path: string, yaml: string) => {
    const text = `---\n${yaml}\n---\nBody`;
    const { diagnostics } = await lintTree({ [path]: text });
    return diagnostics.map((found) => `${textAt(text, found)} | ${found.message}`);
  };

  test("points at the wrong value", async () => {
    expect(await check(".cursor/rules/a.mdc", 'description: x\nalwaysApply: "yes"')).toEqual([
      '"yes" | Frontmatter field "alwaysApply" must be true or false.',
    ]);
    expect(await check(".devin/rules/a.md", "trigger: sometimes")).toEqual([
      'sometimes | Frontmatter field "trigger" must be one of always_on, glob, model_decision or manual.',
    ]);
  });

  test("names required fields that are missing", async () => {
    expect(await check(".claude/agents/a.md", "name: reviewer")).toEqual([
      '--- | Frontmatter field "description" is required.',
    ]);
    expect(await check(".github/skills/x/SKILL.md", "name: My Skill\ndescription: d")).toEqual([
      'My Skill | Frontmatter field "name" may only use lowercase letters, numbers and single hyphens.',
    ]);
  });

  test("reports every mistake of a file, not only the first", async () => {
    expect(await check(".github/skills/x/SKILL.md", "license: MIT")).toHaveLength(2);
  });

  test("leaves notes beside Claude Code's subagents alone", async () => {
    const tree = {
      ".claude/agents/README.md": "# Our agents",
      ".claude/agents/notes.md": "---\nmodel: opus\n---\nNotes",
    };
    expect((await lintTree(tree)).diagnostics).toEqual([]);
  });

  test("accepts what Claude Code and VS Code read although it is not strict YAML", async () => {
    expect(await check(".claude/commands/a.md", "argument-hint: [filename] [format]")).toEqual([]);
    expect(await check(".claude/skills/x/SKILL.md", "name: 3000\ndescription: Triggers include: X, Y")).toEqual([]);
    expect(await check(".claude/agents/a.md", "name: a\ndescription: Use it for: x: y\nmodel: opus")).toEqual([]);
    for (const path of ["a.instructions.md", "a.prompt.md", ".github/agents/a.agent.md"]) {
      expect(await check(path, "description: Python: style rules"), path).toEqual([]);
    }
    expect(await check(".claude/skills/x/SKILL.md", "user-invocable: No\ndisable-model-invocation: OFF")).toEqual([]);
  });

  test("still points at the right place after such a value", async () => {
    expect(await check("x.agent.md", "description: Python: style\nuser-invocable: maybe")).toEqual([
      'maybe | Frontmatter field "user-invocable" must be true or false.',
    ]);
    expect((await check(".claude/commands/a.md", 'description: a: b\nmodel: "x'))[0]).toContain("not valid YAML");
  });

  test("accepts the unquoted globs that Cursor writes itself", async () => {
    expect(await check(".cursor/rules/a.mdc", "globs: **/*.ts,*.tsx\nalwaysApply: false")).toEqual([]);
    expect(await check(".cursor/rules/a.mdc", "description:\nglobs:\nalwaysApply: true")).toEqual([]);
  });

  test("asks for quotes where the tool reads strict YAML", async () => {
    const [found] = await check(".claude/rules/a.md", "paths: **/*.ts");
    expect(found).toContain("Put quotes around");
  });

  test("reports broken YAML and a block that never closes", async () => {
    expect((await check(".claude/rules/a.md", 'paths: ["a'))[0]).toContain("not valid YAML");
    const { diagnostics } = await lintTree({ ".claude/rules/a.md": "---\npaths: a\n\nBody" });
    expect(diagnostics.map((found) => found.message)).toEqual([expect.stringContaining("never closed")]);
  });

  test("requires frontmatter only where the tool does", async () => {
    const { diagnostics } = await lintTree({ ".github/skills/x/SKILL.md": "Body", ".claude/rules/a.md": "Body" });
    expect(brief(diagnostics)).toEqual([".github/skills/x/SKILL.md:1:1 invalid-frontmatter"]);
  });

  test("ignores fields it does not know", async () => {
    expect(await check(".claude/skills/x/SKILL.md", "description: d\nsome-new-field: [1]")).toEqual([]);
  });
});

describe("duplicate-heading", () => {
  test("reports repeated siblings and links to the first", async () => {
    const { diagnostics } = await lintTree({ "AGENTS.md": "# A\n\n## Testing\n\nx\n\n## testing\n\ny\n" });
    expect(brief(diagnostics)).toEqual(["AGENTS.md:7:1 duplicate-heading"]);
    expect(diagnostics[0]?.related?.range.line).toBe(2);
  });

  test("does not count headings inside quotes and lists", async () => {
    const text = "**Before:**\n\n> ## Release Notes\n\n**After:**\n\n> ## Release notes\n\n- # a\n- # a\n";
    expect((await lintTree({ "AGENTS.md": text })).diagnostics).toEqual([]);
  });

  test("compares headings by their words, also with emphasis", async () => {
    const { diagnostics } = await lintTree({ "AGENTS.md": "## **Testing**\n\nx\n\n## Testing\n\ny\n" });
    expect(diagnostics.map(({ message }) => message)).toEqual([
      'The heading "Testing" is already used on line 1. Merge the two sections or rename one.',
    ]);
  });

  test("allows the same heading under different parents", async () => {
    const text = "# A\n\n## API\n\n### Examples\n\n## CLI\n\n### Examples\n";
    expect((await lintTree({ "AGENTS.md": text })).diagnostics).toEqual([]);
  });
});

describe("secret-detected", () => {
  const secret = `gh${"p"}_a8Kd93mZq07LxPv52RtYw1BnCe64HsUja1b2`;

  test("never prints the value, in any message", async () => {
    const { diagnostics } = await lintTree({
      "AGENTS.md": `Token: ${secret}\n\n[x](docs/${secret}.md)\n\n# ${secret}\n\n# ${secret}\n`,
      ".claude/rules/a.md": `---\npaths: *${secret}\n---\nx`,
    });
    expect(new Set(diagnostics.map((found) => found.ruleId))).toEqual(
      new Set(["secret-detected", "broken-reference", "duplicate-heading", "invalid-frontmatter"]),
    );
    expect(JSON.stringify(diagnostics)).not.toContain(secret);
  });

  test("looks inside imported files, because they reach the model too", async () => {
    const { diagnostics } = await lintTree({ "CLAUDE.md": "@env.md", "env.md": secret });
    expect(brief(diagnostics)).toEqual(["env.md:1:1 secret-detected"]);
  });
});

describe("which files are checked", () => {
  test("skips dependency, build and ignored folders", async () => {
    const skipped = ["node_modules/x", ".git", "dist", "build", "out", ".venv", "vendor"];
    const tree = Object.fromEntries(skipped.map((folder) => [`${folder}/CLAUDE.md`, "@gone.md"]));
    const { files } = await lintTree({ ...tree, "src/CLAUDE.md": "x" }, { ignore: ["vendor/**"] });
    expect(files.map((file) => file.path)).toEqual(["src/CLAUDE.md"]);
  });

  test("skips the worktrees that Claude Code keeps in the repository", async () => {
    const path = ".claude/worktrees/pnpm-move/CLAUDE.md";
    const { files } = await lintTree({ "CLAUDE.md": "x", [path]: "@gone.md" });
    expect(files.map((file) => file.path)).toEqual(["CLAUDE.md"]);
    expect(instructionKind(path, DEFAULT_CONFIG)).toBeUndefined();
  });

  test("a pattern for more files finds hidden ones only when it names them", async () => {
    const tree = { ".env": "x", "a.txt": "x", ".team/b.txt": "x" };
    const kind = "instructions";
    const all = await lintTree(tree, { customGlobs: [{ glob: "**/*", kind }] });
    expect(all.files.map((file) => file.path)).toEqual(["a.txt"]);
    const named = await lintTree(tree, { customGlobs: [{ glob: ".team/*.txt", kind }] });
    expect(named.files.map((file) => file.path)).toEqual([".team/b.txt"]);
  });

  test("a single path gets the same answer as a scan", async () => {
    const config = { ...DEFAULT_CONFIG, ignore: ["vendor/**", "*.local.md"], include: ["**/*.md"] };
    const paths = ["CLAUDE.md", "a/AGENTS.md", "vendor/CLAUDE.md", "node_modules/x/CLAUDE.md", "CLAUDE.local.md"];
    const all = [...paths, ".cursorrules", "README.md", "build/AGENTS.md"];
    const { files } = await lintTree(Object.fromEntries(all.map((path) => [path, "x"])), config);
    expect(all.filter((path) => instructionKind(path, config))).toEqual(files.map((file) => file.path));
    expect(files.map((file) => file.path)).toEqual(["CLAUDE.md", "a/AGENTS.md"]);
  });

  test("uses include and customGlobs", async () => {
    const tree = { "CLAUDE.md": "x", "team/rules.md": "@gone.md", "team/CLAUDE.md": "x" };
    const customGlobs = [{ glob: "team/rules.md", kind: "claude-memory" }];
    const { files, diagnostics } = await lintTree(tree, { include: ["team/**"], customGlobs });
    expect(files.map((file) => file.path)).toEqual(["team/CLAUDE.md", "team/rules.md"]);
    expect(brief(diagnostics)).toEqual(["team/rules.md:1:1 broken-reference"]);
  });

  test("checks a file named directly even when no kind matches it", async () => {
    const { files } = await lintTree({ "notes.md": "x", "CLAUDE.md": "x" }, {}, ["/repo/notes.md"]);
    expect(files).toEqual([{ path: "notes.md", kind: "instructions", imports: [] }]);
  });

  test("accepts paths below a workspace that is itself reached through a link", async () => {
    const host = new MemoryHost({ "a/CLAUDE.md": "@gone.md", "/link": { link: "/repo" } });
    const check = (path: string) => lint({ host, root: "/link", config: DEFAULT_CONFIG, paths: [path] });
    for (const path of ["/link/a/CLAUDE.md", "/repo/a/CLAUDE.md", "/link/a", "/link"]) {
      expect(brief((await check(path)).diagnostics), path).toEqual(["a/CLAUDE.md:1:1 broken-reference"]);
    }
    await expect(check("/link/gone.md")).rejects.toThrow("/link/gone.md does not exist");
    await expect(check("/other/x.md")).rejects.toThrow("outside the workspace");
  });

  test("rejects paths that are missing or outside", async () => {
    await expect(lintTree({ "CLAUDE.md": "x" }, {}, ["/repo/gone"])).rejects.toThrow("does not exist");
    await expect(lintTree({ "CLAUDE.md": "x" }, {}, ["/other"])).rejects.toThrow("outside the workspace");
  });

  test("says so when a folder that was named has nothing to check", async () => {
    const tree = { "a/CLAUDE.md": "x", "b/CLAUDE.md": "@gone.md", "c/notes.txt": "x" };
    const named = ["/repo/a", "/repo/b", "/repo/c"];
    const { files, skipped } = await lintTree(tree, { ignore: ["b/**"] }, named);
    expect(files.map((file) => file.path)).toEqual(["a/CLAUDE.md"]);
    expect(skipped.map(({ path }) => path)).toEqual(["b", "c"]);
    expect(skipped[0]?.reason).toContain("the configuration ignores them");
    expect((await lintTree({ "readme.txt": "x" })).skipped).toEqual([]);
  });

  test("reports a problem once when CLAUDE.md is a symlink to AGENTS.md", async () => {
    const { diagnostics } = await lintTree({ "AGENTS.md": "[x](gone.md)", "CLAUDE.md": { link: "/repo/AGENTS.md" } });
    expect(brief(diagnostics)).toEqual(["AGENTS.md:1:5 broken-reference"]);
  });

  test("ends when a folder symlink points back to its parent", async () => {
    const { files } = await lintTree({ "docs/CLAUDE.md": "x", "docs/loop": { link: "/repo/docs" } });
    expect(files.map((file) => file.path)).toEqual(["docs/CLAUDE.md"]);
  });

  test("applies severity changes and switches rules off", async () => {
    const tree = { "CLAUDE.md": "@gone.md", "AGENTS.md": "" };
    const { diagnostics } = await lintTree(tree, { rules: { "broken-reference": "info", "empty-file": "off" } });
    expect(diagnostics.map((found) => `${found.ruleId} ${found.severity}`)).toEqual(["broken-reference info"]);
  });

  test("stops when the caller cancels", async () => {
    const host = new MemoryHost({ "CLAUDE.md": "x" });
    const options = { host, root: ROOT, config: DEFAULT_CONFIG, signal: AbortSignal.abort() };
    await expect(lint(options)).rejects.toThrow(/abort/i);
  });
});
