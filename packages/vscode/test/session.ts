// A folder on disk, the extension running in the stand-in editor, and a model on this computer.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type FakeDocument, fakeContext, state, Uri, user, window } from "./fake-vscode.js";

const { activate } = await import("../src/extension.js");

type Answer = (prompt: string) => object[] | Promise<object[]>;

export class Session {
  readonly base = realpathSync.native(mkdtempSync(join(tmpdir(), "linejudge-session-")));
  readonly requests: string[] = [];
  /** What the model answers. Change it in a test. */
  answer: Answer = () => [];
  /** Set this to let the server refuse every request with this text. */
  refusal = "";
  private server: Server | undefined;
  private extension: ReturnType<typeof fakeContext> | undefined;

  constructor() {
    state.reset();
  }

  write(path: string, text: string): Uri {
    const file = join(this.base, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return Uri.file(file);
  }

  /** Writes files such as "repo/CLAUDE.md" and opens their top folders as a workspace. */
  folders(files: Record<string, string>): void {
    for (const [path, text] of Object.entries(files)) this.write(path, text);
    for (const name of new Set(Object.keys(files).map((path) => path.split("/")[0] ?? ""))) {
      state.addFolder(join(this.base, name));
    }
  }

  uri = (path: string) => Uri.file(join(this.base, path));
  open = (path: string) => user.open(this.uri(path));

  start(): void {
    this.extension = fakeContext(join(this.base, "storage"));
    activate(this.extension as never);
  }

  run = async (command: string, active?: FakeDocument) => {
    window.activeTextEditor = active && { document: active };
    await state.commands.get(`linejudge.${command}`)?.();
  };

  async startModel(...rules: string[]): Promise<void> {
    this.server = createServer((request, response) => {
      let body = "";
      request.on("data", (part) => {
        body += part;
      });
      request.on("end", async () => {
        const prompt = JSON.parse(body).messages[1].content as string;
        this.requests.push(prompt);
        response.setHeader("content-type", "application/json");
        if (this.refusal) {
          response.statusCode = 400;
          response.end(JSON.stringify({ error: { message: this.refusal } }));
          return;
        }
        const content = JSON.stringify({ findings: await this.answer(prompt) });
        response.end(JSON.stringify({ choices: [{ message: { content } }] }));
      });
    });
    await new Promise<void>((resolve) => this.server?.listen(0, "127.0.0.1", resolve));
    state.settings.set("provider", "custom");
    state.settings.set("model", "local");
    state.settings.set("serverAddress", `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`);
    state.settings.set("modelRules", rules);
    window.showInformationMessage.mockResolvedValue("Send");
  }

  end(): void {
    for (const item of this.extension?.subscriptions ?? []) item.dispose();
    this.server?.closeAllConnections();
    this.server?.close();
    rmSync(this.base, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Finds a quote in a prompt and describes the place as a model does. Null when the model was not shown it. */
function place(prompt: string, path: string, quote: string) {
  for (const [, file, name, text = ""] of prompt.matchAll(/<file id="(F\d+)" path="([^"]*)">\n([\s\S]*?)\n<\/file>/g)) {
    const line = text.split("\n").findIndex((candidate) => candidate.includes(quote)) + 1;
    if (name === path && line > 0) return { file, startLine: line, endLine: line, quote };
  }
  return null;
}

export function vague(prompt: string, path: string, quote: string, suggestion: string | null = null): object[] {
  const found = place(prompt, path, quote);
  return found
    ? [{ ruleId: "ambiguity", severity: "warning", message: "Too vague.", suggestion, second: null, ...found }]
    : [];
}

export function conflict(ruleId: string, prompt: string, a: [string, string], b: [string, string]): object[] {
  const [first, second] = [place(prompt, ...a), place(prompt, ...b)];
  if (!first || !second) return [];
  return [{ ruleId, severity: "warning", message: "Both cannot be followed.", suggestion: null, ...first, second }];
}
