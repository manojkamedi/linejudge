import { relative } from "node:path";
import { CONFIG_FILE_NAME, type Config, createNodeHost, DEFAULT_CONFIG, type Host, parseConfig } from "linejudge-core";
import * as vscode from "vscode";

const disk = createNodeHost();

/** The path inside the folder, with forward slashes. Null for anything that is not a file on disk in it. */
export function pathIn(folder: vscode.WorkspaceFolder, uri: vscode.Uri): string | null {
  if (uri.scheme !== "file") return null;
  const path = relative(folder.uri.fsPath, uri.fsPath).replaceAll("\\", "/");
  return path === "" || path.startsWith("../") || /^[A-Za-z]:/.test(path) ? null : path;
}

/** Reads from disk, but sees unsaved changes in open editors. */
export async function editorHost(folder: vscode.WorkspaceFolder): Promise<Host> {
  const root = (await disk.realPath(folder.uri.fsPath.replaceAll("\\", "/"))) ?? folder.uri.fsPath;
  const fold = (path: string) => (disk.caseSensitive ? path : path.toLowerCase());
  const unsaved = new Map<string, string>();
  for (const document of vscode.workspace.textDocuments) {
    const path = document.isDirty ? pathIn(folder, document.uri) : null;
    if (path) unsaved.set(fold(`${root}/${path}`), document.getText());
  }
  return { ...disk, readFile: async (path) => unsaved.get(fold(path)) ?? disk.readFile(path) };
}

/** The folder's configuration. Throws a ConfigError when it has a mistake. */
export async function readConfig(folder: vscode.WorkspaceFolder): Promise<Config> {
  const uri = vscode.Uri.joinPath(folder.uri, CONFIG_FILE_NAME);
  const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());
  if (open) return parseConfig(open.getText() || "{}");
  let content: Uint8Array;
  try {
    content = await vscode.workspace.fs.readFile(uri);
  } catch {
    return DEFAULT_CONFIG;
  }
  return parseConfig(new TextDecoder().decode(content));
}

/** Versions of all open documents, to notice when a result has been overtaken by an edit. */
export function documentVersions(): () => boolean {
  const versions = new Map(
    vscode.workspace.textDocuments.map((document) => [document.uri.toString(), document.version]),
  );
  return () =>
    vscode.workspace.textDocuments.every((document) => {
      const version = versions.get(document.uri.toString());
      return version === undefined || version === document.version;
    });
}
