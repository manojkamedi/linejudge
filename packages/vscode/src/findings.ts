import {
  CONFIG_FILE_NAME,
  type Config,
  type Diagnostic,
  instructionKind,
  type Range,
  type RelatedLocation,
  RULE_IDS,
  ruleDocsUrl,
} from "linejudge-core";
import * as vscode from "vscode";
import { moveRange, textAt } from "./ranges.js";
import { shorten, turnOffRule } from "./text.js";

const SEVERITIES = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  info: vscode.DiagnosticSeverity.Information,
} as const;

const SOURCE = "linejudge";

function toEditorRange({ line, character, endLine, endCharacter }: Range): vscode.Range {
  return new vscode.Range(line, character, endLine, endCharacter);
}

/** A finding, with what its two places say where nobody else would notice a change. */
export interface Finding extends Diagnostic {
  marked?: string;
  otherMarked?: string;
}

interface Entry {
  uri: vscode.Uri;
  folder: vscode.WorkspaceFolder;
  found: Finding[];
}

/** Findings in the Problems panel, with what is needed to fix them. */
export class Findings implements vscode.Disposable {
  private readonly collection: vscode.DiagnosticCollection;
  private readonly byFile = new Map<string, Entry>();
  /** The configuration of each folder at the last check. */
  private readonly configs = new Map<string, Config>();

  constructor(name: string) {
    this.collection = vscode.languages.createDiagnosticCollection(name);
  }

  /** Puts these findings in the place of the outdated ones of the same folder. */
  replace(
    folder: vscode.WorkspaceFolder,
    isOutdated: (found: Diagnostic) => boolean,
    diagnostics: readonly Finding[],
  ): void {
    this.update((found) => (isOutdated(found) ? null : found), folder);
    for (const file of new Set(diagnostics.map((found) => found.file))) {
      const uri = vscode.Uri.joinPath(folder.uri, file);
      const before = this.byFile.get(uri.toString());
      const kept = before?.folder.uri.toString() === folder.uri.toString() ? before.found : [];
      this.show({ uri, folder, found: [...kept, ...diagnostics.filter((found) => found.file === file)] });
    }
  }

  /** Changes each finding, or drops it for null. */
  private update(change: (found: Finding, entry: Entry) => Finding | null, only?: vscode.WorkspaceFolder): void {
    for (const entry of [...this.byFile.values()]) {
      if (only && entry.folder.uri.toString() !== only.uri.toString()) continue;
      const found = entry.found.flatMap((finding) => change(finding, entry) ?? []);
      const isSame = found.length === entry.found.length && found.every((finding, i) => finding === entry.found[i]);
      if (!isSame) this.show({ ...entry, found });
    }
  }

