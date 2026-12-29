import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FILE_KINDS, PROVIDER_IDS, PROVIDERS, SEMANTIC_RULES } from "linejudge-core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type Edit, moveRange } from "../src/ranges.js";
import { findJson, shorten, shortList, turnOffRule } from "../src/text.js";
import { fakeContext, state, Uri, user, window, workspace } from "./fake-vscode.js";

vi.mock("vscode", () => import("./fake-vscode.js"));
const { ModelCheck } = await import("../src/model-check.js");

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"));

describe("moveRange", () => {
  /** Applies an edit to the text and checks that the range still points at the same words. */
  const follow = (text: string, words: string, find: string, replacement: string) => {
    const at = (offset: number) => {
      const before = text.slice(0, offset).split("\n");
      return { line: before.length - 1, character: before.at(-1)?.length ?? 0 };
    };
    const rangeOf = (start: number, length: number) => {
      const [from, to] = [at(start), at(start + length)];
      return { line: from.line, character: from.character, endLine: to.line, endCharacter: to.character };
    };
    const position = text.indexOf(find);
    const edit: Edit = { range: rangeOf(position, find.length), text: replacement };
    const moved = moveRange(rangeOf(text.indexOf(words), words.length), edit);
    if (!moved) return null;
    const lines = (text.slice(0, position) + replacement + text.slice(position + find.length)).split("\n");
    if (moved.line === moved.endLine) return lines[moved.line]?.slice(moved.character, moved.endCharacter);
    const middle = lines.slice(moved.line + 1, moved.endLine);
    return [
      lines[moved.line]?.slice(moved.character),
      ...middle,
      lines[moved.endLine]?.slice(0, moved.endCharacter),
    ].join("\n");
  };
  const text = "one two three\nfour five six\nseven eight";

  test.each([
    ["an edit before it on the same line", "five", "four", "a much longer word"],
    ["new lines above it", "five", "two", "x\ny\nz"],
    ["new lines before it on the same line", "five", "four", "x\ny"],
    ["removed lines above it", "seven", "two three\nfour", ""],
    ["an edit after it", "five", "eight", "x\ny"],
    ["an edit right after it", "five", " six", ""],
    ["an edit above a range of two lines", "six\nseven", "one", "x\ny"],
  ])("follows the text after %s", (_, words, find, replacement) => {
    expect(follow(text, words, find, replacement)).toBe(words);
  });

  test("gives up when the text itself changed", () => {
    expect(follow(text, "five six", "six", "6")).toBeNull();
    expect(follow(text, "five", "four five six", "x")).toBeNull();
  });
});

describe("text", () => {
  test("turns a rule off and keeps the rest of the configuration", () => {
    expect(JSON.parse(turnOffRule(null, "oversized"))).toEqual({ rules: { oversized: "off" } });
    const config = '{"ignore":["x"],"rules":{"a":"info"}}';
    expect(JSON.parse(turnOffRule(config, "b"))).toEqual({ ignore: ["x"], rules: { a: "info", b: "off" } });
    expect(() => turnOffRule("{", "a")).toThrow();
    expect(() => turnOffRule("[]", "a")).toThrow("Not a JSON object");
  });

  test("finds the JSON in a chatty answer", () => {
    for (const answer of ['{"a":1}', 'Sure:\n```json\n{"a":1}\n```\nDone.', 'Here: {"a":1} as asked']) {
      expect(findJson(answer)).toEqual({ a: 1 });
    }
    expect(findJson("I cannot do that.")).toBeNull();
  });

  test("shortens long lists", () => {
    expect(shortList(["a", "b"])).toBe("a, b");
    expect(shortList(["a", "b", "c"], 1)).toBe("a and 2 more");
  });

  test("shows that a long text goes on", () => {
    expect(shorten("Log  errors\nwith the logger.")).toBe("Log errors with the logger.");
    expect(shorten("Log errors with the logger.", 14)).toBe("Log errors...");
    expect(shorten("\u{1F6B2}\u{1F6B2}\u{1F6B2}\u{1F6B2}\u{1F6B2}", 4)).toBe("\u{1F6B2}...");
  });
});

