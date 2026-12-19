import { CONFIG_FILE_NAME, type Diagnostic, type Range, RULE_IDS, ruleDocsUrl } from "linejudge-core";
import * as vscode from "vscode";
import { moveRange } from "./ranges.js";
import { shortList, turnOffRule } from "./text.js";

const SEVERITIES = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  info: vscode.DiagnosticSeverity.Information,
} as const;

const SOURCE = "linejudge";

function toEditorRange({ line, character, endLine, endCharacter }: Range): vscode.Range {
  return new vscode.Range(line, character, endLine, endCharacter);
}

/** Findings in the Problems panel, with what is needed to fix them. */
export class Findings implements vscode.Disposable {
  private readonly collection: vscode.DiagnosticCollection;
  private readonly byFile = new Map<string, { uri: vscode.Uri; found: Diagnostic[] }>();

  constructor(name: string) {
    this.collection = vscode.languages.createDiagnosticCollection(name);
  }

  /** Replaces the findings of these files. Files without findings are cleared. */
  set(folder: vscode.WorkspaceFolder, files: Iterable<string>, diagnostics: readonly Diagnostic[]): void {
    for (const file of new Set([...files, ...diagnostics.map((found) => found.file)])) {
      const uri = vscode.Uri.joinPath(folder.uri, file);
      const found = diagnostics.filter((diagnostic) => diagnostic.file === file);
      this.byFile.set(uri.toString(), { uri, found });
      this.show(uri, folder);
    }
  }

  private show(uri: vscode.Uri, folder: vscode.WorkspaceFolder): void {
    const entries = this.byFile.get(uri.toString())?.found ?? [];
    this.collection.set(
      uri,
      entries.map((found) => {
        const diagnostic = new vscode.Diagnostic(toEditorRange(found.range), found.message, SEVERITIES[found.severity]);
        diagnostic.source = SOURCE;
        // The user's own rules have no page to open.
        diagnostic.code = RULE_IDS.includes(found.ruleId)
          ? { value: found.ruleId, target: vscode.Uri.parse(ruleDocsUrl(found.ruleId)) }
          : found.ruleId;
        if (found.related) {
          const uriOfOther = vscode.Uri.joinPath(folder.uri, found.related.file);
          const location = new vscode.Location(uriOfOther, toEditorRange(found.related.range));
          diagnostic.relatedInformation = [new vscode.DiagnosticRelatedInformation(location, found.related.message)];
        }
        return diagnostic;
      }),
    );
  }

  /** Keeps findings at their text while the document changes, and drops those whose text changed. */
  follow({ document, contentChanges }: vscode.TextDocumentChangeEvent): void {
    const entry = this.byFile.get(document.uri.toString());
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (!entry || entry.found.length === 0 || !folder) return;
    for (const { range, text } of contentChanges) {
      const { start, end } = range;
      const changed = { line: start.line, character: start.character, endLine: end.line, endCharacter: end.character };
      entry.found = entry.found.flatMap((found) => {
        const moved = moveRange(found.range, { range: changed, text });
        return moved ? [{ ...found, range: moved }] : [];
      });
    }
    this.show(document.uri, folder);
  }

  clear(uri: vscode.Uri): void {
    this.byFile.delete(uri.toString());
    this.collection.delete(uri);
  }

  clearAll(): void {
    this.byFile.clear();
    this.collection.clear();
  }

  at(uri: vscode.Uri, range: vscode.Range): Diagnostic[] {
    const found = this.byFile.get(uri.toString())?.found ?? [];
    return found.filter((diagnostic) => toEditorRange(diagnostic.range).intersection(range));
  }

  dispose(): void {
    this.collection.dispose();
  }
}

/** Applies a suggested rewrite, or turns a rule off. */
export class QuickFixes implements vscode.CodeActionProvider {
  static readonly kinds = [vscode.CodeActionKind.QuickFix];

  constructor(private readonly sources: readonly Findings[]) {}

  async provideCodeActions(document: vscode.TextDocument, range: vscode.Range): Promise<vscode.CodeAction[]> {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    const found = this.sources.flatMap((source) => source.at(document.uri, range));
    if (!folder || found.length === 0) return [];

    const actions: vscode.CodeAction[] = [];
    for (const { suggestion, range: where } of found) {
      if (!suggestion) continue;
      const title = `Replace with: ${shortList([suggestion.replace(/\s+/g, " ").slice(0, 60)])}`;
      const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
      action.edit = new vscode.WorkspaceEdit();
      action.edit.replace(document.uri, toEditorRange(where), suggestion);
      actions.push(action);
    }
    for (const ruleId of new Set(found.map((diagnostic) => diagnostic.ruleId))) {
      if (!RULE_IDS.includes(ruleId)) continue;
      const action = new vscode.CodeAction(`Turn off ${ruleId} in ${CONFIG_FILE_NAME}`, vscode.CodeActionKind.QuickFix);
      const edit = await turnOffEdit(folder, ruleId);
      if (edit) {
        action.edit = edit;
        actions.push(action);
      }
    }
    return actions;
  }
}

async function turnOffEdit(folder: vscode.WorkspaceFolder, ruleId: string): Promise<vscode.WorkspaceEdit | null> {
  const uri = vscode.Uri.joinPath(folder.uri, CONFIG_FILE_NAME);
  const existing = await readText(uri);
  let text: string;
  try {
    text = turnOffRule(existing, ruleId);
  } catch {
    // The file is damaged. Its own error is already in the Problems panel.
    return null;
  }
  const edit = new vscode.WorkspaceEdit();
  if (existing !== null) {
    const lines = existing.split(/\r\n|\r|\n/);
    edit.replace(uri, new vscode.Range(0, 0, lines.length - 1, lines.at(-1)?.length ?? 0), text);
  } else {
    // In two steps, because VS Code 1.128 cannot apply a new file together with its content.
    edit.createFile(uri, { ignoreIfExists: true });
    edit.insert(uri, new vscode.Position(0, 0), text);
  }
  return edit;
}

/** Reads a file without opening it, because opening one starts a new check. */
async function readText(uri: vscode.Uri): Promise<string | null> {
  const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());
  if (open) return open.getText();
  try {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return null;
  }
}
