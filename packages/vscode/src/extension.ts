import { CONFIG_FILE_NAME } from "linejudge-core";
import * as vscode from "vscode";
import { QuickFixes } from "./findings.js";
import { ModelCheck } from "./model-check.js";
import { OfflineCheck } from "./offline-check.js";

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("Linejudge", { log: true });
  const offline = new OfflineCheck(log);
  const model = new ModelCheck(context, log);
  const folderOf = (uri: vscode.Uri) => vscode.workspace.getWorkspaceFolder(uri);

  const command = (name: string, run: () => unknown) => vscode.commands.registerCommand(`linejudge.${name}`, run);
  const configWatcher = vscode.workspace.createFileSystemWatcher(`**/${CONFIG_FILE_NAME}`);
  const configChanged = (uri: vscode.Uri) => offline.schedule(folderOf(uri));

  context.subscriptions.push(
    log,
    offline,
    model,
    configWatcher,
    configWatcher.onDidChange(configChanged),
    configWatcher.onDidCreate(configChanged),
    configWatcher.onDidDelete(configChanged),
    vscode.workspace.onDidOpenTextDocument(({ uri }) => offline.schedule(folderOf(uri))),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.contentChanges.length === 0 || event.document.uri.scheme !== "file") return;
      offline.schedule(folderOf(event.document.uri));
      model.cancel();
      model.findings.follow(event);
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      const isOn = vscode.workspace.getConfiguration("linejudge").get("modelCheckOnSave", false);
      if (isOn) void model.checkFile(document, "save");
    }),
    vscode.workspace.onDidDeleteFiles(({ files }) => {
      for (const uri of files) {
        offline.findings.clear(uri);
        model.findings.clear(uri);
      }
    }),
    vscode.languages.registerCodeActionsProvider(
      { scheme: "file" },
      new QuickFixes([offline.findings, model.findings]),
      { providedCodeActionKinds: QuickFixes.kinds },
    ),
    command("checkWorkspace", async () => {
      for (const folder of vscode.workspace.workspaceFolders ?? []) await offline.run(folder, "everything");
      await vscode.commands.executeCommand("workbench.actions.view.problems");
    }),
    command("modelCheckFile", () => model.checkFile(vscode.window.activeTextEditor?.document, "command")),
    command("modelCheckWorkspace", () => model.checkWorkspace()),
    command("chooseModelRules", () => model.chooseRules()),
    command("setApiKey", () => model.setApiKey()),
    command("removeApiKey", () => model.removeApiKey()),
  );
  offline.scheduleAll();
}
