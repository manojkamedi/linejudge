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
  if (content.trim() !== "" && !/^\s*(?:#.*\s+)*["']?[\w-]+["']?[ \t]*:/.test(content)) return null;
  if (!close) return content.trim() === "" ? null : { fence, yaml, bodyStart: 0, closed: false };
  return { fence, yaml, bodyStart: yaml.end + close[0].length, closed: true };
}

export interface FrontmatterRules {
  schema: ZodType;
  /** Keys whose value the tool accepts as an unquoted glob, which is not valid YAML. */
  unquotedGlobKeys?: readonly string[];
}

const GLOB_START = "\uE000";

export function checkFrontmatter(text: string, block: FrontmatterBlock, rules: FrontmatterRules): FrontmatterIssue[] {
  if (!block.closed) {
    return [{ ...block.fence, message: 'The frontmatter is never closed. Add a line with only "---" after it.' }];
  }
  const base = block.yaml.start;
  const source = protectGlobs(text.slice(base, block.yaml.end), rules.unquotedGlobKeys ?? []);
  const document = parseDocument(source, { prettyErrors: false });
  const issues: FrontmatterIssue[] = document.errors.map((error) => ({
    start: base + error.pos[0],
    end: base + error.pos[1],
    message: `The frontmatter is not valid YAML: ${error.message}`,
  }));
  visit(document, {
    Alias(_, node) {
      const [start, end] = node.range ?? [0, 0];
      const value = source.slice(start, end);
      issues.push({
        start: base + start,
        end: base + end,
        message: `Put quotes around "${value}". YAML gives an unquoted leading "*" a special meaning.`,
      });
    },
  });
  if (issues.length > 0) return issues;
  if (document.contents !== null && !isMap(document.contents)) {
    return [{ ...block.yaml, message: 'The frontmatter must be a list of "key: value" lines.' }];
  }

  const parsed = rules.schema.safeParse(document.toJS() ?? {});
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => {
    const node = issue.path.length > 0 ? document.getIn(issue.path, true) : undefined;
    const range = isNode(node) ? node.range : undefined;
    const span = range ? { start: base + range[0], end: base + range[1] } : block.fence;
    return { ...span, message: `Frontmatter field "${issue.path.join(".")}" ${issue.message}.` };
  });
}

/** Swaps a leading "*" or "{" for a same-length stand-in, so offsets stay true. */
function protectGlobs(yaml: string, keys: readonly string[]): string {
  if (keys.length === 0) return yaml;
  return yaml.replace(new RegExp(`^((?:${keys.join("|")})[ \\t]*:[ \\t]*)[*{]`, "gm"), `$1${GLOB_START}`);
}