describe("the manifest", () => {
  test("wakes up for every supported file", () => {
    const patterns = FILE_KINDS.flatMap((kind) => kind.patterns).map((pattern) => `workspaceContains:${pattern}`);
    // The editor looks for files only when a folder opens. The languages cover a file that is created later.
    const languages = ["markdown", "instructions", "prompt", "chatagent", "skill"].map((id) => `onLanguage:${id}`);
    expect([...manifest.activationEvents].sort()).toEqual(
      [...patterns, "workspaceContains:linejudge.config.json", ...languages].sort(),
    );
  });

  test("offers every provider and every model rule", () => {
    const { properties } = manifest.contributes.configuration;
    expect(properties["linejudge.provider"].enum).toEqual(["editor", ...PROVIDER_IDS]);
    expect(properties["linejudge.modelRules"].items.enum).toEqual(SEMANTIC_RULES.map((rule) => rule.id));
  });

  test("calls every service by the name that the messages use", () => {
    const { enumItemLabels } = manifest.contributes.configuration.properties["linejudge.provider"];
    expect(enumItemLabels).toEqual(["Editor", ...PROVIDER_IDS.map((id) => PROVIDERS[id].label)]);
  });

  test("sends questions from the Marketplace to the issues on GitHub", () => {
    // Without "qna", the Marketplace keeps questions in a Q & A tab of its own, apart from the issues.
    expect(manifest.qna).toBe("https://github.com/manojkamedi/linejudge/issues");
    expect(manifest.bugs.url).toBe(manifest.qna);
  });

  test("a workspace cannot decide where text and keys are sent", () => {
    const { properties } = manifest.contributes.configuration;
    for (const name of ["provider", "model", "serverAddress", "modelCheckOnSave"]) {
      expect(properties[`linejudge.${name}`].scope, name).toBe("machine");
    }
  });
});

