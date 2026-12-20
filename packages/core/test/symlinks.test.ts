// Links in files and folders that are symlinks. Tools differ in where they start, so both places count.
import { describe, expect, test } from "vitest";
import { brief, lintTree, type Tree } from "./memory-host.js";

const SKILL = "---\nname: add\ndescription: x\n---\n";

/** What is reported, with its level, and which files were opened. */
async function check(tree: Tree) {
  const { diagnostics, host } = await lintTree(tree);
  return { found: brief(diagnostics).map((text, index) => `${text} ${diagnostics[index]?.severity}`), host };
}

describe("a folder of skills that is a symlink", () => {
  const tree = (text: string): Tree => ({
    "skills/add/SKILL.md": SKILL + text,
    "docs/a.md": "x",
    ".agents/skills": { link: "/repo/skills" },
    ".claude/skills": { link: "/repo/skills" },
  });

  test("links start from the real folder too, and a missing target is reported once", async () => {
    const { found } = await check(tree("[a](../../docs/a.md) [b](../../docs/gone.md)"));
    expect(found).toEqual(["skills/add/SKILL.md:5:26 broken-reference error"]);
  });

  test("the same holds when only the linked folder is checked", async () => {
    const { diagnostics } = await lintTree(tree("[a](../../docs/a.md) [b](../../docs/gone.md)"), {}, [
      "/repo/.agents/skills",
    ]);
    expect(brief(diagnostics)).toEqual([".agents/skills/add/SKILL.md:5:26 broken-reference"]);
  });

  test("a link through several symlinks ends at the real folder", async () => {
    const { found } = await check({
      "shared/ai/skills/add/SKILL.md": `${SKILL}[a](../../docs/a.md) [b](../../docs/gone.md)`,
      "shared/ai/docs/a.md": "x",
      ".agents/skills": { link: "/repo/shared/ai/skills" },
      ".claude/skills": { link: "/repo/.agents/skills" },
    });
    expect(found).toEqual(["shared/ai/skills/add/SKILL.md:5:26 broken-reference error"]);
  });

  test("a link that leaves the workspace from the real folder is no broken link", async () => {
    const { found, host } = await check({ ...tree("[a](../../../notes.md)"), "/notes.md": "private" });
    expect(found).toEqual(["skills/add/SKILL.md:5:5 outside-workspace info"]);
    expect(host.opened).not.toContain("/notes.md");
  });
});

describe("imports and symlinks", () => {
  test("an import starts from the real file too, at every step", async () => {
    const { found, host } = await check({
      "CLAUDE.md": { link: "/repo/shared/agents/CLAUDE.md" },
      "shared/agents/CLAUDE.md": "@../more/a.md",
      "shared/more/a.md": "@b.md @gone.md",
      "shared/more/b.md": "x",
    });
    expect(found).toEqual(["shared/more/a.md:1:7 broken-reference error"]);
    expect(host.opened).toContain("/repo/shared/more/b.md");
  });

  test("an import that leads outside through nested symlinks is never opened", async () => {
    const { found, host } = await check({
      "CLAUDE.md": "@first/secret.md [x](first/secret.md)",
      first: { link: "/repo/second" },
      second: { link: "/elsewhere" },
      "/elsewhere/secret.md": "private",
    });
    expect(found).toEqual(["CLAUDE.md:1:1 outside-workspace info", "CLAUDE.md:1:22 outside-workspace info"]);
    expect(host.opened).toEqual(["/repo/CLAUDE.md"]);
  });

  test("whether something exists outside the workspace makes no difference", async () => {
    const { found, host } = await check({
      "CLAUDE.md": "@linked/gone.md [x](linked/gone.md)",
      linked: { link: "/elsewhere" },
      "/elsewhere/secret.md": "private",
    });
    expect(found).toEqual(["CLAUDE.md:1:1 outside-workspace info", "CLAUDE.md:1:21 outside-workspace info"]);
    expect(host.opened).toEqual(["/repo/CLAUDE.md"]);
  });
});
