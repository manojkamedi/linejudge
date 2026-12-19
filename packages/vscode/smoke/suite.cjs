// Runs inside a real editor. See run.mjs.
const assert = require("node:assert/strict");
const { mkdirSync, rmSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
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
    const [folder] = vscode.workspace.workspaceFolders;
    if (folder.name === "empty") await firstFileTest(folder);
    else await smokeTest();
    console.log("SMOKE TEST PASSED");
  } catch (error) {
    // GitHub shows a line in this form on the page of the run.
    console.log(`::error title=Editor test::VS Code ${vscode.version}, at "${current}": ${error}`);
    throw error;
  }
};

/** The editor looks for instruction files only when a folder opens, and here there is none yet. */
async function firstFileTest(folder) {
  const extension = vscode.extensions.getExtension(ID);
  assert.equal(extension.isActive, false, "nothing to do in an empty folder");
  const uri = vscode.Uri.joinPath(folder.uri, "CLAUDE.md");
  writeFileSync(uri.fsPath, "# Rules\n\nRead @docs/deploy.md first.\n");
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
  await until("the first instruction file of a folder is checked", () =>
    vscode.languages.getDiagnostics(uri).some(({ source }) => source === "linejudge"),
  );
}

/** The editor reports no changes on disk in its first seconds. A change in that time would never be noticed. */
async function untilDiskIsWatched(folder) {
  const probe = join(folder.uri.fsPath, "probe.log");
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, "probe.log"));
  let isWatched = false;
  const notice = () => {
    isWatched = true;
  };
  watcher.onDidCreate(notice);
  watcher.onDidChange(notice);
  let count = 0;
  await until("the editor watches the disk", () => {
    // Now and then, because the editor reports changes that follow each other quickly as one.
    if (count++ % 10 === 0) writeFileSync(probe, String(count));
    return isWatched;
  });
  watcher.dispose();
  rmSync(probe);
}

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

  await untilDiskIsWatched(folder);
  // Agents and Git change files without the editor.
  const target = join(folder.uri.fsPath, "docs", "deploy.md");
  mkdirSync(join(folder.uri.fsPath, "docs"), { recursive: true });
  writeFileSync(target, "# Deploy\n");
  await until("the problem goes away when another program creates the missing file", () => {
    return found("broken-reference").every(({ range }) => document.getText(range) !== "@docs/deploy.md");
  });
  rmSync(target);
  await until("the problem comes back when the file is deleted", () => {
    return found("broken-reference").some(({ range }) => document.getText(range) === "@docs/deploy.md");
  });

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
