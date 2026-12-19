import type { Heading as HeadingNode, Nodes, Root } from "mdast";
import { type CompileContext, fromMarkdown, type Token } from "mdast-util-from-markdown";

export interface Span {
  start: number;
  end: number;
}

export interface LinkTarget extends Span {
  url: string;
  /** Where the target is written, without its angle brackets. */
  target: Span;
}

export interface Heading extends Span {
  level: number;
  text: string;
}

export interface MarkdownInfo {
  links: LinkTarget[];
  /** Without those inside a quote or a list, which are examples and not sections. */
  headings: Heading[];
  /** Code spans, code blocks and HTML comments, in document order. */
  opaque: Span[];
}

/**
 * Emphasis does not matter to any rule, and a file made of stars and underscores takes
 * the parser minutes. Headings are short, so their text is read again with it.
 */
const WITHOUT_EMPHASIS = { extensions: [{ disable: { null: ["attention"] } }] };
const LONGEST_HEADING = 1000;

/**
 * Extracts what the rules need from Markdown. `bodyStart` skips frontmatter,
 * which a CommonMark parser would otherwise read as a heading.
 */
export function parseMarkdown(text: string, bodyStart = 0): MarkdownInfo {
  const info: MarkdownInfo = { links: [], headings: [], opaque: [] };
  // The tree says where a link is, but not where its target is.
  const targets: Span[] = [];
  function noteTarget(this: CompileContext, { start, end }: Token): void {
    targets.push({ start: start.offset + bodyStart, end: end.offset + bodyStart });
    this.buffer();
  }
  const enter = { resourceDestinationString: noteTarget, definitionDestinationString: noteTarget };
  const tree: Root = fromMarkdown(text.slice(bodyStart), { ...WITHOUT_EMPHASIS, mdastExtensions: [{ enter }] });
  visit(tree, (node, parent) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return;
    const span = { start: start + bodyStart, end: end + bodyStart };
    if (node.type === "link" || node.type === "image" || node.type === "definition") {
      // CommonMark has no footnotes, so it reads "[^1]: note" as a definition.
      const isFootnote = node.type === "definition" && node.identifier.startsWith("^");
      // The last one inside the link, because its label can hold an image with a target of its own.
      const target = lastInside(targets, span);
      if (!isFootnote && target) info.links.push({ ...span, url: node.url, target });
    } else if (node.type === "heading") {
      if (parent !== tree) return;
      const source = text.slice(span.start, span.end);
      info.headings.push({ ...span, level: node.depth, text: headingText(node, source) });
    } else if (node.type === "code" || node.type === "inlineCode") {
      info.opaque.push(span);
    } else if (node.type === "html") {
      // A comment can also stand inside other HTML.
      for (const comment of text.slice(span.start, span.end).matchAll(/<!--[\s\S]*?(?:-->|$)/g)) {
        const from = span.start + comment.index;
        info.opaque.push({ start: from, end: from + comment[0].length });
      }
    }
  });
  return info;
}

/** Finds the last of the sorted spans that starts inside another one. */
function lastInside(sorted: readonly Span[], { start, end }: Span): Span | undefined {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle]?.start ?? 0) < end) low = middle + 1;
    else high = middle;
  }
  const last = sorted[low - 1];
  return last && last.start >= start ? last : undefined;
}

function visit(node: Nodes, callback: (node: Nodes, parent?: Nodes) => void, parent?: Nodes): void {
  callback(node, parent);
  if ("children" in node) for (const child of node.children) visit(child, callback, node);
}

function headingText(node: HeadingNode, source: string): string {
  const hasEmphasis = /[*_]/.test(source) && source.length <= LONGEST_HEADING;
  return plainText(hasEmphasis ? fromMarkdown(source) : node).trim();
}

function plainText(node: Nodes): string {
  if ("value" in node) return node.value;
  if (node.type === "image") return node.alt ?? "";
  return "children" in node ? node.children.map(plainText).join("") : "";
}
