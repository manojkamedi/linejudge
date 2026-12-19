import { TextDocument } from "./document.js";
import { type FrontmatterBlock, findFrontmatter } from "./frontmatter.js";
import { type MarkdownInfo, parseMarkdown } from "./markdown.js";
import { dirname, isAbsolute, join, normalize, relativeInside } from "./paths.js";
import type { Host } from "./types.js";

export interface SourceFile {
  path: string;
  /** The same as `path`, except for a file that is reached through a symlink. */
  realPath: string;
  document: TextDocument;
  frontmatter: FrontmatterBlock | null;
  markdown: MarkdownInfo;
  bodyStart: number;
}

export type Resolution =
  { status: "file" | "folder"; path: string } | { status: "missing"; path: string } | { status: "outside" };

/** Claude Code skips larger files too, and no real instruction file comes close. */
const MAX_FILE_BYTES = 4 * 1024 * 1024;

/** Reads workspace files once each and resolves references between them. */
export class Workspace {
  private readonly sources = new Map<string, Promise<SourceFile>>();

  constructor(
    readonly host: Host,
    readonly root: string,
  ) {}

  read(path: string): Promise<SourceFile> {
    let source = this.sources.get(path);
    if (!source) {
      source = this.load(path);
      this.sources.set(path, source);
    }
    return source;
  }

  private async load(path: string): Promise<SourceFile> {
    const absolute = join(this.root, path);
    // Asked again right before reading, so that no name and no link found earlier can lead out of the workspace.
    const real = await this.host.realPath(absolute);
    if (real === null) throw new Error("The file does not exist");
    const realPath = relativeInside(this.root, real, this.host.caseSensitive);
    if (realPath === null) throw new Error("The file is outside the workspace, so it was not read");
    const info = await this.host.stat(real);
    if (info?.type !== "file") throw new Error("This is not an ordinary file");
    if (info.size > MAX_FILE_BYTES) throw new Error("The file is larger than 4 MiB, so it was not checked");
    const document = new TextDocument(await this.host.readFile(absolute));
    const frontmatter = findFrontmatter(document.text);
    const bodyStart = frontmatter?.bodyStart ?? 0;
    return { path, realPath, document, frontmatter, bodyStart, markdown: parse(document.text, bodyStart) };
  }

  /**
   * Resolves `reference` as written in the file `from`. A target outside the
   * workspace, directly or through a symlink, is never opened.
   */
  async resolve(from: string, reference: string): Promise<Resolution> {
    const written = await this.resolveFrom(from, reference);
    if (from === "" || written.status === "file" || written.status === "folder") return written;
    // Some tools start from the link to a file, others from the file itself. It is broken only when both fail.
    const { realPath } = await this.read(from);
    if (realPath === from) return written;
    const other = await this.resolveFrom(realPath, reference);
    return other.status === "file" || other.status === "folder" ? other : written;
  }

  private async resolveFrom(from: string, reference: string): Promise<Resolution> {
    const { host, root } = this;
    if (reference.startsWith("~/")) return { status: "outside" };
    const target = isAbsolute(reference) ? normalize(reference) : join(dirname(`${root}/${from}`), reference);
    const path = relativeInside(root, target, host.caseSensitive);
    if (path === null) return { status: "outside" };
    try {
      const real = await host.realPath(target);
      if (real === null) return { status: "missing", path };
      const realPath = relativeInside(root, real, host.caseSensitive);
      if (realPath === null) return { status: "outside" };
      const info = await host.stat(real);
      if (info === null) return { status: "missing", path };
      const isSameName = !host.caseSensitive && realPath.toLowerCase() === path.toLowerCase();
      return { status: info.type === "directory" ? "folder" : "file", path: isSameName ? realPath : path };
    } catch {
      // Something is there that may not be looked at. Reading an import will say why.
      return { status: "file", path };
    }
  }
}

function parse(text: string, bodyStart: number): MarkdownInfo {
  try {
    return parseMarkdown(text, bodyStart);
  } catch (error) {
    if (error instanceof RangeError) throw new Error("The file is nested too deeply to be checked");
    throw error;
  }
}
