import { CONFIG_FILE_NAME, ConfigError, instructionKind, lint } from "linejudge-core";
import * as vscode from "vscode";
import { Findings } from "./findings.js";
import { documentVersions, editorHost, pathIn, readConfig } from "./workspace.js";

const DELAY_MS = 300;

/** Runs the offline rules on open instruction files, shortly after each change. */
export class OfflineCheck implements vscode.Disposable {
  readonly findings = new Findings("linejudge");
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly running = new Map<string, AbortController>();

  constructor(private readonly log: vscode.LogOutputChannel) {}

  /** Checks all open instruction files of a folder. A file they import can change their result too. */
  schedule(folder: vscode.WorkspaceFolder | undefined, delay = DELAY_MS): void {
    if (folder?.uri.scheme !== "file") return;
    const key = folder.uri.toString();
    clearTimeout(this.timers.get(key));
    this.running.get(key)?.abort();
    this.timers.set(
      key,
      setTimeout(() => void this.run(folder, "open files"), delay),
    );
  }

  scheduleAll(): void {
    for (const folder of vscode.workspace.workspaceFolders ?? []) this.schedule(folder, 0);
  }

  async run(folder: vscode.WorkspaceFolder, scope: "open files" | "everything"): Promise<void> {
    const key = folder.uri.toString();
    const controller = new AbortController();
    this.running.get(key)?.abort();
    this.running.set(key, controller);
    const isCurrent = documentVersions();
    try {
      const config = await readConfig(folder);
      const open = vscode.workspace.textDocuments
        .filter((document) => !document.isClosed)
        .flatMap((document) => pathIn(folder, document.uri) ?? [])
        .filter((path) => instructionKind(path, config));
      const paths = scope === "everything" ? [] : open.map((path) => `${folder.uri.fsPath}/${path}`);
      if (scope === "open files" && paths.length === 0) {
        this.findings.clear(vscode.Uri.joinPath(folder.uri, CONFIG_FILE_NAME));
        return;
      }
      const host = await editorHost(folder);
      const result = await lint({ host, root: folder.uri.fsPath, config, paths, signal: controller.signal });
      // An edit made in the meantime has already scheduled the next run.
      if (controller.signal.aborted || !isCurrent()) return;
      const checked = result.files.map((file) => file.path);
      this.findings.set(folder, [...checked, CONFIG_FILE_NAME], result.diagnostics);
      for (const { path, reason } of result.skipped) this.log.warn(`Not checked: ${path} (${reason})`);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ConfigError) this.showConfigProblem(folder, error);
      else this.log.error(error instanceof Error ? error : String(error));
    } finally {
      if (this.running.get(key) === controller) this.running.delete(key);
    }
  }

  private showConfigProblem(folder: vscode.WorkspaceFolder, { message, position }: ConfigError): void {
    const { line, character } = position ?? { line: 0, character: 0 };
    const range = { line, character, endLine: line, endCharacter: character + 1 };
    const diagnostic = { ruleId: "configuration", severity: "error" as const, file: CONFIG_FILE_NAME, range, message };
    this.findings.set(folder, [CONFIG_FILE_NAME], [diagnostic]);
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    for (const controller of this.running.values()) controller.abort();
    this.findings.dispose();
  }
}