  private show(entry: Entry): void {
    const { uri, folder, found: findings } = entry;
    if (findings.length === 0) {
      this.byFile.delete(uri.toString());
      this.collection.delete(uri);
      return;
    }
    this.byFile.set(uri.toString(), entry);
    this.collection.set(
      uri,
      findings.map((found) => {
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

  /** Keeps both places of a finding at their text while a document changes, and drops it when one of them changed. */
  follow({ document, contentChanges }: vscode.TextDocumentChangeEvent): void {
    const edits = contentChanges.map(({ range: { start, end }, text }) => ({
      range: { line: start.line, character: start.character, endLine: end.line, endCharacter: end.character },
      text,
    }));
    const move = (range: Range) => edits.reduce<Range | null>((at, edit) => at && moveRange(at, edit), range);
    this.updatePlaces(document.uri, {
      own(found) {
        const range = move(found.range);
        return range === found.range ? found : range && { ...found, range };
      },
      other(found, related) {
        const range = move(related.range);
        return range === related.range ? found : range && withOtherPlace(found, related, range);
      },
    });
  }

  /** Drops the findings whose text is not there any more. For files that were changed while they were not open. */
  verify(uri: vscode.Uri, text: string): void {
    const isThere = (range: Range, marked: string | undefined) =>
      marked === undefined || textAt(text, range) === marked;
    this.updatePlaces(uri, {
      own: (found) => (isThere(found.range, found.marked) ? found : null),
      other: (found, related) => (isThere(related.range, found.otherMarked) ? found : null),
    });
  }

  /** Changes the findings in a file, and those elsewhere whose other side is in it. */
  private updatePlaces(
    uri: vscode.Uri,
    change: {
      own: (found: Finding) => Finding | null;
      other: (found: Finding, related: RelatedLocation) => Finding | null;
    },
  ): void {
    const name = uri.toString();
    this.update((found, entry) => {
      const result = entry.uri.toString() === name ? change.own(found) : found;
      const related = result?.related;
      return result && related && uriOf(entry, related.file) === name ? change.other(result, related) : result;
    });
  }

  /** Drops what the configuration has switched off since. */
  applyRules(folder: vscode.WorkspaceFolder, config: Config): void {
    const custom = new Set(config.customDiagnostics.map(({ name }) => `custom/${name}`));
    this.update((found) => {
      const { ruleId } = found;
      return config.rules[ruleId] === "off" || (ruleId.startsWith("custom/") && !custom.has(ruleId)) ? null : found;
    }, folder);
  }

  /** The same, and drops the findings in files that the configuration has left out since. */
  applyConfig(folder: vscode.WorkspaceFolder, config: Config): void {
    this.applyRules(folder, config);
    const everything = { ...config, include: undefined, ignore: [] };
    const before = this.configs.get(folder.uri.toString()) ?? everything;
    this.configs.set(folder.uri.toString(), config);
    this.update((found) => {
      const { file } = found;
      // A file that never had a kind was imported, or the user asked about it.
      const hadKind = instructionKind(file, everything) || instructionKind(file, before);
      return hadKind && !instructionKind(file, config) ? null : found;
    }, folder);
  }

  /** Forgets a file, or everything in a folder, that is gone. */
  remove(uri: vscode.Uri): void {
    const isGone = (other: string) => `${other}/`.startsWith(`${uri}/`);
    this.update((found, entry) => {
      const isOtherGone = found.related && isGone(uriOf(entry, found.related.file));
      return isGone(entry.uri.toString()) || isOtherGone ? null : found;
    });
  }

  /** The files of a folder that have findings. */
  files(folder: vscode.WorkspaceFolder): string[] {
    const entries = [...this.byFile.values()].filter((entry) => entry.folder.uri.toString() === folder.uri.toString());
    return [...new Set(entries.flatMap(({ found }) => found.map(({ file }) => file)))];
  }

  /** Whether a finding has one of its places in this file. */
  mentions(uri: vscode.Uri): boolean {
    const name = uri.toString();
    return [...this.byFile.values()].some(
      (entry) =>
        entry.uri.toString() === name ||
        entry.found.some(({ related }) => related && uriOf(entry, related.file) === name),
    );
  }

  at(uri: vscode.Uri, range: vscode.Range): Diagnostic[] {
    const found = this.byFile.get(uri.toString())?.found ?? [];
    return found.filter((diagnostic) => toEditorRange(diagnostic.range).intersection(range));
  }

  dispose(): void {
    this.collection.dispose();
  }
}

const uriOf = ({ folder }: Entry, file: string) => vscode.Uri.joinPath(folder.uri, file).toString();

/** The message ends with the line of the other side, so it has to move along. */
function withOtherPlace(found: Finding, related: RelatedLocation, range: Range): Finding {
  const old = `${related.file}:${related.range.line + 1}.`;
  const message = found.message.endsWith(old)
    ? `${found.message.slice(0, -old.length)}${related.file}:${range.line + 1}.`
    : found.message;
  return { ...found, message, related: { ...related, range } };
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
      const title = `Replace with: ${shorten(suggestion)}`;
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
