import type { Position, Range } from "linejudge-core";

/** One edit in a document: this range was replaced by this text. */
export interface Edit {
  range: Range;
  text: string;
}

/**
 * Where a range is after an edit, or null when the edit touched it. Model findings
 * stay in place while other lines change, and disappear when their own text does.
 */
export function moveRange(range: Range, edit: Edit): Range | null {
  const editStart = { line: edit.range.line, character: edit.range.character };
  const editEnd = { line: edit.range.endLine, character: edit.range.endCharacter };
  const start = { line: range.line, character: range.character };
  const end = { line: range.endLine, character: range.endCharacter };
  if (compare(editStart, end) >= 0) return range;
  if (compare(editEnd, start) > 0) return null;

  const inserted = edit.text.split(/\r\n|\r|\n/);
  const lastLine = inserted.at(-1) ?? "";
  const move = ({ line, character }: Position): Position => {
    const moved = line + edit.range.line - edit.range.endLine + inserted.length - 1;
    if (line !== editEnd.line) return { line: moved, character };
    const before = inserted.length === 1 ? editStart.character : 0;
    return { line: moved, character: before + lastLine.length + character - editEnd.character };
  };
  const [from, to] = [move(start), move(end)];
  return { line: from.line, character: from.character, endLine: to.line, endCharacter: to.character };
}

function compare(a: Position, b: Position): number {
  return a.line - b.line || a.character - b.character;
}
