// Runs inside a real editor. See run.mjs.
const assert = require("node:assert/strict");
const vscode = require("vscode");

const ID = "manojkamedi.linejudge";

/** Waits for the condition instead of for a fixed time. */
async function until(what, condition, timeoutMs = 20_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const result = await condition();
    if (result) return result;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

exports.run = async () => {
  console.log(`editor ${vscode.version}, node ${process.versions.node}`);
  const extension = vscode.extensions.getExtension(ID);
  assert.ok(extension, "the extension is installed");
  await until("the extension starts by itself, because the folder has a CLAUDE.md", () => extension.isActive);

  const [folder] = vscode.workspace.workspaceFolders;
  const uri = vscode.Uri.joinPath(folder.uri, "CLAUDE.md");
  const found = (rule) =>
    vscode.languages.getDiagnostics(uri).filter(({ source, code }) => source === "linejudge" && code.value === rule);

  const document = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(document);
  const [missing] = await until("a missing import is reported", () => {
    const broken = found("broken-reference");
    return broken.length > 0 && broken;
  });
  assert.equal(document.getText(missing.range), "@docs/deploy.md");
  assert.equal(missing.severity, vscode.DiagnosticSeverity.Error);

  const actions = await vscode.commands.executeCommand("vscode.executeCodeActionProvider", uri, missing.range);
  const turnOff = actions.find(({ title }) => title === "Turn off broken-reference in linejudge.config.json");
  assert.ok(turnOff, "there is a quick fix that turns the rule off");

  // An unsaved edit counts at once.
  const edit = new vscode.WorkspaceEdit();
  edit.delete(uri, new vscode.Range(0, 0, document.lineCount, 0));
  await vscode.workspace.applyEdit(edit);
  await until(
    "the findings follow an unsaved edit",
    () => found("broken-reference").length === 0 && found("empty-file").length === 1,
  );
  await vscode.commands.executeCommand("undo");
  await until("undo brings the findings back", () => found("broken-reference").length > 0);

  await vscode.workspace.applyEdit(turnOff.edit);
  await until("the quick fix takes effect", () => found("broken-reference").length === 0);

  const commands = await vscode.commands.getCommands(true);
  for (const { command } of extension.packageJSON.contributes.commands) assert.ok(commands.includes(command), command);
  console.log("SMOKE TEST PASSED");
};
