import { CONFIG_FILE_NAME, type Config, ConfigError, type Diagnostic, instructionKind, lint } from "linejudge-core";
import * as vscode from "vscode";
import { Findings } from "./findings.js";
import { type EditorHost, editorHost, pathIn, readConfig } from "./workspace.js";

const DELAY_MS = 300;

type Scope = "open files" | "everything";

/** Runs the offline rules shortly after each change, on open instruction files and on those with findings. */
export class OfflineCheck implements vscode.Disposable {
  readonly findings = new Findings("linejudge");
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly running = new Map<string, AbortController>();
  /** For each folder and checked file: the files that its imports led to the last time. */
  private readonly imports = new Map<string, Map<string, readonly string[]>>();

  constructor(
    private readonly log: vscode.LogOutputChannel,
    /** Called with the configuration at the start of every check. */
    private readonly onConfig: (folder: vscode.WorkspaceFolder, config: Config) => void,
  ) {}

  /** Checks all open instruction files of a folder after an edit. A file they import can change their result too. */
  schedule(folder: vscode.WorkspaceFolder | undefined, delay = DELAY_MS): void {
    if (folder?.uri.scheme !== "file") return;
    clearTimeout(this.timers.get(folder.uri.toString()));
    this.running.get(runKey(folder, "open files"))?.abort();
    this.start(folder, delay);
  }

  /** The same after a change on disk. It puts nothing off, because some files, such as logs, change all the time. */
  scheduleOnce(folder: vscode.WorkspaceFolder | undefined): void {
    if (folder?.uri.scheme === "file" && !this.timers.has(folder.uri.toString())) this.start(folder, DELAY_MS);
  }

  scheduleAll(): void {
    for (const folder of vscode.workspace.workspaceFolders ?? []) this.schedule(folder, 0);
  }

  private start(folder: vscode.WorkspaceFolder, delay: number): void {
    const key = folder.uri.toString();
    const run = () => {
      this.timers.delete(key);
      void this.run(folder, "open files");
    };
    this.timers.set(key, setTimeout(run, delay));
  }

  async run(folder: vscode.WorkspaceFolder, scope: Scope): Promise<void> {
    const key = runKey(folder, scope);
    const controller = new AbortController();
    this.running.get(key)?.abort();
    this.running.set(key, controller);
    try {
      const config = await readConfig(folder);
      this.findings.applyRules(folder, config);
      this.onConfig(folder, config);
      const host = await editorHost(folder);
      const { paths, isOutdated } = await this.toCheck(folder, scope, config, host);
      if (controller.signal.aborted) return;
      if (scope === "open files" && paths.length === 0) {
        this.findings.replace(folder, isOutdated, []);
        return;
      }
      const result = await lint({ host, root: folder.uri.fsPath, config, paths, signal: controller.signal });
      // An edit or a change on disk in the meantime has already scheduled the next check of these files.
      const changed = await host.changed();
      if (controller.signal.aborted) return;
      // A file that can no longer be checked has no known findings either.
      const unread = result.skipped.map(({ path }) => ({ path, imports: [] }));
      const checked = this.checkedFiles(folder, scope, [...result.files, ...unread]);
      this.findings.replace(
        folder,
        (found) => !changed.has(found.file) && (scope === "everything" || checked.has(found.file) || isOutdated(found)),
        result.diagnostics.filter(({ file }) => !changed.has(file)),
      );
      for (const { path, reason } of result.skipped) this.log.warn(`Not checked: ${path} (${reason})`);
      // Something may have been typed while all files were read.
      if (scope === "everything") this.schedule(folder, 0);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ConfigError) this.showConfigProblem(folder, error);
      else this.log.error(error instanceof Error ? error : String(error));
    } finally {
      if (this.running.get(key) === controller) this.running.delete(key);
    }
  }

  /**
   * What a check after a change has to look at: the open files, and the files that a finding comes from, because
   * another program can fix those. A finding whose file is gone, or that no checked file leads to, is outdated.
   */
  private async toCheck(
    folder: vscode.WorkspaceFolder,
    scope: Scope,
    config: Config,
    host: EditorHost,
  ): Promise<{ paths: string[]; isOutdated: (found: Diagnostic) => boolean }> {
    const outdated = new Set([CONFIG_FILE_NAME]);
    const outside = new Set<string>();
    const isOutdated = ({ file, ruleId }: Diagnostic) =>
      outdated.has(file) || (outside.has(file) && ruleId !== "outside-workspace");
    if (scope === "everything") return { paths: [], isOutdated };
    const isChecked = async (path: string) =>
      instructionKind(path, config) !== undefined && (await host.place(path)) === "inside";
    const paths = new Set(await filter(openFiles(folder), isChecked));
    const imports = [...(this.imports.get(folder.uri.toString()) ?? [])];
    for (const file of this.findings.files(folder)) {
      const place = await host.place(file);
      // That it leads out of the folder is a finding itself, also for a folder of instruction files.
      if (place === "outside" && INSIDE.some((inside) => instructionKind(file + inside, config))) {
        outside.add(file);
        continue;
      }
      const entries = imports.filter(([, imported]) => imported.includes(file)).map(([entry]) => entry);
      const origins = place === "inside" ? await filter([file, ...entries], isChecked) : [];
      if (origins.length === 0) outdated.add(file);
      for (const origin of origins) paths.add(origin);
    }
    return { paths: [...paths].map((path) => `${folder.uri.fsPath}/${path}`), isOutdated };
  }

  /** The files whose findings are known now: the checked ones, and those they import or imported until now. */
  private checkedFiles(
    folder: vscode.WorkspaceFolder,
    scope: Scope,
    files: ReadonlyArray<{ path: string; imports: readonly string[] }>,
  ): Set<string> {
    const key = folder.uri.toString();
    const before = (scope === "open files" && this.imports.get(key)) || new Map<string, readonly string[]>();
    const checked = new Set<string>();
    for (const { path, imports } of files) {
      for (const file of [path, ...imports, ...(before.get(path) ?? [])]) checked.add(file);
      before.set(path, imports);
    }
    this.imports.set(key, before);
    return checked;
  }

  private showConfigProblem(folder: vscode.WorkspaceFolder, { message, position }: ConfigError): void {
    const { line, character } = position ?? { line: 0, character: 0 };
    const range = { line, character, endLine: line, endCharacter: character + 1 };
    const diagnostic = { ruleId: "configuration", severity: "error" as const, file: CONFIG_FILE_NAME, range, message };
    this.findings.replace(folder, ({ file }) => file === CONFIG_FILE_NAME, [diagnostic]);
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    for (const controller of this.running.values()) controller.abort();
    this.findings.dispose();
  }
}

const INSIDE = ["", "/a.md", "/a.mdc", "/a/SKILL.md"];

const runKey = (folder: vscode.WorkspaceFolder, scope: Scope) => `${scope} ${folder.uri}`;

function openFiles(folder: vscode.WorkspaceFolder): string[] {
  const open = vscode.workspace.textDocuments.filter((document) => !document.isClosed);
  return open.flatMap((document) => pathIn(folder, document.uri) ?? []);
}

async function filter<T>(items: readonly T[], test: (item: T) => Promise<boolean>): Promise<T[]> {
  const passed = await Promise.all(items.map(test));
  return items.filter((_, index) => passed[index]);
}
