export type Severity = "error" | "warning" | "info";

/** Zero-based position. `character` counts UTF-16 code units, as editors do. */
export interface Position {
  line: number;
  character: number;
}

/** Zero-based, end-exclusive range. */
export interface Range {
  line: number;
  character: number;
  endLine: number;
  endCharacter: number;
}

export interface RelatedLocation {
  file: string;
  range: Range;
  message: string;
}

export interface Diagnostic {
  ruleId: string;
  severity: Severity;
  /** Workspace-relative path with forward slashes. */
  file: string;
  range: Range;
  message: string;
  suggestion?: string;
  related?: RelatedLocation;
  /**
   * Only on model findings. False means the model's quote is not in the file, so
   * the finding is probably invented and must never fail a build.
   */
  verified?: boolean;
}

export type EntryType = "file" | "directory" | "symlink" | "other";

export interface DirEntry {
  name: string;
  type: EntryType;
}

/**
 * The only way core reaches a file system. Every path passed in or returned is
 * absolute and uses forward slashes, with a drive letter on Windows ("C:/repo").
 */
export interface Host {
  /** False on file systems where "A.md" and "a.md" are the same file. */
  readonly caseSensitive: boolean;
  readFile(path: string): Promise<string>;
  readDir(path: string): Promise<DirEntry[]>;
  /** Resolves symlinks. Returns null when nothing exists at the path. */
  realPath(path: string): Promise<string | null>;
  /** Follows symlinks. Returns null when nothing exists at the path. */
  stat(path: string): Promise<{ type: "file" | "directory" | "other"; size: number } | null>;
}