describe("the model check", () => {
  let base: string;
  let server: Server;
  let requests: Array<{ body: string; key: string | undefined }>;
  /** Runs before each answer, for example to change a document in the meantime. */
  let beforeAnswer: () => void | Promise<void>;

  beforeEach(async () => {
    base = mkdtempSync(join(tmpdir(), "linejudge-editor-"));
    mkdirSync(join(base, "repo"));
    writeFileSync(join(base, "repo/AGENTS.md"), "# Rules\n\nHandle errors appropriately.\n");
    writeFileSync(join(base, "repo/GEMINI.md"), "Use npm.\n");
    state.reset();
    state.addFolder(join(base, "repo"));
    requests = [];
    beforeAnswer = () => {};
    server = createServer((request, response) => {
      let body = "";
      request.on("data", (part) => {
        body += part;
      });
      request.on("end", async () => {
        requests.push({ body, key: request.headers.authorization });
        await beforeAnswer();
        const quote = "Handle errors appropriately.";
        const finding = {
          ...{ ruleId: "ambiguity", severity: "warning", file: "F1", startLine: 3, endLine: 3, quote },
          ...{ message: "Too vague.", suggestion: "Log errors with logger.error.", second: null },
        };
        const findings = body.includes(quote) ? [finding] : [];
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ findings }) } }] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    state.settings.set("provider", "custom");
    state.settings.set("model", "local");
    state.settings.set("serverAddress", `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`);
    state.settings.set("modelRules", ["ambiguity"]);
  });
  afterEach(() => {
    server.close();
    rmSync(base, { recursive: true, force: true });
  });

  const log = { error: vi.fn(), warn: vi.fn() };
  const create = () => new ModelCheck(fakeContext(join(base, "storage")) as never, log as never);
  const open = (name: string) => user.open(Uri.file(join(base, "repo", name)));
  const agree = () => window.showInformationMessage.mockResolvedValue("Send");
  const questions = () => window.showInformationMessage.mock.calls.map(([text]) => text);
  const shown = (name: string) =>
    state.found("linejudge-model", Uri.file(join(base, "repo", name))).map(({ message }) => message);

  test("asks before the first request, then not again for single files", async () => {
    agree();
    const check = create();
    const document = open("AGENTS.md");
    await check.checkFile(document as never, "command");
    expect(questions()).toEqual([expect.stringMatching(/^Send 1 file to 127\.0\.0\.1:\d+\?$/)]);
    expect(window.showInformationMessage.mock.calls[0]?.[1].detail).toContain("AGENTS.md");
    expect(shown("AGENTS.md")).toEqual(["Too vague."]);

    await check.checkFile(open("GEMINI.md") as never, "command");
    expect(questions()).toHaveLength(1);
    expect(requests).toHaveLength(2);
  });

  test("sends nothing when the user declines", async () => {
    await create().checkFile(open("AGENTS.md") as never, "command");
    expect(questions()).toHaveLength(1);
    expect(requests).toEqual([]);
    expect(shown("AGENTS.md")).toEqual([]);
  });

  test("says that it is asking only after the user has agreed", async () => {
    const order: string[] = [];
    window.withProgress.mockImplementation((options) => {
      order.push(options.title);
    });
    window.showInformationMessage.mockImplementation(async () => {
      order.push("question");
      return order.length === 1 ? undefined : "Send";
    });
    const check = create();
    const document = open("AGENTS.md") as never;
    await check.checkFile(document, "command");
    expect(order).toEqual(["question"]);
    await check.checkFile(document, "command");
    expect(order).toEqual(["question", "question", expect.stringMatching(/^Linejudge: asking 127\.0\.0\.1/)]);
  });

  test("the progress message ends with the check, even when the check fails", async () => {
    agree();
    let hasEnded = false;
    window.withProgress.mockImplementation(async (_options, task) => {
      await task({ report() {} }, { onCancellationRequested() {} });
      hasEnded = true;
    });
    state.settings.set("serverAddress", "http://127.0.0.1:1/v1");
    await create().checkFile(open("AGENTS.md") as never, "command");
    expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining("could not be reached"));
    await vi.waitFor(() => expect(hasEnded).toBe(true));
  });

  test("Cancel in the progress message stops the request without an error message", async () => {
    agree();
    let pressCancel = () => {};
    window.withProgress.mockImplementation((_options, task) =>
      task(
        { report() {} },
        {
          onCancellationRequested: (listener: () => void) => {
            pressCancel = listener;
          },
        },
      ),
    );
    beforeAnswer = () => {
      pressCancel();
      return new Promise((resolve) => setTimeout(resolve, 50));
    };
    await create().checkFile(open("AGENTS.md") as never, "command");
    expect(requests).toHaveLength(1);
    expect(shown("AGENTS.md")).toEqual([]);
    expect(window.showErrorMessage).not.toHaveBeenCalled();
  });

  test("shows the number of files and tokens before every check of the whole workspace", async () => {
    agree();
    const check = create();
    await check.checkWorkspace();
    expect(questions()[0]).toMatch(/^Send 2 files to /);
    expect(window.showInformationMessage.mock.calls[0]?.[1].detail).toMatch(/2 requests, about [\d,]+ tokens/);
    writeFileSync(join(base, "repo/GEMINI.md"), "Use pnpm.\n");
    await check.checkWorkspace();
    expect(questions()[1]).toMatch(/^Send 1 file to /);
  });

  test("throws a result away when the text changed while the model was thinking", async () => {
    agree();
    const document = open("AGENTS.md");
    beforeAnswer = () => user.edit(document, document.find("appropriately"), "with care");
    await create().checkFile(document as never, "command");
    expect(requests).toHaveLength(1);
    expect(shown("AGENTS.md")).toEqual([]);
  });

  test("an edit cancels the running request without an error message", async () => {
    agree();
    const check = create();
    const document = open("AGENTS.md");
    beforeAnswer = () => {
      user.edit(document, document.find("appropriately"), "with care");
      check.documentChanged(document as never);
      return new Promise((resolve) => setTimeout(resolve, 50));
    };
    await check.checkFile(document as never, "command");
    expect(shown("AGENTS.md")).toEqual([]);
    expect(window.showErrorMessage).not.toHaveBeenCalled();
  });

  test("without a key it offers the setup once per session, and never crashes", async () => {
    state.settings.set("provider", "anthropic");
    const check = create();
    const document = open("AGENTS.md") as never;
    for (let i = 0; i < 3; i++) await check.checkFile(document, "command");
    expect(questions()).toEqual(["Linejudge: Anthropic needs an API key."]);
    expect(window.setStatusBarMessage).toHaveBeenCalledTimes(2);
    expect(window.showErrorMessage).not.toHaveBeenCalled();
  });

  test("an editor without language models gets the same single offer", async () => {
    state.settings.set("provider", "editor");
    const check = create();
    const document = open("AGENTS.md") as never;
    await check.checkFile(document, "command");
    await check.checkFile(document, "save");
    expect(questions()).toEqual([expect.stringContaining("Your editor offers no language model")]);
  });

  test("stays off in a workspace that is not trusted", async () => {
    agree();
    workspace.isTrusted = false;
    await create().checkWorkspace();
    expect(requests).toEqual([]);
    expect(questions()).toEqual([]);
  });

  test("saving sends only instruction files, and only after one confirmed check", async () => {
    const check = create();
    const document = open("AGENTS.md");
    await check.checkFile(document as never, "save");
    expect([requests.length, questions().length]).toEqual([0, 0]);
    agree();
    await check.checkFile(document as never, "command");
    user.replace(document, "# Rules", "# More rules");
    await check.checkFile(document as never, "save");
    expect(requests).toHaveLength(2);
    writeFileSync(join(base, "repo/notes.md"), "Private notes");
    await check.checkFile(open("notes.md") as never, "save");
    expect(requests).toHaveLength(2);
  });

  test("keeps the key out of settings, messages and the log", async () => {
    agree();
    const key = "test-key-1234567890";
    const check = create();
    window.showQuickPick.mockResolvedValue({ id: "custom" });
    window.showInputBox.mockResolvedValue(key);
    await check.setApiKey();
    expect(window.showInputBox.mock.calls[0]?.[0].password).toBe(true);
    await check.checkFile(open("AGENTS.md") as never, "command");
    expect(requests[0]?.key).toBe(`Bearer ${key}`);
    const visible = [
      ...state.settings,
      window.showInformationMessage.mock.calls,
      log.error.mock.calls,
      state.problems(),
    ];
    expect(JSON.stringify(visible)).not.toContain(key);
    expect(requests[0]?.body).not.toContain(key);
    await check.removeApiKey();
    expect(state.secrets.size).toBe(0);
  });

  test("asks what to look for when no rule is on, and remembers the choice", async () => {
    agree();
    state.settings.delete("modelRules");
    window.showQuickPick.mockResolvedValue([{ label: "ambiguity" }]);
    await create().checkFile(open("AGENTS.md") as never, "command");
    expect(state.settings.get("modelRules")).toEqual(["ambiguity"]);
    expect(shown("AGENTS.md")).toEqual(["Too vague."]);
  });

  test("the workspace configuration can switch a rule off", async () => {
    agree();
    writeFileSync(join(base, "repo/linejudge.config.json"), '{"rules":{"ambiguity":"off"}}');
    await create().checkFile(open("AGENTS.md") as never, "command");
    expect(requests).toEqual([]);
  });
});
