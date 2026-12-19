// The small part of the editor's interface that the model check uses, kept in memory.
import { vi } from "vitest";

export class Uri {
  constructor(readonly fsPath: string) {}
  readonly scheme = "file";
  static file = (path: string) => new Uri(path);
  static parse = (text: string) => new Uri(text);
  static joinPath = (base: Uri, ...parts: string[]) => new Uri([base.fsPath, ...parts].join("/"));
  toString = () => `file://${this.fsPath}`;
}

export class Range {
  constructor(
    readonly startLine: number,
    readonly startCharacter: number,
    readonly endLine: number,
    readonly endCharacter: number,
  ) {}
}

export class Diagnostic {
  source?: string;
  code?: unknown;
  relatedInformation?: unknown[];
  constructor(
    readonly range: Range,
    readonly message: string,
    readonly severity: number,
  ) {}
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

export class LanguageModelError extends Error {}
export const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2 };
export const ProgressLocation = { Window: 10, Notification: 15 };
export const ConfigurationTarget = { Global: 1 };
export const CodeActionKind = { QuickFix: "quickfix" };

export interface FakeDocument {
  uri: Uri;
  version: number;
  isDirty: boolean;
  isClosed: boolean;
  getText(): string;
}

/** Everything a test can set or look at. `reset` starts a new session. */
export const state = {
  settings: new Map<string, unknown>(),
  secrets: new Map<string, string>(),
  memory: new Map<string, unknown>(),
  documents: [] as FakeDocument[],
  folder: "",
  /** Findings by collection and file. */
  shown: new Map<string, Diagnostic[]>(),
  models: [] as unknown[],
  reset() {
    this.settings.clear();
    this.secrets.clear();
    this.memory.clear();
    this.documents = [];
    this.shown.clear();
    this.models = [];
    workspace.isTrusted = true;
    for (const mock of Object.values(window)) mock.mockReset();
    window.withProgress.mockImplementation((_options: unknown, run: Run) =>
      run({ report() {} }, { onCancellationRequested: () => ({ dispose() {} }) }),
    );
    window.showInformationMessage.mockResolvedValue(undefined);
    window.showErrorMessage.mockResolvedValue(undefined);
    window.showQuickPick.mockResolvedValue(undefined);
  },
};

type Run = (progress: unknown, token: unknown) => unknown;

export const window = {
  withProgress: vi.fn(),
  showInformationMessage: vi.fn(),
  showErrorMessage: vi.fn(),
  showQuickPick: vi.fn(),
  showInputBox: vi.fn(),
  setStatusBarMessage: vi.fn(),
};

export const commands = { executeCommand: vi.fn() };
export const lm = { selectChatModels: async () => state.models };

export const languages = {
  createDiagnosticCollection: (name: string) => ({
    set: (uri: Uri, found: Diagnostic[]) => state.shown.set(`${name} ${uri.fsPath.split("/").at(-1)}`, found),
    delete: (uri: Uri) => state.shown.delete(`${name} ${uri.fsPath.split("/").at(-1)}`),
    clear: () => state.shown.clear(),
    dispose() {},
  }),
};

export const workspace = {
  isTrusted: true,
  get textDocuments() {
    return state.documents;
  },
  get workspaceFolders() {
    return [{ uri: new Uri(state.folder), name: "test", index: 0 }];
  },
  getWorkspaceFolder: () => workspace.workspaceFolders[0],
  getConfiguration: () => ({
    get: (key: string, fallback: unknown) => state.settings.get(key) ?? fallback,
    update: async (key: string, value: unknown) => {
      state.settings.set(key, value);
    },
  }),
  fs: {
    async readFile(uri: Uri) {
      const { readFile } = await import("node:fs/promises");
      return readFile(uri.fsPath);
    },
  },
};

export function fakeContext() {
  return {
    globalStorageUri: new Uri(`${state.folder}/../storage`),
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
