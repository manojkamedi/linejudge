import { styleText } from "node:util";
import type { Diagnostic, LintResult, Severity } from "linejudge-core";

const COLORS = { error: "red", warning: "yellow", info: "blue" } as const;

export function formatPretty(result: LintResult, color: boolean): string {
  const paint = (style: Parameters<typeof styleText>[0], text: string) =>
    color ? styleText(style, text, { validateStream: false }) : text;

  const byFile = new Map<string, Diagnostic[]>();
  for (const found of result.diagnostics) byFile.set(found.file, [...(byFile.get(found.file) ?? []), found]);

  const blocks = [...byFile].map(([file, diagnostics]) => {
    const rows = diagnostics.map((found) => {
      const position = `${found.range.line + 1}:${found.range.character + 1}`;
      const severity = paint(COLORS[found.severity], found.severity.padEnd(7));
      const rule = paint("dim", found.ruleId);
      const line = `  ${position.padEnd(8)}${severity}  ${printable(found.message)}  ${rule}`;
      return found.suggestion ? `${line}\n${" ".repeat(19)}Suggestion: ${printable(found.suggestion)}` : line;
    });
    return [paint("underline", printable(file)), ...rows].join("\n");
  });
  return `${[...blocks, summary(result)].join("\n\n")}\n`;
}

function summary(result: LintResult): string {
  const unchecked = result.skipped.filter(({ kind }) => kind).length;
  const note = unchecked > 0 ? ` ${plural(unchecked, "file")} could not be checked.` : "";
  if (result.files.length === 0 && result.diagnostics.length === 0) return note.trim() || "No instruction files found.";
  return checked(result) + note;
}

function checked(result: LintResult): string {
  const files = plural(result.files.length, "file");
  if (result.diagnostics.length === 0) return `${files} checked, no problems found.`;
  const count = (severity: Severity) => result.diagnostics.filter((found) => found.severity === severity).length;
  const parts = [plural(count("error"), "error"), plural(count("warning"), "warning"), `${count("info")} info`];
  return `${files} checked: ${parts.join(", ")}.`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** File names and headings are untrusted. Control characters could drive the terminal. */
export function printable(text: string): string {
  return text.replace(/\p{Cc}/gu, " ");
}
