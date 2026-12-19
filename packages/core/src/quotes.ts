import type { TextDocument } from "./document.js";
import type { Span } from "./markdown.js";

/** Shorter quotes match almost anywhere, so they prove nothing. */
const MIN_QUOTE_LENGTH = 3;

/** The way a file is shown to the model: "12| text". */
export function numberLines(text: string): string {
  return text
    .split(/\r\n|\r|\n/)
    .map((line, index) => `${index + 1}| ${line}`)
    .join("\n");
}

/**
 * Finds the text a model quoted as evidence. Differences in whitespace are
 * ignored. Of several matches, one on the stated lines (one-based) wins, then
 * the nearest. Returns null when the quote is not in the file at all.
 */
export function locateQuote(document: TextDocument, quote: string, startLine: number, endLine: number): Span | null {
  const wanted = collapse(quote.replace(/^[ \t]*\d+\| ?/gm, "")).text.trim();
  if (wanted.length < MIN_QUOTE_LENGTH) return null;

  const { text, offsets } = collapsed(document);
  const first = Math.min(startLine, endLine) - 1;
  const last = Math.max(startLine, endLine) - 1;
  let best: { span: Span; distance: number } | null = null;
  for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + 1)) {
    const span = { start: offsets[at] ?? 0, end: (offsets[at + wanted.length - 1] ?? 0) + 1 };
    const { line, endLine: lineOfEnd } = document.rangeAt(span.start, span.end);
    const distance = Math.max(0, line - last, first - lineOfEnd);
    if (!best || distance < best.distance) best = { span, distance };
    if (distance === 0) break;
  }
  return best?.span ?? null;
}

type Collapsed = ReturnType<typeof collapse>;
const known = new WeakMap<TextDocument, Collapsed>();

/** A model can report many passages of one file, so the work is done once. */
function collapsed(document: TextDocument): Collapsed {
  const result = known.get(document) ?? collapse(document.text);
  known.set(document, result);
  return result;
}

/** Turns every run of whitespace into one space and remembers where each character was. */
function collapse(text: string): { text: string; offsets: number[] } {
  const offsets: number[] = [];
  let result = "";
  for (let i = 0; i < text.length; i++) {
    const isSpace = /\s/.test(text.charAt(i));
    if (isSpace && result.endsWith(" ")) continue;
    result += isSpace ? " " : text.charAt(i);
    offsets.push(i);
  }
  return { text: result, offsets };
}
