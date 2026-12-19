import type { Position, Range } from "./types.js";

const BYTE_ORDER_MARK = "\uFEFF";

/**
 * File text with fast offset-to-position conversion.
 *
 * The text keeps its original line endings, so offsets found by any rule map
 * straight back to the file. A byte-order mark is removed because editors do not
 * count it as a character.
 */
export class TextDocument {
  readonly text: string;
  private readonly lineStarts: number[];

  constructor(raw: string) {
    this.text = raw.startsWith(BYTE_ORDER_MARK) ? raw.slice(1) : raw;
    this.lineStarts = [0];
    for (let i = 0; i < this.text.length; i++) {
      const code = this.text.charCodeAt(i);
      if (code === 13 && this.text.charCodeAt(i + 1) === 10) i++;
      if (code === 13 || code === 10) this.lineStarts.push(i + 1);
    }
  }

  /** Number of lines holding text. A trailing line break does not add a line. */
  get lineCount(): number {
    const last = this.lineStarts.length - 1;
    const endsWithBreak = last > 0 && this.lineStarts[last] === this.text.length;
    return endsWithBreak ? last : last + 1;
  }

  positionAt(offset: number): Position {
    const target = Math.max(0, Math.min(offset, this.text.length));
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((this.lineStarts[middle] ?? 0) <= target) low = middle;
      else high = middle - 1;
    }
    return { line: low, character: target - (this.lineStarts[low] ?? 0) };
  }

  rangeAt(start: number, end: number): Range {
    const from = this.positionAt(start);
    const to = this.positionAt(Math.max(start, end));
    return { line: from.line, character: from.character, endLine: to.line, endCharacter: to.character };
  }

  /** Range of one line without its line break. */
  lineRange(line: number): Range {
    const start = this.lineStarts[line] ?? this.text.length;
    const next = this.lineStarts[line + 1] ?? this.text.length;
    const content = this.text.slice(start, next).replace(/[\r\n]+$/, "");
    return { line, character: 0, endLine: line, endCharacter: content.length };
  }
}
