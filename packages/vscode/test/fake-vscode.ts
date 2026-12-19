// A stand-in for the editor, kept in memory: documents, edits, folders, events, findings and quick fixes.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { vi } from "vitest";

class Emitter<T> {
  private readonly listeners = new Set<(event: T) => unknown>();
  readonly event = (listener: (event: T) => unknown) => {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  };
  fire(event: T) {
    for (const listener of [...this.listeners]) listener(event);
  }
  clear() {
    this.listeners.clear();
  }
}

export class Uri {
  private constructor(
    readonly scheme: string,
    readonly path: string,
    private readonly text?: string,
  ) {}
  static file(path: string) {
    const posix = path.replaceAll("\\", "/");
    return new Uri("file", posix.startsWith("/") ? posix : `/${posix}`);
  }
  static parse(text: string) {
    const [, scheme = "file", path = ""] = /^([a-z-]+):(.*)$/.exec(text) ?? [];
    return new Uri(scheme, path, text);
  }
  static joinPath(base: Uri, ...parts: string[]) {
    const result: string[] = [];
    for (const part of [base.path, ...parts].join("/").split("/")) {
      if (part === "..") result.pop();
      else if (part !== "" && part !== ".") result.push(part);
    }
    return new Uri(base.scheme, `/${result.join("/")}`);
  }
  get fsPath() {
    if (process.platform !== "win32") return this.path;
    return this.path.replace(/^\/([A-Za-z]):/, (_, drive: string) => `${drive.toLowerCase()}:`).replaceAll("/", "\\");
  }
  toString() {
    const path = this.path.replace(/^\/([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}%3A`);
    return this.text ?? `${this.scheme}://${path}`;
  }
}

export class Position {
  constructor(
    readonly line: number,
    readonly character: number,
  ) {}
  compareTo(other: Position) {
    return this.line - other.line || this.character - other.character;
  }
}

export class Range {
  readonly start: Position;
  readonly end: Position;
  constructor(a: number | Position, b: number | Position, c = 0, d = 0) {
    this.start = typeof a === "number" ? new Position(a, b as number) : a;
    this.end = typeof a === "number" ? new Position(c, d) : (b as Position);
  }
  intersection(other: Range): Range | undefined {
    const start = this.start.compareTo(other.start) > 0 ? this.start : other.start;
    const end = this.end.compareTo(other.end) < 0 ? this.end : other.end;
    return start.compareTo(end) > 0 ? undefined : new Range(start, end);
  }
}

export class Location {
  constructor(
    readonly uri: Uri,
    readonly range: Range,
  ) {}
}

export class DiagnosticRelatedInformation {
  constructor(
    readonly location: Location,
    readonly message: string,
  ) {}
}

export class Diagnostic {
  source?: string;
  code?: { value: string } | string;
  relatedInformation?: DiagnosticRelatedInformation[];
  constructor(
    readonly range: Range,
    readonly message: string,
    readonly severity: number,
  ) {}
}

export class CodeAction {
  edit?: WorkspaceEdit;
  constructor(
    readonly title: string,
    readonly kind: string,
  ) {}
}

type Step = { uri: Uri; range?: Range; text?: string };

export class WorkspaceEdit {
  readonly steps: Step[] = [];
  replace(uri: Uri, range: Range, text: string) {
    this.steps.push({ uri, range, text });
  }
  insert(uri: Uri, at: Position, text: string) {
    this.replace(uri, new Range(at, at), text);
  }
  createFile(uri: Uri) {
    this.steps.push({ uri });
  }
}

export class CancellationTokenSource {
  token = {};
  cancel() {}
  dispose() {}
}

export class LanguageModelError extends Error {}
export const LanguageModelChatMessage = { User: (content: string) => ({ role: 1, content }) };
export const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2 };
export const ProgressLocation = { Window: 10, Notification: 15 };
export const ConfigurationTarget = { Global: 1 };
export const CodeActionKind = { QuickFix: "quickfix" };

export class FakeDocument {
  version = 1;
  isDirty = false;
  isClosed = false;
  constructor(
    readonly uri: Uri,
    public text: string,
  ) {}
  getText(range?: Range) {
    return range ? this.text.slice(this.offsetAt(range.start), this.offsetAt(range.end)) : this.text;
  }
  offsetAt({ line, character }: Position) {
    const before = this.text.split("\n").slice(0, line);
    return before.reduce((sum, text) => sum + text.length + 1, 0) + character;
  }
  /** Where these words are. */
  find(words: string): Range {
    const start = this.text.indexOf(words);
    if (start < 0) throw new Error(`Not in the document: ${words}`);
    const at = (offset: number) => {
      const before = this.text.slice(0, offset).split("\n");
      return new Position(before.length - 1, before.at(-1)?.length ?? 0);
    };
    return new Range(at(start), at(start + words.length));
  }
}

const events = {
  open: new Emitter<FakeDocument>(),
  change: new Emitter<unknown>(),
  save: new Emitter<FakeDocument>(),
  delete: new Emitter<{ files: Uri[] }>(),
  rename: new Emitter<{ files: Array<{ oldUri: Uri; newUri: Uri }> }>(),
  watch: { create: new Emitter<Uri>(), change: new Emitter<Uri>(), delete: new Emitter<Uri>() },
};

interface ActionProvider {
  provideCodeActions(document: FakeDocument, range: Range): Promise<CodeAction[]>;
}
type Run = (progress: unknown, token: unknown) => unknown;

/** Everything a test can set or look at. `reset` starts a new session. */
export const state = {
  settings: new Map<string, unknown>(),
  secrets: new Map<string, string>(),
  memory: new Map<string, unknown>(),
  documents: [] as FakeDocument[],
  folders: [] as Array<{ uri: Uri; name: string; index: number }>,
  /** Findings by the name of their collection, then by file. */
  collections: new Map<string, Map<string, { uri: Uri; found: readonly Diagnostic[] }>>(),
  commands: new Map<string, () => unknown>(),
  actions: undefined as ActionProvider | undefined,
  models: [] as unknown[],
  log: [] as string[],
  reset() {
    const { watch, ...others } = events;
    for (const emitter of [...Object.values(watch), ...Object.values(others)]) emitter.clear();
    for (const map of [this.settings, this.secrets, this.memory, this.collections, this.commands]) map.clear();
    this.documents = [];
    this.folders = [];
    this.models = [];
    this.log = [];
    this.actions = undefined;
    workspace.isTrusted = true;
    window.activeTextEditor = undefined;
    for (const mock of Object.values(window)) if (vi.isMockFunction(mock)) mock.mockReset();
    window.withProgress.mockImplementation((_options: unknown, run: Run) =>
      run({ report() {} }, { onCancellationRequested: () => ({ dispose() {} }) }),
    );
    window.showInformationMessage.mockResolvedValue(undefined);
    window.showErrorMessage.mockResolvedValue(undefined);
    window.showQuickPick.mockResolvedValue(undefined);
  },
  addFolder(path: string) {
    const uri = Uri.file(path);
    const folder = { uri, name: path.split(/[\\/]/).at(-1) ?? "", index: this.folders.length };
    this.folders.push(folder);
    return folder;
  },
  found(collection: string, uri: Uri): readonly Diagnostic[] {
    return this.collections.get(collection)?.get(uri.toString())?.found ?? [];
  },
  /** What the Problems panel shows, such as "repo/CLAUDE.md:3 broken-reference". */
  problems(): string[] {
    const all = [...this.collections.values()].flatMap((files) => [...files.values()]);
    return all
      .flatMap(({ uri, found }) => {
        const folder = this.folders.find((candidate) => uri.path.startsWith(`${candidate.uri.path}/`));
        const path = folder ? folder.name + uri.path.slice(folder.uri.path.length) : uri.path;
        return found.map(({ range, code }) => {
          return `${path}:${range.start.line + 1} ${typeof code === "string" ? code : code?.value}`;
        });
      })
      .sort();
  },
};

export const window = {
  activeTextEditor: undefined as { document: FakeDocument } | undefined,
  withProgress: vi.fn(),
  showInformationMessage: vi.fn(),
  showErrorMessage: vi.fn(),
  showQuickPick: vi.fn(),
  showInputBox: vi.fn(),
  setStatusBarMessage: vi.fn(),
  createOutputChannel: () => ({
    error: (text: unknown) => state.log.push(String(text)),
    warn: (text: unknown) => state.log.push(String(text)),
    dispose() {},
  }),
};

export const commands = {
  registerCommand(name: string, run: () => unknown) {
    state.commands.set(name, run);
    return { dispose() {} };
  },
  executeCommand: async (name: string) => state.commands.get(name)?.(),
};

export const lm = { selectChatModels: async () => state.models };

export const languages = {
  createDiagnosticCollection(name: string) {
    const files = new Map<string, { uri: Uri; found: readonly Diagnostic[] }>();
    state.collections.set(name, files);
    return {
      set: (uri: Uri, found: readonly Diagnostic[]) => void files.set(uri.toString(), { uri, found }),
      delete: (uri: Uri) => void files.delete(uri.toString()),
      clear: () => files.clear(),
      dispose() {},
    };
  },
  registerCodeActionsProvider(_selector: unknown, provider: ActionProvider) {
    state.actions = provider;
    return { dispose() {} };
  },
};

export const workspace = {
  isTrusted: true,
  get textDocuments() {
    return state.documents;
  },
  get workspaceFolders() {
    return state.folders.length > 0 ? state.folders : undefined;
  },
  getWorkspaceFolder(uri: Uri) {
    if (uri.scheme !== "file") return undefined;
    return state.folders.find((folder) => `${uri.path}/`.startsWith(`${folder.uri.path}/`));
  },
  getConfiguration: () => ({
    get: (key: string, fallback: unknown) => state.settings.get(key) ?? fallback,
    update: async (key: string, value: unknown) => void state.settings.set(key, value),
  }),
  fs: { readFile: async (uri: Uri) => readFileSync(uri.fsPath) },
  createFileSystemWatcher: () => ({
    onDidCreate: events.watch.create.event,
    onDidChange: events.watch.change.event,
    onDidDelete: events.watch.delete.event,
    dispose() {},
  }),
  onDidOpenTextDocument: events.open.event,
  onDidChangeTextDocument: events.change.event,
  onDidSaveTextDocument: events.save.event,
  onDidDeleteFiles: events.delete.event,
  onDidRenameFiles: events.rename.event,
};

/** What a person, or another program, does. */
export const user = {
  open(uri: Uri): FakeDocument {
    const existing = state.documents.find((document) => document.uri.toString() === uri.toString());
    if (existing) return existing;
    const document = new FakeDocument(uri, readFileSync(uri.fsPath, "utf8"));
    state.documents.push(document);
    events.open.fire(document);
    return document;
  },
  /** A text that is no file, such as a commit message, a log or the question in a chat. */
  openOther(scheme: string): FakeDocument {
    const document = new FakeDocument(Uri.parse(`${scheme}:${state.documents.length}`), "");
    state.documents.push(document);
    return document;
  },
  edit(document: FakeDocument, range: Range, text: string) {
    const [start, end] = [document.offsetAt(range.start), document.offsetAt(range.end)];
    document.text = document.text.slice(0, start) + text + document.text.slice(end);
    document.version++;
    document.isDirty = true;
    events.change.fire({ document, contentChanges: [{ range, text }] });
  },
  replace(document: FakeDocument, words: string, text: string) {
    user.edit(document, document.find(words), text);
  },
  save(document: FakeDocument) {
    writeFileSync(document.uri.fsPath, document.text);
    document.isDirty = false;
    events.save.fire(document);
  },
  close(document: FakeDocument) {
    document.isClosed = true;
    state.documents = state.documents.filter((open) => open !== document);
  },
  /** Closes what is open and tells about it, as the editor does for its own file list. */
  deleteInExplorer(uri: Uri) {
    for (const document of state.documents.filter((open) => `${open.uri.path}/`.startsWith(`${uri.path}/`))) {
      user.close(document);
    }
    events.delete.fire({ files: [uri] });
  },
  renameInExplorer(oldUri: Uri, newUri: Uri) {
    events.rename.fire({ files: [{ oldUri, newUri }] });
  },
  /** The editor noticed a change on disk. An open document without unsaved changes is read again. */
  onDisk(event: keyof typeof events.watch, uri: Uri) {
    const open = state.documents.find((document) => document.uri.toString() === uri.toString());
    if (open && !open.isDirty && event === "change") {
      const lines = open.text.split("\n");
      const all = new Range(0, 0, lines.length - 1, lines.at(-1)?.length ?? 0);
      user.edit(open, all, readFileSync(uri.fsPath, "utf8"));
      open.isDirty = false;
    }
    events.watch[event].fire(uri);
  },
  lightBulb: async (document: FakeDocument, range: Range) =>
    (await state.actions?.provideCodeActions(document, range)) ?? [],
  apply(action: CodeAction) {
    for (const { uri, range, text } of action.edit?.steps ?? []) {
      if (range) user.edit(user.open(uri), range, text ?? "");
      else if (!existsSync(uri.fsPath)) writeFileSync(uri.fsPath, "");
    }
  },
};

export function fakeContext(storage: string) {
  return {
    subscriptions: [] as Array<{ dispose(): void }>,
    globalStorageUri: Uri.file(storage),
    secrets: {
      get: async (key: string) => state.secrets.get(key),
      store: async (key: string, value: string) => void state.secrets.set(key, value),
      delete: async (key: string) => void state.secrets.delete(key),
    },
    workspaceState: {
      get: (key: string, fallback: unknown) => state.memory.get(key) ?? fallback,
      update: async (key: string, value: unknown) => void state.memory.set(key, value),
    },
  };
}
