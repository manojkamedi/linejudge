import { TextDocument } from "./document.js";
import { type FrontmatterBlock, findFrontmatter } from "./frontmatter.js";
import { type MarkdownInfo, parseMarkdown } from "./markdown.js";
import { dirname, isAbsolute, join, normalize, relativeInside } from "./paths.js";
import type { Host } from "./types.js";

export interface SourceFile {
  path: string;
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

  /** A JSON object at a path below the root, null when there is no such file inside the workspace. */
  async readJson(path: string): Promise<Record<string, unknown> | "unreadable" | null> {
    if ((await this.resolve("", path)).status !== "file") return null;
    try {
      const data: unknown = JSON.parse(await this.host.readFile(join(this.root, path)));
      if (typeof data === "object" && data !== null && !Array.isArray(data)) return data as Record<string, unknown>;
    } catch {
      // Not valid JSON. Other tools report that.
    }
    return "unreadable";
  }

  private async load(path: string): Promise<SourceFile> {
    const absolute = join(this.root, path);
    const size = (await this.host.stat(absolute))?.size ?? 0;
    if (size > MAX_FILE_BYTES) throw new Error("The file is larger than 4 MiB, so it was not checked");
    const document = new TextDocument(await this.host.readFile(absolute));
    const frontmatter = findFrontmatter(document.text);
    const bodyStart = frontmatter?.bodyStart ?? 0;
    return { path, document, frontmatter, bodyStart, markdown: parseMarkdown(document.text, bodyStart) };
  }

  /**
   * Resolves `reference` as written in the file `from`. A target outside the
   * workspace, directly or through a symlink, is never opened.
   */
  async resolve(from: string, reference: string): Promise<Resolution> {
    if (reference.startsWith("~/")) return { status: "outside" };
    const target = isAbsolute(reference) ? normalize(reference) : join(dirname(`${this.root}/${from}`), reference);
    const path = relativeInside(this.root, target, this.host.caseSensitive);
    if (path === null) return { status: "outside" };
    const real = await this.host.realPath(target);
    if (real === null) return { status: "missing", path };
    if (relativeInside(this.root, real, this.host.caseSensitive) === null) return { status: "outside" };
    const info = await this.host.stat(real);
    if (info === null) return { status: "missing", path };
    return { status: info.type === "directory" ? "folder" : "file", path };
  }
}
