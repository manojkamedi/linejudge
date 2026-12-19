// The whole extension, in a stand-in editor.
import { renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Range, state, user, window } from "./fake-vscode.js";

vi.mock("vscode", () => import("./fake-vscode.js"));
const { conflict, Session, vague } = await import("./session.js");

let session: InstanceType<typeof Session>;
beforeEach(() => {
  session = new Session();
});
afterEach(() => {
  vi.unstubAllGlobals();
  session.end();
});

const problems = (...expected: string[]) =>
  vi.waitFor(() => expect(state.problems()).toEqual(expected), { timeout: 3000, interval: 20 });
const told = () => window.setStatusBarMessage.mock.calls.map(([text]) => text as string);
const errors = () => window.showErrorMessage.mock.calls.map(([text]) => text as string);

describe("offline findings", () => {
  const imports = {
    "repo/CLAUDE.md": "# Rules\n\nRead @docs/setup.md first.\n",
    "repo/docs/setup.md": "# Setup\n\nThen read @missing.md too.\n",
  };

  test("in an imported file go away when that file is fixed", async () => {
    session.folders(imports);
    session.start();
    session.open("repo/CLAUDE.md");
    await problems("repo/docs/setup.md:3 broken-reference");
    user.replace(session.open("repo/docs/setup.md"), " @missing.md", " this");
    await problems();
  });

  test("in an imported file go away when the import is removed", async () => {
    session.folders(imports);
    session.start();
    const claude = session.open("repo/CLAUDE.md");
    await problems("repo/docs/setup.md:3 broken-reference");
    user.replace(claude, "Read @docs/setup.md first.", "Use npm.");
    await problems();
  });

  test("stay for a file that was closed, while another one is checked", async () => {
    session.folders({ ...imports, "repo/pkg/AGENTS.md": "Read @nothing.md first.\n" });
    session.start();
    const claude = session.open("repo/CLAUDE.md");
    await problems("repo/docs/setup.md:3 broken-reference");
    user.close(claude);
    session.open("repo/pkg/AGENTS.md");
    await problems("repo/docs/setup.md:3 broken-reference", "repo/pkg/AGENTS.md:1 broken-reference");
  });

  test("are still found when the tab of a deleted file is open", async () => {
    session.folders({ "repo/CLAUDE.md": "Use npm.\n", "repo/AGENTS.md": "Use npm.\n" });
    session.start();
    const agents = session.open("repo/AGENTS.md");
    session.open("repo/CLAUDE.md");
    rmSync(join(session.base, "repo/CLAUDE.md"));
    user.replace(agents, "Use npm.", "Read @nothing.md first.");
    await problems("repo/AGENTS.md:1 broken-reference");
  });

  test("are still found when an open file is linked from outside the folder", async () => {
    session.folders({ "repo/AGENTS.md": "Use npm.\n", "repo/.claude/note.txt": "" });
    session.write("shared/style.md", "Use tabs.\n");
    symlinkSync(join(session.base, "shared"), join(session.base, "repo/.claude/rules"), "junction");
    session.start();
    session.open("repo/.claude/rules/style.md");
    user.replace(session.open("repo/AGENTS.md"), "Use npm.", "Read @nothing.md first.");
    await problems("repo/AGENTS.md:1 broken-reference");
  });

  test("go away when the configuration ignores the file", async () => {
    session.folders({ "repo/vendor/AGENTS.md": "Read @nothing.md first.\n" });
    session.start();
    session.open("repo/vendor/AGENTS.md");
    await problems("repo/vendor/AGENTS.md:1 broken-reference");
    user.onDisk("create", session.write("repo/linejudge.config.json", '{ "ignore": ["vendor/**"] }'));
    await problems();
  });

  test("go away in every file when their rule is turned off", async () => {
    session.folders({ "repo/a/AGENTS.md": "Read @nothing.md.\n", "repo/b/AGENTS.md": "Read @nothing.md.\n" });
    session.start();
    await session.run("checkWorkspace");
    await problems("repo/a/AGENTS.md:1 broken-reference", "repo/b/AGENTS.md:1 broken-reference");
    const [fix] = await user.lightBulb(session.open("repo/a/AGENTS.md"), new Range(0, 6, 0, 8));
    expect(fix?.title).toBe("Turn off broken-reference in linejudge.config.json");
    if (fix) user.apply(fix);
    await problems();
  });

  test("go away with their file, however it was removed", async () => {
    const broken = "Read @nothing.md first.\n";
    const names = ["repo/a/AGENTS.md", "repo/b/AGENTS.md", "repo/c/AGENTS.md", "repo/d/AGENTS.md"];
    session.folders(Object.fromEntries(names.map((name) => [name, broken])));
    session.start();
    await session.run("checkWorkspace");
    await problems(...names.map((name) => `${name}:1 broken-reference`));
    rmSync(join(session.base, "repo/a"), { recursive: true });
    user.deleteInExplorer(session.uri("repo/a"));
    renameSync(join(session.base, "repo/b/AGENTS.md"), join(session.base, "repo/b/old.txt"));
    user.renameInExplorer(session.uri("repo/b/AGENTS.md"), session.uri("repo/b/old.txt"));
    rmSync(join(session.base, "repo/c"), { recursive: true });
    user.onDisk("delete", session.uri("repo/c"));
    await problems("repo/d/AGENTS.md:1 broken-reference");
    // The editor does not always notice a change on disk. A full check must not depend on it.
    rmSync(join(session.base, "repo/d"), { recursive: true });
    await session.run("checkWorkspace");
    await problems();
  });

  test("follow a file that another program creates or changes", async () => {
    session.folders({ "repo/CLAUDE.md": "Read @docs/setup.md first.\n" });
    session.start();
    session.open("repo/CLAUDE.md");
    await problems("repo/CLAUDE.md:1 broken-reference");
    user.onDisk("create", session.write("repo/docs/setup.md", "Read @missing.md.\n"));
    await problems("repo/docs/setup.md:1 broken-reference");
    user.onDisk("change", session.write("repo/docs/setup.md", "Use npm.\n"));
    await problems();
  });

  test("in files that are not open go away when another program fixes them", async () => {
    session.folders({
      "repo/a/AGENTS.md": "Read @nothing.md.\n",
      "repo/b/AGENTS.md": "Read @docs/b.md.\n",
      "repo/c/AGENTS.md": "Read @c.md.\n",
      "repo/c/c.md": "Read @nothing.md.\n",
    });
    session.start();
    await session.run("checkWorkspace");
    await problems(
      "repo/a/AGENTS.md:1 broken-reference",
      "repo/b/AGENTS.md:1 broken-reference",
      "repo/c/c.md:1 broken-reference",
    );
    user.onDisk("change", session.write("repo/a/AGENTS.md", "Use npm.\n"));
    await problems("repo/b/AGENTS.md:1 broken-reference", "repo/c/c.md:1 broken-reference");
    user.onDisk("create", session.write("repo/b/docs/b.md", "Use npm.\n"));
    await problems("repo/c/c.md:1 broken-reference");
    user.onDisk("change", session.write("repo/c/c.md", "Use npm.\n"));
    await problems();
  });

  test("go away when the configuration no longer names their file", async () => {
    const named = '{ "customGlobs": [{ "glob": "team/*.md", "kind": "claude-memory" }] }';
    session.folders({ "repo/team/rules.md": "Read @nothing.md.\n", "repo/linejudge.config.json": named });
    session.start();
    session.open("repo/team/rules.md");
    await problems("repo/team/rules.md:1 broken-reference");
    user.onDisk("change", session.write("repo/linejudge.config.json", "{}"));
    await problems();
  });

  test("go away when their file can no longer be checked", async () => {
    session.folders({ "repo/AGENTS.md": "Read @nothing.md.\n" });
    session.start();
    const document = session.open("repo/AGENTS.md");
    await problems("repo/AGENTS.md:1 broken-reference");
    user.replace(document, "Read @nothing.md.", `Read @nothing.md.\n${">".repeat(12_000)}a`);
    await problems();
    expect(state.log.join()).toContain("nested too deeply");
  });

  test("go away with the entry of the configuration that led to them", async () => {
    const named = '{ "customGlobs": [{ "glob": "team/*.md", "kind": "claude-memory" }] }';
    const files = { "repo/team/rules.md": "Read @more.txt.\n", "repo/team/more.txt": "Read @nothing.md.\n" };
    session.folders({ ...files, "repo/linejudge.config.json": named });
    session.start();
    await session.run("checkWorkspace");
    await problems("repo/team/more.txt:1 broken-reference");
    user.onDisk("change", session.write("repo/linejudge.config.json", "{}"));
    await problems();
  });

  test("go away when another program fixes a file with an unusual ending", async () => {
    const named = '{ "customGlobs": [{ "glob": "prompts/*.yaml", "kind": "claude-memory" }] }';
    session.folders({ "repo/prompts/a.yaml": "Read @nothing.md.\n", "repo/linejudge.config.json": named });
    session.start();
    await session.run("checkWorkspace");
    await problems("repo/prompts/a.yaml:1 broken-reference");
    user.onDisk("change", session.write("repo/prompts/a.yaml", "Use npm.\n"));
    await problems();
  });

  test("go away when a link out of the folder takes the place of their file", async () => {
    session.folders({ "repo/GEMINI.md": "Read @nothing.md.\n" });
    session.start();
    await session.run("checkWorkspace");
    await problems("repo/GEMINI.md:1 broken-reference");
    rmSync(join(session.base, "repo/GEMINI.md"));
    session.write("shared/GEMINI.md", "x\n");
    // Windows allows only links to folders without special rights.
    symlinkSync(join(session.base, "shared"), join(session.base, "repo/GEMINI.md"), "junction");
    user.onDisk("change", session.uri("repo/GEMINI.md"));
    await problems();
  });

  test("in an ignored file stay as long as a checked file imports it", async () => {
    session.folders({
      "repo/CLAUDE.md": "@AGENTS.md\n",
      "repo/AGENTS.md": "Read @nothing.md.\n",
      "repo/linejudge.config.json": '{ "ignore": ["AGENTS.md"] }',
    });
    session.start();
    await session.run("checkWorkspace");
    await new Promise((resolve) => setTimeout(resolve, 300));
    await problems("repo/AGENTS.md:1 broken-reference");
  });

  test("about a link that leads out of the folder go away when the configuration ignores it", async () => {
    session.folders({ "repo/.claude/note.txt": "" });
    session.write("shared/style.md", "Use tabs.\n");
    symlinkSync(join(session.base, "shared"), join(session.base, "repo/.claude/rules"), "junction");
    session.start();
    await session.run("checkWorkspace");
    await problems("repo/.claude/rules:1 outside-workspace");
    user.onDisk("create", session.write("repo/linejudge.config.json", '{ "ignore": [".claude/**"] }'));
    await problems();
  });

  test("about a link that leads out of the folder stay until a file replaces it", async () => {
    session.folders({ "repo/AGENTS.md": "Use npm.\n", "repo/.claude/note.txt": "" });
    session.write("shared/style.md", "Use tabs.\n");
    const link = join(session.base, "repo/.claude/rules");
    symlinkSync(join(session.base, "shared"), link, "junction");
    session.start();
    await session.run("checkWorkspace");
    await problems("repo/.claude/rules:1 outside-workspace");
    user.replace(session.open("repo/AGENTS.md"), "Use npm.", "Read @nothing.md.");
    await problems("repo/.claude/rules:1 outside-workspace", "repo/AGENTS.md:1 broken-reference");
    rmSync(link, { recursive: true });
    user.onDisk("create", session.write("repo/.claude/rules/style.md", "Use tabs.\n"));
    await problems("repo/AGENTS.md:1 broken-reference");
  });

  test("appear even while a log file changes all the time", async () => {
    session.folders({ "repo/CLAUDE.md": "Use npm.\n" });
    session.start();
    const writing = setInterval(() => user.onDisk("create", session.uri("repo/run.log")), 50);
    user.replace(session.open("repo/CLAUDE.md"), "Use npm.", "Read @nothing.md.");
    await problems("repo/CLAUDE.md:1 broken-reference").finally(() => clearInterval(writing));
  });

  test("of a full check are shown although something is typed meanwhile", async () => {
    const names = Array.from({ length: 20 }, (_, index) => `repo/p${String(index).padStart(2, "0")}/AGENTS.md`);
    session.folders({ ...Object.fromEntries(names.map((name) => [name, "Read @nothing.md.\n"])), "repo/a.ts": "" });
    session.start();
    const code = session.open("repo/a.ts");
    const running = session.run("checkWorkspace");
    await new Promise((resolve) => setTimeout(resolve, 5));
    user.edit(code, new Range(0, 0, 0, 0), "let a;");
    await running;
    await problems(...names.map((name) => `${name}:1 broken-reference`));
  });

  test("use the text in the editor, whatever encoding the file has", async () => {
    session.folders({ "repo/AGENTS.md": "" });
    writeFileSync(session.uri("repo/AGENTS.md").fsPath, Buffer.from("\uFEFFRead @nothing.md.\n", "utf16le"));
    const document = session.open("repo/AGENTS.md");
    // The editor knows UTF-16 and shows the right text.
    document.text = "Read @nothing.md.\n";
    session.start();
    await problems("repo/AGENTS.md:1 broken-reference");
  });
});

