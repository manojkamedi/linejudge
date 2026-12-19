import type { Span } from "./markdown.js";

/** Every repetition is bounded or cannot overlap with its neighbours, so the time grows only with the length. */
const EDGE = /-----(BEGIN|END) [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
/** A line can also end with "\n" written out, also escaped several times, or with HTML. */
const LINE_BREAK = /\r\n?|\n|\\{1,8}[rn]|<br {0,3}\/?>|&#(?:1[03]|x0?[ad]);|%0[ad]/gi;
/** A row of the Base64 characters that a key is made of. */
const ROW = /[A-Za-z0-9+/=]{16,}/g;
const HEADER = /^\W*(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset|MessageID):/i;
const WORD = /[A-Za-z]{3}/;
/** The last line of a key can be shorter than a row. In front of it may be "//", a line number or the "b" of Python. */
const SHORT_ROW = /^[^A-Za-z0-9]*(?:(?:\d{1,6}|b)[^A-Za-z0-9]+)?([A-Za-z0-9+/]{1,15}={0,2})[^A-Za-z0-9+/=]*$/;

const SMALLEST_KEY = 40;

/**
 * Finds private keys, however they are quoted, numbered, commented out or joined. The END line may be missing.
 * A text that only mentions the first line is no key.
 */
export function findPrivateKeys(text: string): Span[] {
  const keys: Span[] = [];
  const edges = [...text.matchAll(EDGE)];
  edges.forEach((edge, index) => {
    if (edge[1] !== "BEGIN") return;
    const next = edges[index + 1];
    const bodyStart = edge.index + edge[0].length;
    const body = text.slice(bodyStart, next?.index);
    const isClosed = next?.[1] === "END";
    const length = isClosed && isMostlyRows(body) ? body.length : lengthOfRows(body);
    if (!isKey(body.slice(0, length))) return;
    const reachesEnd = isClosed && !WORD.test(body.slice(length));
    const end = reachesEnd ? next.index + next[0].length : bodyStart + length;
    keys.push({ start: edge.index, end });
  });
  return keys;
}

/** True when the rows are at least half of the text, whatever stands around them. */
function isMostlyRows(body: string): boolean {
  let inRows = 0;
  for (const [row] of body.matchAll(ROW)) inRows += row.length;
  return inRows * 2 >= body.replace(LINE_BREAK, "").replace(/\s+/g, "").length;
}

/** How far the key reaches, line by line, until a line holds ordinary words. */
function lengthOfRows(body: string): number {
  let end = 0;
  let isFirstLine = true;
  let isAfterBlank = false;
  for (const { start, text } of lines(body)) {
    const rows = [...text.matchAll(ROW)];
    const last = rows.at(-1);
    const around = text.replace(ROW, " ");
    if (isFirstLine) {
      // "-----BEGIN PRIVATE KEY----- (dev key)"
      isFirstLine = false;
      if (last) end = start + last.index + last[0].length;
    } else if (end === 0 && HEADER.test(text)) {
      // A header belongs to the key, but is not a part of it that counts.
    } else if (last && !WORD.test(around)) end = start + last.index + last[0].length;
    else if (end > 0 && text.trim() !== "") {
      const short = SHORT_ROW.exec(text)?.[1];
      // After a blank line, "# Setup" is more likely a heading.
      const isPart = short !== undefined && (!isAfterBlank || /[\d+/=]/.test(short));
      if (isPart) return start + text.lastIndexOf(short) + short.length;
      if (WORD.test(around) || short !== undefined) return end;
    } else if (WORD.test(around)) return end;
    isAfterBlank = text.trim() === "";
  }
  return end;
}

function* lines(body: string): Generator<{ start: number; text: string }> {
  let start = 0;
  for (const separator of body.matchAll(LINE_BREAK)) {
    yield { start, text: body.slice(start, separator.index) };
    start = separator.index + separator[0].length;
  }
  yield { start, text: body.slice(start) };
}

/** Random data has all kinds of characters. A path, a commit or a row of "x" does not. */
function isKey(body: string): boolean {
  const rows = [...body.matchAll(ROW)].map(([row]) => row).join("");
  return rows.length >= SMALLEST_KEY && /[A-Z]/.test(rows) && /[a-z]/.test(rows) && /\d/.test(rows);
}
