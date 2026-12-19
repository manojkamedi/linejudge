// Runs inside a real editor. See run.mjs.
const assert = require("node:assert/strict");
const vscode = require("vscode");

const ID = "manojkamedi.linejudge";

let current = "start";
const started = Date.now();

/** Names what is being tested, so that a failure says where it happened. */
function step(what) {
  current = what;
  console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${what}`);
}

/** Waits for the condition instead of for a fixed time. */
async function until(what, condition, timeoutMs = 20_000) {
  step(what);
  const end = Date.now() + timeoutMs;
  for (;;) {
    const result = await condition();
    if (result) return result;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

exports.run = async () => {
  try {
    await smokeTest();
    console.log("SMOKE TEST PASSED");
  } catch (error) {
    // GitHub shows a line in this form on the page of the run.
    console.log(`::error title=Editor test::VS Code ${vscode.version}, at "${current}": ${error}`);
    throw error;
  }
};

async function smokeTest() {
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

  // The editor may cancel a request while it is still starting. The light bulb simply asks again, and so does this.
  const quickFixes = async (range) => {
    try {
      return await vscode.commands.executeCommand("vscode.executeCodeActionProvider", uri, range);
    } catch (error) {
      if (String(error).includes("Canceled")) return undefined;
      throw error;
    }
  };
  const turnOff = await until("a quick fix offers to turn the rule off", async () =>
    (await quickFixes(missing.range))?.find(
      ({ title }) => title === "Turn off broken-reference in linejudge.config.json",
    ),
  );

  // An unsaved edit counts at once.
  step("an edit is applied");
  const edit = new vscode.WorkspaceEdit();
  edit.delete(uri, new vscode.Range(0, 0, document.lineCount, 0));
  await vscode.workspace.applyEdit(edit);
  await until(
    "the findings follow an unsaved edit",
    () => found("broken-reference").length === 0 && found("empty-file").length === 1,
  );
  step("undo");
  await vscode.commands.executeCommand("undo");
  await until("undo brings the findings back", () => found("broken-reference").length > 0);

  step("the quick fix is applied");
  await vscode.workspace.applyEdit(turnOff.edit);
  await until("the quick fix takes effect", () => found("broken-reference").length === 0);

  step("the configuration gets a comma too many");
  const configUri = vscode.Uri.joinPath(folder.uri, "linejudge.config.json");
  const config = await vscode.workspace.openTextDocument(configUri);
  const damage = new vscode.WorkspaceEdit();
  const damaged = '{\n  "rules": {\n    "oversized": "off",\n  }\n}\n';
  damage.replace(configUri, new vscode.Range(0, 0, config.lineCount, 0), damaged);
  await vscode.workspace.applyEdit(damage);
  const mistake = await until("a damaged configuration is reported", () =>
    vscode.languages.getDiagnostics(configUri).find(({ source }) => source === "linejudge"),
  );
  const { line, character } = mistake.range.start;
  assert.deepEqual([line, character], [3, 2], "the mark is where the file breaks");
  const [heading] = found("duplicate-heading");
  const offered = await until("the light bulb answers", () => quickFixes(heading.range));
  assert.ok(!offered.some(({ title }) => title.startsWith("Turn off")), "a damaged configuration is not overwritten");
  assert.equal(config.getText().replaceAll("\r\n", "\n"), damaged);

  const commands = await vscode.commands.getCommands(true);
  for (const { command } of extension.packageJSON.contributes.commands) assert.ok(commands.includes(command), command);
}
