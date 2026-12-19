import type { LinkTarget, Span } from "./markdown.js";

export interface ImportCandidate extends Span {
  /** Path as written, without "@", escapes or a "#section" suffix. */
  path: string;
  /**
   * True when the text can only be meant as a path. Otherwise it may be an
   * npm scope, a decorator or a person, and is an import only if it resolves.
   */
  explicit: boolean;
}

const DOCUMENT_EXTENSION = /\.(?:md|mdx|mdc|markdown|txt)$/i;
const DATA_FILE = /^[^/]+\.(?:json|jsonc|ya?ml|toml)$/i;

/**
 * Finds "@path" imports outside code. An import starts after whitespace or at
 * the start of a line and ends at the first space that has no backslash before it.
 */
export function findImports(text: string, opaque: readonly Span[], bodyStart = 0): ImportCandidate[] {
  const found: ImportCandidate[] = [];
  for (const match of text.matchAll(/(?<=^|[\s(])@((?:\\ |[^\s\\`"'<>])+)/gm)) {
    const start = match.index;
    if (start < bodyStart || opaque.some((span) => start >= span.start && start < span.end)) continue;
    const written = withoutEnd(match[1] ?? "");
    const path = (written.split("#")[0] ?? "").replaceAll("\\ ", " ");
    if (path === "" || path.includes("@")) continue;
    found.push({ start, end: start + 1 + written.length, path, explicit: isExplicitPath(path) });
  }
  return found;
}

/** Cuts off the punctuation of the sentence. A regular expression would take minutes for a long row of dots. */
function withoutEnd(text: string): string {
  let end = text.length;
  while (end > 0 && ".,;:!?)]}*_".includes(text.charAt(end - 1))) end--;
  return text.slice(0, end);
}

function isExplicitPath(path: string): boolean {
  // "@docs/{feature}.md" and "@docs/*.md" describe many files.
  if (/[{}*$]/.test(path)) return false;
  // "@/components" is a common TypeScript alias, so a leading slash proves nothing.
  if (/^(?:\.{1,2}|~|[A-Za-z]:)\//.test(path)) return true;
  return DOCUMENT_EXTENSION.test(path) || DATA_FILE.test(path);
}

/**
 * Returns the file path a Markdown link points to, or null when the link is not
 * a relative file reference: URLs, anchors, templates, and links that start with
 * "/", whose base depends on where the page is served.
 */
export function linkedPath(link: Pick<LinkTarget, "url">): string | null {
  const target = link.url.split(/[?#]/)[0] ?? "";
  if (target === "" || /[{}<>$*]|^[/@]|^\.{3,}$/.test(target)) return null;
  const hasScheme = /^[A-Za-z][A-Za-z0-9+.-]+:/.test(target);
  if (hasScheme) return null;
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}
