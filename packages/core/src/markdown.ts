import type { Nodes, Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";

export interface Span {
  start: number;
  end: number;
}

export interface LinkTarget extends Span {
  url: string;
}

export interface Heading extends Span {
  level: number;
  text: string;
}

export interface MarkdownInfo {
  links: LinkTarget[];
  headings: Heading[];
  /** Code spans, code blocks and HTML comments, in document order. */
  opaque: Span[];
}

/**
 * Extracts what the rules need from Markdown. `bodyStart` skips frontmatter,
 * which a CommonMark parser would otherwise read as a heading.
 */
export function parseMarkdown(text: string, bodyStart = 0): MarkdownInfo {
  const info: MarkdownInfo = { links: [], headings: [], opaque: [] };
  const tree: Root = fromMarkdown(text.slice(bodyStart));
  visit(tree, (node) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return;
    const span = { start: start + bodyStart, end: end + bodyStart };
    if (node.type === "link" || node.type === "image" || node.type === "definition") {
      // CommonMark has no footnotes, so it reads "[^1]: note" as a definition.
      const isFootnote = node.type === "definition" && node.identifier.startsWith("^");
      if (!isFootnote) info.links.push({ ...span, url: node.url });
    } else if (node.type === "heading") {
      info.headings.push({ ...span, level: node.depth, text: plainText(node).trim() });
    } else if (node.type === "code" || node.type === "inlineCode") {
      info.opaque.push(span);
    } else if (node.type === "html" && node.value.startsWith("<!--")) {
      info.opaque.push(span);
    }
  });
  return info;
}

function visit(node: Nodes, callback: (node: Nodes) => void): void {
  callback(node);
  if ("children" in node) for (const child of node.children) visit(child, callback);
}

function plainText(node: Nodes): string {
  if ("value" in node) return node.value;
  if (node.type === "image") return node.alt ?? "";
  return "children" in node ? node.children.map(plainText).join("") : "";
}