describe("model findings", () => {
  const VAGUE = "Handle errors appropriately.";
  const onlyVague = () => {
    session.answer = (prompt) =>
      ["AGENTS.md", "a/AGENTS.md", "b/AGENTS.md"].flatMap((path) => vague(prompt, path, VAGUE));
  };

  test("of every folder stay after all folders were checked", async () => {
    session.folders({ "one/AGENTS.md": `${VAGUE}\n`, "two/AGENTS.md": "Use npm.\n" });
    await session.startModel("ambiguity");
    onlyVague();
    session.start();
    await session.run("modelCheckWorkspace");
    await problems("one/AGENTS.md:1 ambiguity");
    expect(told()).toEqual(["Linejudge: 2 files checked, 1 to look at in Problems."]);
  });

  test.each([
    ["it is opened", () => session.open("repo/AGENTS.md")],
    ["the editor notices it", () => user.onDisk("change", session.uri("repo/AGENTS.md"))],
  ])("go away when another program changed their text, as soon as %s", async (_, notice) => {
    session.folders({ "repo/AGENTS.md": `# Rules\n\n${VAGUE}\n` });
    await session.startModel("ambiguity");
    session.answer = (prompt) => vague(prompt, "AGENTS.md", VAGUE, "Log every error with logger.error.");
    session.start();
    await session.run("modelCheckWorkspace");
    await problems("repo/AGENTS.md:3 ambiguity");
    session.write("repo/AGENTS.md", "# Rules\n\nNever push to main without a review.\n");
    notice();
    await problems();
    expect(await user.lightBulb(session.open("repo/AGENTS.md"), new Range(2, 0, 2, 5))).toEqual([]);
  });

  test("are kept when something else is typed, saved or checked while the model is thinking", async () => {
    session.folders({ "repo/AGENTS.md": `${VAGUE}\n`, "repo/GEMINI.md": "Use npm.\n", "repo/main.ts": "let a;\n" });
    await session.startModel("ambiguity");
    state.settings.set("modelCheckOnSave", true);
    const code = session.open("repo/main.ts");
    const note = user.openOther("vscode-scm");
    let other: Promise<void> | undefined;
    session.answer = async (prompt) => {
      if (!other) {
        other = session.run("modelCheckFile", session.open("repo/GEMINI.md"));
        user.edit(code, new Range(0, 0, 0, 0), "x");
        user.edit(note, new Range(0, 0, 0, 0), "x");
        user.save(code);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      return vague(prompt, "AGENTS.md", VAGUE);
    };
    session.start();
    await session.run("modelCheckFile", session.open("repo/AGENTS.md"));
    await other;
    await problems("repo/AGENTS.md:1 ambiguity");
    expect(session.requests).toHaveLength(2);
  });

  test("a check that stops because its file changed says so", async () => {
    session.folders({ "repo/AGENTS.md": `${VAGUE}\n` });
    await session.startModel("ambiguity");
    const document = session.open("repo/AGENTS.md");
    session.answer = async (prompt) => {
      user.edit(document, new Range(0, 0, 0, 0), "Always: ");
      await new Promise((resolve) => setTimeout(resolve, 50));
      return vague(prompt, "AGENTS.md", VAGUE);
    };
    session.start();
    await session.run("modelCheckFile", document);
    await problems();
    expect(told()).toEqual(["Linejudge: stopped, because AGENTS.md changed. Run the check again."]);
    expect(errors()).toEqual([]);
  });

  test("of unchanged files are kept when one of many changed meanwhile", async () => {
    session.folders({ "repo/a/AGENTS.md": `${VAGUE}\n`, "repo/b/AGENTS.md": `${VAGUE}\n` });
    await session.startModel("ambiguity");
    const document = session.open("repo/b/AGENTS.md");
    session.answer = async (prompt) => {
      if (session.requests.length === 1) user.edit(document, new Range(0, 0, 0, 0), "Always: ");
      await new Promise((resolve) => setTimeout(resolve, 50));
      return [...vague(prompt, "a/AGENTS.md", VAGUE), ...vague(prompt, "b/AGENTS.md", VAGUE)];
    };
    session.start();
    await session.run("modelCheckWorkspace");
    await problems("repo/a/AGENTS.md:1 ambiguity");
    expect(told()).toEqual([
      "Linejudge: 2 files checked, 1 to look at in Problems. b/AGENTS.md changed meanwhile, so check it again.",
    ]);
  });

  test("go away when their rule is turned off or their file is ignored", async () => {
    session.folders({ "repo/a/AGENTS.md": `${VAGUE}\n`, "repo/b/AGENTS.md": `${VAGUE}\n` });
    await session.startModel("ambiguity");
    onlyVague();
    session.start();
    await session.run("modelCheckWorkspace");
    await problems("repo/a/AGENTS.md:1 ambiguity", "repo/b/AGENTS.md:1 ambiguity");
    user.onDisk("create", session.write("repo/linejudge.config.json", '{ "ignore": ["b/**"] }'));
    await problems("repo/a/AGENTS.md:1 ambiguity");
    const [fix] = await user.lightBulb(session.open("repo/a/AGENTS.md"), new Range(0, 0, 0, 5));
    expect(fix?.title).toBe("Turn off ambiguity in linejudge.config.json");
    if (fix) user.apply(fix);
    await problems();
  });

  test("go away when the configuration no longer names their file", async () => {
    const named = '{ "customGlobs": [{ "glob": "team/*.md" }] }';
    session.folders({ "repo/team/rules.md": `${VAGUE}\n`, "repo/linejudge.config.json": named });
    await session.startModel("ambiguity");
    session.answer = (prompt) => vague(prompt, "team/rules.md", VAGUE);
    session.start();
    await session.run("modelCheckWorkspace");
    await problems("repo/team/rules.md:1 ambiguity");
    user.onDisk("change", session.write("repo/linejudge.config.json", "{}"));
    await problems();
  });

  test("with two sides follow both, and go away when either side changes", async () => {
    session.folders({ "repo/AGENTS.md": "# Rules\n\nUse npm.\n\n## Setup\n\nInstall with yarn.\n" });
    await session.startModel("contradiction");
    const npm: [string, string] = ["AGENTS.md", "Use npm."];
    session.answer = (prompt) => conflict("contradiction", prompt, npm, ["AGENTS.md", "Install with yarn."]);
    session.start();
    const document = session.open("repo/AGENTS.md");
    await session.run("modelCheckFile", document);
    const other = () => {
      const [found] = state.found("linejudge-model", document.uri);
      const range = found?.relatedInformation?.[0]?.location.range;
      return [found?.message, range && document.getText(range)];
    };
    expect(other()).toEqual(["Both cannot be followed. It conflicts with AGENTS.md:7.", "Install with yarn."]);
    user.edit(document, new Range(4, 0, 4, 0), "One.\n\n");
    expect(other()).toEqual(["Both cannot be followed. It conflicts with AGENTS.md:9.", "Install with yarn."]);
    user.replace(document, "with yarn", "with npm");
    await problems();
  });

  test("in an imported file go away with the conflict, even when only the other file was changed or checked", async () => {
    session.folders({
      "repo/CLAUDE.md": "Use npm. Read @docs/setup.md.\n",
      "repo/docs/setup.md": "Install with yarn.\n",
    });
    await session.startModel("cross-file-conflict");
    const yarn: [string, string] = ["docs/setup.md", "Install with yarn."];
    let isWrong = true;
    session.answer = (prompt) =>
      isWrong ? conflict("cross-file-conflict", prompt, yarn, ["CLAUDE.md", "Use npm."]) : [];
    session.start();
    const claude = session.open("repo/CLAUDE.md");
    await session.run("modelCheckFile", claude);
    await problems("repo/docs/setup.md:1 cross-file-conflict");
    isWrong = false;
    user.edit(claude, new Range(1, 0, 1, 0), "Be brief.\n");
    await session.run("modelCheckFile", claude);
    await problems();
    isWrong = true;
    user.edit(claude, new Range(2, 0, 2, 0), "Be kind.\n");
    await session.run("modelCheckFile", claude);
    await problems("repo/docs/setup.md:1 cross-file-conflict");
    user.replace(claude, "Use npm.", "Use yarn.");
    await problems();
  });

  test("of a check of all files survive a check of one file, which cannot find them", async () => {
    session.folders({ "repo/AGENTS.md": "Test with jest.\n", "repo/GEMINI.md": "Test with vitest.\n" });
    await session.startModel("cross-tool-drift", "ambiguity");
    session.answer = (prompt) =>
      conflict("cross-tool-drift", prompt, ["AGENTS.md", "with jest"], ["GEMINI.md", "with vitest"]);
    session.start();
    await session.run("modelCheckWorkspace");
    await problems("repo/AGENTS.md:1 cross-tool-drift");
    await session.run("modelCheckFile", session.open("repo/AGENTS.md"));
    await problems("repo/AGENTS.md:1 cross-tool-drift");
  });

  test("are found in a file that is reached through a link", async () => {
    session.folders({ "repo/skills/one/SKILL.md": `${VAGUE}\n`, "repo/.claude/note.txt": "" });
    symlinkSync(join(session.base, "repo/skills"), join(session.base, "repo/.claude/skills"), "junction");
    await session.startModel("ambiguity");
    session.answer = (prompt) => vague(prompt, ".claude/skills/one/SKILL.md", VAGUE);
    session.start();
    await session.run("modelCheckFile", session.open("repo/.claude/skills/one/SKILL.md"));
    await problems("repo/.claude/skills/one/SKILL.md:1 ambiguity");
  });

  test("a check that has nothing to ask does not claim a clean result", async () => {
    session.folders({ "repo/AGENTS.md": `${VAGUE}\n`, "repo/GEMINI.md": "Use npm.\n" });
    await session.startModel("cross-tool-drift");
    session.start();
    await session.run("modelCheckFile", session.open("repo/AGENTS.md"));
    expect(session.requests).toEqual([]);
    expect(told()).toEqual([
      "Linejudge: nothing was sent, because the chosen rules find nothing to compare in this file alone.",
    ]);
  });
});

describe("the settings of the model check", () => {
  test("a rule that the user did not tick is not used, even when it is on by default", async () => {
    session.folders({ "repo/AGENTS.md": "Handle errors appropriately.\n" });
    await session.startModel();
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      asked.push(...[...JSON.parse(init.body).system.matchAll(/^- ([a-z-]+): /gm)].map(([, id]) => id));
      const body = { content: [{ type: "text", text: '{"findings":[]}' }], usage: {} };
      return new Response(JSON.stringify(body));
    });
    state.settings.set("provider", "anthropic");
    state.settings.set("model", "claude-haiku-5-5");
    state.secrets.set("linejudge.apiKey.anthropic", "test-key");
    session.start();
    window.showQuickPick.mockResolvedValue([{ label: "contradiction" }]);
    await session.run("chooseModelRules");
    await session.run("modelCheckFile", session.open("repo/AGENTS.md"));
    expect(asked).toEqual(["contradiction"]);
  });

  test("the time limit of the configuration counts", async () => {
    session.folders({
      "repo/AGENTS.md": "Handle errors appropriately.\n",
      "repo/linejudge.config.json": '{ "semantic": { "timeoutSeconds": 1 } }',
    });
    await session.startModel("ambiguity");
    session.answer = () => new Promise(() => {});
    session.start();
    await session.run("modelCheckFile", session.open("repo/AGENTS.md"));
    expect(errors()).toEqual([expect.stringContaining("did not answer within 1 second")]);
  });

  test("text from a server cannot put a link that runs a command into a message", async () => {
    session.folders({ "repo/AGENTS.md": "Use npm.\n" });
    await session.startModel("ambiguity");
    session.refusal = "[Renew it here](command:workbench.action.terminal.sendSequence?1)";
    session.start();
    await session.run("modelCheckFile", session.open("repo/AGENTS.md"));
    expect(errors()).toEqual([expect.stringContaining("Renew it here")]);
    expect(errors()[0]).not.toContain("](");
  });

  test("a missing server address is explained with the setting, not with an environment variable", async () => {
    session.folders({ "repo/AGENTS.md": "Use npm.\n" });
    await session.startModel("ambiguity");
    state.settings.set("serverAddress", "");
    session.start();
    await session.run("modelCheckFile", session.open("repo/AGENTS.md"));
    expect(errors()).toEqual(['Enter the address of your server in the setting "linejudge.serverAddress".']);
  });

  test("a file outside the open folders gets a true explanation", async () => {
    session.folders({ "repo/AGENTS.md": "Use npm.\n" });
    session.start();
    session.write("CLAUDE.md", "Use npm.\n");
    await session.run("modelCheckFile", session.open("CLAUDE.md"));
    await session.run("modelCheckFile");
    expect(window.showInformationMessage.mock.calls).toEqual([
      ["This file is not in an open folder. Open its folder first."],
      ["Open an instruction file first."],
    ]);
  });

  describe("with the models of the editor", () => {
    const asked: string[] = [];
    const model = (id: string, family: string) => ({
      ...{ id, family, vendor: "test", name: id, version: "1" },
      async sendRequest() {
        asked.push(id);
        return { text: ['{"findings":[]}'] };
      },
    });
    beforeEach(async () => {
      asked.length = 0;
      session.folders({ "repo/AGENTS.md": "Use npm.\n" });
      await session.startModel("ambiguity");
      state.settings.set("provider", "editor");
    });

    test("the chosen one is asked, and not another one of the same family", async () => {
      state.models = [model("gpt-x-old", "gpt-x"), model("gpt-x", "gpt-x")];
      state.settings.set("model", "gpt-x");
      session.start();
      await session.run("modelCheckFile", session.open("repo/AGENTS.md"));
      expect(asked).toEqual(["gpt-x"]);
    });

    test("saving a file never opens a list, even when the chosen one is gone", async () => {
      state.models = [model("a", "a"), model("b", "b")];
      state.settings.set("model", "gone");
      state.settings.set("modelCheckOnSave", true);
      session.start();
      user.save(session.open("repo/AGENTS.md"));
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(window.showQuickPick).not.toHaveBeenCalled();
    });
  });
});
