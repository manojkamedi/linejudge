import { describe, expect, test } from "vitest";
import { brief, lintTree, type Tree, textAt } from "./memory-host.js";

const MANIFEST = JSON.stringify({ scripts: { build: "tsc", test: "vitest", "lint:fix": "biome" } });
const found = async (tree: Tree) => brief((await lintTree(tree)).diagnostics);

describe("missing-script", () => {
  test("reports a script that package.json does not have, and points at the command", async () => {
    const text = "# Commands\n\nRun `npm run lint` and `npm run build`.\n\n```sh\npnpm run typecheck\nnpm test\n```\n";
    const { diagnostics } = await lintTree({ "CLAUDE.md": text, "package.json": MANIFEST });
    expect(brief(diagnostics)).toEqual(["CLAUDE.md:3:6 missing-script", "CLAUDE.md:6:1 missing-script"]);
    expect(diagnostics.map((item) => textAt(text, item))).toEqual(["npm run lint", "pnpm run typecheck"]);
    expect(diagnostics[0]?.message).toBe(
      'package.json has no script "lint", so this command fails. It has: build, test, lint:fix.',
    );
    expect(diagnostics[0]?.severity).toBe("warning");
  });

  test("knows the scripts of every package.json up to the root", async () => {
    const tree = {
      "api/AGENTS.md": "`npm run dev`, `npm run build`, `npm run gone`",
      "api/package.json": '{ "scripts": { "dev": "x" } }',
      "package.json": MANIFEST,
    };
    expect(await found(tree)).toEqual(["api/AGENTS.md:1:34 missing-script"]);
  });

  test.each([
    ["no package.json", { "CLAUDE.md": "`npm run gone`" }],
    ["workspaces", { "CLAUDE.md": "`npm run gone`", "package.json": '{ "workspaces": ["packages/*"] }' }],
    ["a pnpm workspace", { "CLAUDE.md": "`npm run gone`", "package.json": "{}", "pnpm-workspace.yaml": "x" }],
    ["a broken package.json", { "CLAUDE.md": "`npm run gone`", "package.json": "{" }],
    ["a package.json outside", { "CLAUDE.md": "`npm run gone`", "package.json": { link: "/else/package.json" } }],
    [
      "a skill",
      { ".claude/skills/x/SKILL.md": "---\nname: x\ndescription: y\n---\n`npm run gone`", "package.json": "{}" },
    ],
  ] satisfies Array<[string, Tree]>)("stays silent with %s", async (_, tree) => {
    expect(await found(tree)).toEqual([]);
  });

  test.each([
    "npm run gone in prose",
    "`cd web && npm run gone`",
    "`npm run gone -w web`",
    "`npm --prefix web run gone`",
    "`pnpm --filter web run gone`",
    "`npm run gone --if-present`",
    "In another package: `npm run gone --workspace=web`",
    "Never use `npm run gone`.",
    "There is no `npm run gone`.",
    "Use pnpm instead of `npm run gone`.",
    "`npm run <script>` `npm run test:*` `npm run` `npm run env`",
    "`yarn run gone` `bun run gone.ts` `pnpm gone` `cnpm run gone`",
    "```sh\ncd web\nnpm run gone\n```",
    "```sh\n# npm run gone\n```",
    "```js\nexec('npm run gone')\n```",
    "<!-- npm run gone -->\ntext",
  ])("does not report %j", async (text) => {
    expect(await found({ "CLAUDE.md": text, "package.json": MANIFEST })).toEqual([]);
  });
});
