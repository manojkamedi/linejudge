import * as vscode from "vscode";
import { QuickFixes } from "./findings.js";
import { ModelCheck } from "./model-check.js";
import { OfflineCheck } from "./offline-check.js";

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("Linejudge", { log: true });
  const model = new ModelCheck(context, log);
  const offline = new OfflineCheck(log, (folder, config) => model.findings.applyConfig(folder, config));
  const folderOf = (uri: vscode.Uri) => vscode.workspace.getWorkspaceFolder(uri);

  const command = (name: string, run: () => unknown) => vscode.commands.registerCommand(`linejudge.${name}`, run);

  // Agents, Git and other programs change files too, and a link can lead to any file.
  const watcher = vscode.workspace.createFileSystemWatcher("**/*");
  const onDisk = (act: (uri: vscode.Uri) => void) => (uri: vscode.Uri) => {
    if (!/\/(?:node_modules|\.git)\//.test(`${uri.path}/`)) act(uri);
  };
  const isGone = (uri: vscode.Uri) => {
    offline.findings.remove(uri);
    model.findings.remove(uri);
    offline.scheduleOnce(folderOf(uri));
  };

  context.subscriptions.push(
    log,
    offline,
    model,
    watcher,
    watcher.onDidCreate(onDisk((uri) => offline.scheduleOnce(folderOf(uri)))),
    watcher.onDidChange(
      onDisk((uri) => {
        const isText = /\.(?:md|mdx|mdc|markdown|txt|json)$|rules$/i.test(uri.path);
        if (isText || offline.findings.mentions(uri)) offline.scheduleOnce(folderOf(uri));
        void model.fileChanged(uri);
      }),
    ),
    watcher.onDidDelete(onDisk(isGone)),
    vscode.workspace.onDidOpenTextDocument((document) => {
      if (model.findings.mentions(document.uri)) model.findings.verify(document.uri, document.getText());
      offline.schedule(folderOf(document.uri));
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.contentChanges.length === 0 || event.document.uri.scheme !== "file") return;
      offline.schedule(folderOf(event.document.uri));
      model.documentChanged(event.document);
      model.findings.follow(event);
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      const isOn = vscode.workspace.getConfiguration("linejudge").get("modelCheckOnSave", false);
      if (isOn) void model.checkFile(document, "save");
    }),
    vscode.workspace.onDidDeleteFiles(({ files }) => {
      for (const uri of files) isGone(uri);
    }),
    vscode.workspace.onDidRenameFiles(({ files }) => {
      for (const { oldUri } of files) isGone(oldUri);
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
