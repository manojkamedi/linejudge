import { relative } from "node:path";
import { CONFIG_FILE_NAME, type Config, createNodeHost, type Host, loadConfig, parseConfig } from "linejudge-core";
import * as vscode from "vscode";

const disk = createNodeHost();

/** The path inside the folder, with forward slashes. Null for anything that is not a file on disk in it. */
export function pathIn(folder: vscode.WorkspaceFolder, uri: vscode.Uri): string | null {
  if (uri.scheme !== "file") return null;
  const path = relative(folder.uri.fsPath, uri.fsPath).replaceAll("\\", "/");
  return path === "" || path.startsWith("../") || /^[A-Za-z]:/.test(path) ? null : path;
}

export interface EditorHost extends Host {
  /** The texts read so far, by their path in the folder. */
  readonly seen: ReadonlyMap<string, string>;
  /** Those among them that say something else by now, in the editor or on disk. */
  changed(): Promise<Set<string>>;
  /** A tab or a finding can outlive its file, and a link can lead out of the folder. */
  place(path: string): Promise<"inside" | "outside" | "gone">;
}

/** Reads what the editor shows, and the disk for everything that is not open. */
export async function editorHost(folder: vscode.WorkspaceFolder): Promise<EditorHost> {
  const root = (await disk.realPath(folder.uri.fsPath.replaceAll("\\", "/"))) ?? folder.uri.fsPath;
  const prefix = root.endsWith("/") ? root : `${root}/`;
  const fold = (path: string) => (disk.caseSensitive ? path : path.toLowerCase());
  const openDocuments = () => {
    const documents = new Map<string, vscode.TextDocument>();
    for (const document of vscode.workspace.textDocuments) {
      const path = document.isClosed ? null : pathIn(folder, document.uri);
      if (path) documents.set(fold(prefix + path), document);
    }
    return documents;
  };
  const read = async (path: string, open: ReturnType<typeof openDocuments>) =>
    open.get(fold(path))?.getText() ?? (await disk.readFile(path));

  const atStart = openDocuments();
  const seen = new Map<string, string>();
  return {
    ...disk,
    seen,
    async readFile(path) {
      const text = await read(path, atStart);
      seen.set(path.slice(prefix.length), text);
      return text;
    },
    async changed() {
      const now = openDocuments();
      const changed = new Set<string>();
      const check = async ([path, text]: [string, string]) => {
        const current = await read(prefix + path, now).catch(() => null);
        if (current === null || plain(current) !== plain(text)) changed.add(path);
      };
      await Promise.all([...seen].map(check));
      return changed;
    },
    async place(path) {
      const real = await disk.realPath(prefix + path).catch(() => null);
      if (real === null) return "gone";
      return fold(real).startsWith(fold(prefix)) ? "inside" : "outside";
    },
  };
}

/** The editor hides the byte-order mark and uses one kind of line ending. */
const plain = (text: string) => text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");

/** The text on disk, or null when the file cannot be read. */
export async function readDisk(uri: vscode.Uri): Promise<string | null> {
  return disk.readFile(uri.fsPath).catch(() => null);
}

/** The folder's configuration. Throws a ConfigError when it has a mistake. */
export async function readConfig(folder: vscode.WorkspaceFolder): Promise<Config> {
  const uri = vscode.Uri.joinPath(folder.uri, CONFIG_FILE_NAME);
  const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());
  return open ? parseConfig(open.getText() || "{}") : loadConfig(disk, folder.uri.fsPath);
}
