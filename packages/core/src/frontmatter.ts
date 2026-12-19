import { isMap, isNode, parseDocument, visit } from "yaml";
import type { ZodType } from "zod";
import type { Span } from "./markdown.js";

export interface FrontmatterBlock {
  /** The opening "---" line. */
  fence: Span;
  yaml: Span;
  bodyStart: number;
  closed: boolean;
}

export interface FrontmatterIssue extends Span {
  message: string;
}

/**
 * Finds a frontmatter block at the top of a file. A leading "---" can also be a
 * plain horizontal rule, so the next line has to look like "key:".
 */
export function findFrontmatter(text: string): FrontmatterBlock | null {
  const open = /^---[ \t]*(?:\r\n|\r|\n)/.exec(text);
  if (!open) return null;
  const yamlStart = open[0].length;
  const fence = { start: 0, end: 3 };
  const close = /^---[ \t]*$/m.exec(text.slice(yamlStart));
  const yaml = { start: yamlStart, end: close ? yamlStart + close.index : text.length };
  const content = text.slice(yaml.start, yaml.end);
  const first = content.split(/\r\n|\r|\n/).find((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));
  if (content.trim() !== "" && !/^\s*["']?[\w-]+["']?[ \t]*:/.test(first ?? "")) return null;
  if (!close) return content.trim() === "" ? null : { fence, yaml, bodyStart: 0, closed: false };
  return { fence, yaml, bodyStart: yaml.end + close[0].length, closed: true };
}

export interface FrontmatterRules {
  schema: ZodType;
  /** Keys whose value the tool accepts as an unquoted glob, which is not valid YAML. */
  unquotedGlobKeys?: readonly string[];
  /** The tool reads some one-line values as text although strict YAML rejects them. */
  isLenient?: boolean;
  /** Without this field the tool does not use the file, so nothing else is missing. */
  onlyWith?: string;
}

const GLOB_START = "\uE000";

/** Claude Code does not load more either. YAML with thousands of fields also takes very long to read. */
const MAX_FRONTMATTER = 64 * 1024;

export function checkFrontmatter(text: string, block: FrontmatterBlock, rules: FrontmatterRules): FrontmatterIssue[] {
  if (!block.closed) {
    return [{ ...block.fence, message: 'The frontmatter is never closed. Add a line with only "---" after it.' }];
  }
  if (block.yaml.end - block.yaml.start > MAX_FRONTMATTER) {
    return [{ ...block.fence, message: "The frontmatter is larger than 64 KiB, so it was not checked." }];
  }
  let source = protectGlobs(text.slice(block.yaml.start, block.yaml.end), rules.unquotedGlobKeys ?? []);
  let document = parseDocument(source, { prettyErrors: false });
  let at = (offset: number) => block.yaml.start + offset;
  if (document.errors.length > 0 && rules.isLenient) {
    const quoted = quoteLooseValues(source);
    source = quoted.text;
    document = parseDocument(source, { prettyErrors: false });
    at = (offset) => block.yaml.start + quoted.toOriginal(offset);
  }
  const issues: FrontmatterIssue[] = document.errors.map((error) => ({
    start: at(error.pos[0]),
    end: at(error.pos[1]),
    message: `The frontmatter is not valid YAML: ${error.message}`,
  }));
  visit(document, {
    Alias(_, node) {
      const [start, end] = node.range ?? [0, 0];
      const value = source.slice(start, end);
      issues.push({
        start: at(start),
        end: at(end),
        message: `Put quotes around "${value}". YAML gives an unquoted leading "*" a special meaning.`,
      });
    },
  });
  if (issues.length > 0) return issues;
  if (document.contents !== null && !isMap(document.contents)) {
    return [{ ...block.yaml, message: 'The frontmatter must be a list of "key: value" lines.' }];
  }

  if (rules.onlyWith && !document.has(rules.onlyWith)) return [];
  const parsed = rules.schema.safeParse(document.toJS() ?? {});
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => {
    const node = issue.path.length > 0 ? document.getIn(issue.path, true) : undefined;
    const range = isNode(node) ? node.range : undefined;
    const span = range ? { start: at(range[0]), end: at(range[1]) } : block.fence;
    return { ...span, message: `Frontmatter field "${issue.path.join(".")}" ${issue.message}.` };
  });
}

/**
 * Puts quotes around one-line values such as "Use it for: x" and "[a] [b]",
 * which some tools read as text. Keeps track of where each character was.
 */
function quoteLooseValues(yaml: string): { text: string; toOriginal(offset: number): number } {
  const origins: number[] = [];
  let text = "";
  const add = (part: string, origin: number, isInserted = false) => {
    for (let i = 0; i < part.length; i++) origins.push(isInserted ? origin : origin + i);
    text += part;
  };
  let start = 0;
  for (const line of yaml.split(/(?<=\n)/)) {
    const key = /^[\w-]+[ \t]*:[ \t]+/.exec(line)?.[0] ?? "";
    const value = key === "" ? "" : line.slice(key.length).trimEnd();
    const isLoose = /^[^"'|>&!{[].*:(?:\s|$)/.test(value) || /^\[[^\]]*\][ \t]*[^ \t#]/.test(value);
    if (!isLoose) add(line, start);
    else {
      const from = start + key.length;
      add(key, start);
      add("'", from, true);
      for (let i = 0; i < value.length; i++) add(value[i] === "'" ? "''" : (value[i] ?? ""), from + i, true);
      add("'", from + value.length, true);
      add(line.slice(key.length + value.length), from + value.length);
    }
    start += line.length;
  }
  return { text, toOriginal: (offset) => origins[offset] ?? yaml.length };
}

/** Swaps a leading "*" or "{" for a same-length stand-in, so offsets stay true. */
function protectGlobs(yaml: string, keys: readonly string[]): string {
  if (keys.length === 0) return yaml;
  return yaml.replace(new RegExp(`^((?:${keys.join("|")})[ \\t]*:[ \\t]*)[*{]`, "gm"), `$1${GLOB_START}`);
}
