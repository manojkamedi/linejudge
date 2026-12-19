import { checkFrontmatter } from "./frontmatter.js";
import type { Finding } from "./import-rules.js";
import type { FileKind, SizeLimits } from "./kinds.js";
import { linkedPath } from "./references.js";
import { findSecrets } from "./secrets.js";
import type { SourceFile, Workspace } from "./source.js";

export async function checkLinks(workspace: Workspace, source: SourceFile): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const link of source.markdown.links) {
    const path = linkedPath(link);
    if (path === null) continue;
    const resolution = await workspace.resolve(source.path, path);
    if (resolution.status === "file" || resolution.status === "folder") continue;

    // The last place, because the label can be the same text as the target.
    const written = source.document.text.slice(link.start, link.end).lastIndexOf(link.url) + link.start;
    const found = written >= link.start;
    const range = found
      ? source.document.rangeAt(written, written + link.url.length)
      : source.document.rangeAt(link.start, link.end);
    if (resolution.status === "outside") {
      const message = `The link to "${path}" leads outside the workspace, so it was not checked.`;
      findings.push({ ruleId: "outside-workspace", file: source.path, range, message });
      continue;
    }
    // "[text](url)" in prose about Markdown is an example, not a file name.
    if (!/[./\\]/.test(path)) continue;
    const fromRoot = await workspace.resolve("", path);
    const hint =
      fromRoot.status === "file" || fromRoot.status === "folder"
        ? " It exists at the workspace root, but links are resolved from the folder of this file."
        : "";
    findings.push({
      ruleId: "broken-reference",
      file: source.path,
      range,
      message: `The linked file "${path}" does not exist.${hint}`,
    });
  }
  return findings;
}

export function checkSecrets(source: SourceFile): Finding[] {
  return findSecrets(source.document.text).map((secret) => ({
    ruleId: "secret-detected",
    file: source.path,
    range: source.document.rangeAt(secret.start, secret.end),
    message: `This looks like a real credential (${secret.type}). Revoke it and remove it from the file.`,
  }));
}

export function checkEmpty(source: SourceFile): Finding[] {
  if (source.frontmatter && !source.frontmatter.closed) return [];
  if (source.document.text.slice(source.bodyStart).trim() !== "") return [];
  const message = source.frontmatter
    ? "This file has frontmatter but no instructions."
    : "This file is empty, so it gives the agent nothing to follow.";
  return [{ ruleId: "empty-file", file: source.path, range: source.document.lineRange(0), message }];
}

export function checkKindFrontmatter(source: SourceFile, kind: FileKind): Finding[] {
  if (!kind.frontmatter) return [];
  const base = { ruleId: "invalid-frontmatter" as const, file: source.path };
  if (!source.frontmatter) {
    if (!kind.frontmatter.required || source.document.text.trim() === "") return [];
    const message = `A ${kind.label} file must start with frontmatter between two "---" lines.`;
    return [{ ...base, range: source.document.lineRange(0), message }];
  }
  return checkFrontmatter(source.document.text, source.frontmatter, kind.frontmatter).map((issue) => ({
    ...base,
    range: source.document.rangeAt(issue.start, issue.end),
    message: issue.message,
  }));
}

/** Same heading, same level, same parent section. "Examples" under two parents is fine. */
export function checkHeadings(source: SourceFile): Finding[] {
  const findings: Finding[] = [];
  const seen = new Map<string, number>();
  const parents: Array<{ level: number; index: number }> = [];
  source.markdown.headings.forEach((heading, index) => {
    while ((parents.at(-1)?.level ?? 0) >= heading.level) parents.pop();
    const name = heading.text.toLowerCase().replace(/\s+/g, " ");
    const key = JSON.stringify([parents.at(-1)?.index ?? -1, heading.level, name]);
    const first = source.markdown.headings[seen.get(key) ?? -1];
    if (first && name !== "") {
      const firstRange = source.document.rangeAt(first.start, first.end);
      findings.push({
        ruleId: "duplicate-heading",
        file: source.path,
        range: source.document.rangeAt(heading.start, heading.end),
        message: `The heading "${heading.text}" is already used on line ${firstRange.line + 1}. Merge the two sections or rename one.`,
        related: { file: source.path, range: firstRange, message: "First used here" },
      });
    } else seen.set(key, index);
    parents.push({ level: heading.level, index });
  });
  return findings;
}

/**
 * Rough token count: four ASCII characters or one other character per token.
 * Good enough for a size warning, and it avoids a tokenizer dependency.
 */
export function estimateTokens(text: string): number {
  let ascii = 0;
  let other = 0;
  for (const character of text) {
    if ((character.codePointAt(0) ?? 0) < 128) ascii++;
    else other++;
  }
  return Math.ceil(ascii / 4) + other;
}

export function checkSize(source: SourceFile, limits: SizeLimits, reason: string): Finding[] {
  const { document, path: file } = source;
  const findings: Finding[] = [];
  const report = (line: number, size: string) => {
    findings.push({
      ruleId: "oversized",
      file,
      range: document.lineRange(line),
      message: `This file has ${size}. ${reason}.`,
    });
  };
  if (limits.maxLines !== undefined && document.lineCount > limits.maxLines) {
    report(limits.maxLines, `${document.lineCount} lines`);
  }
  if (limits.maxTokens !== undefined) {
    const tokens = estimateTokens(document.text);
    if (tokens > limits.maxTokens) report(0, `about ${tokens} tokens`);
  }
  if (limits.maxBytes !== undefined) {
    const bytes = new TextEncoder().encode(document.text).length;
    if (bytes > limits.maxBytes) report(0, `${(bytes / 1024).toFixed(1)} KiB`);
  }
  return findings;
}
