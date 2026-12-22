import type { Span } from "./markdown.js";

/** Every repetition is bounded or cannot overlap with its neighbours, so the time grows only with the length. */
const EDGE = /-----(BEGIN|END) [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
/** A line can also end with "\n" written out, also escaped several times, or with HTML. */
const LINE_BREAK = /\r\n?|\n|\\{1,8}[rn]|<br {0,3}\/?>|&#(?:1[03]|x0?[ad]);|%0[ad]/gi;
/** A row of the Base64 characters that a key is made of. */
const ROW = /[A-Za-z0-9+/=]{16,}/g;
const HEADER = /^\W*(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset|MessageID):/i;
const WORD = /[A-Za-z]{3}/;
/**
 * The last line of a key can be shorter than a row. In front of it may be "//", a line number or the "b" of Python. It
 * has a letter or a digit: the "+" that joins two lines and an empty comment "//" are no row.
 */
const SHORT_ROW =
  /^[^A-Za-z0-9]*(?:(?:\d{1,6}|b)[^A-Za-z0-9]+)?((?=[+/]{0,14}[A-Za-z0-9])[A-Za-z0-9+/]{1,15}={0,2})(?:["'`\\<].*|[^A-Za-z0-9+/=]*)$/;
/**
 * How keys start whose first row can look ordinary: RSA, EC, encrypted ones, and Ed25519 or X25519. An "n" in front is
 * left over from a "\n" that is written out.
 */
const FIXED_START = /^n?(?:MII|MI[GH].(?:AgE|M..G)|MC4CAQAwBQYDK2V)/;

const SMALLEST_KEY = 40;
/** A closed key may hold this much other text, or as much as the key itself. */
const LONGEST_NOTE = 400;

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
    const isClosed = next?.[1] === "END" && isMostlyKey(body);
    const length = isClosed ? body.length : lengthOfRows(body);
    if (!isKey(keyRows(body.slice(0, length)))) return;
    keys.push({ start: edge.index, end: isClosed ? next.index + next[0].length : bodyStart + length });
  });
  return keys;
}

function isMostlyKey(body: string): boolean {
  const inRows = keyRows(body).reduce((sum, row) => sum + row.text.length, 0);
  const all = body.replace(LINE_BREAK, "").replace(/\s+/g, "").length;
  return all - inRows <= Math.max(inRows, LONGEST_NOTE);
}

/** How far the key reaches, line by line, until a line holds only ordinary words. */
function lengthOfRows(body: string): number {
  let end = 0;
  let isFirstLine = true;
  let isAfterBlank = false;
  for (const { start, text } of lines(body)) {
    const hasWords = WORD.test(text.split(ROW, 1)[0] ?? "");
    // A sentence below a mention of the first line can name a path, so there a row has to be very random. Directly
    // below a part of the key, every row belongs to it.
    const isNext = end > 0 && !isAfterBlank && !hasWords;
    const rows = keyRows(text, isNext ? 0 : end === 0 && hasWords ? 0.4 : 0.3);
    const first = rows[0];
    const last = rows.at(-1);
    // A whole row is part of the key whatever stands beside it. A shorter one may have no words in front of it.
    const isWhole = rows.some((row) => row.text.length >= SMALLEST_KEY);
    if (first && last && (isWhole || isFirstLine || !WORD.test(text.slice(0, first.start)))) end = start + last.end;
    else if (isFirstLine || (end === 0 && HEADER.test(text))) {
      // "-----BEGIN PRIVATE KEY----- (dev key)" and headers such as "Version: 1" can stand above the key.
    } else if (end > 0 && text.trim() !== "") {
      const short = SHORT_ROW.exec(text)?.[1];
      // After a blank line, "# Setup" is more likely a heading.
      const isPart = short !== undefined && (!isAfterBlank || /[\d+/=]/.test(short));
      if (isPart) return start + text.indexOf(short) + short.length;
      if (WORD.test(text) || short !== undefined) return end;
    } else if (WORD.test(text)) return end;
    isFirstLine = false;
    isAfterBlank = text.trim() === "";
  }
  return end;
}

interface Row extends Span {
  text: string;
}

/** The rows that look like a part of a key. A path, a long word and the number of a commit do not. */
function keyRows(text: string, leastChanges = 0.3): Row[] {
  return [...text.matchAll(ROW)]
    .map(({ 0: row, index }) => ({ text: row, start: index, end: index + row.length }))
    .filter((row) => !isOrdinary(row.text, leastChanges));
}

/**
 * In random data many neighbours are of another kind: upper case, lower case or digit. Words keep to one kind. Among
 * 18,000 rows of generated keys none had less than 0.3 changes for each character, and 97% of 5,900 paths and words had.
 * The first row is the exception. Most of it is fixed, with long runs of capitals, so about 1 in 170 RSA keys fell below that.
 */
function isOrdinary(row: string, leastChanges: number): boolean {
  if (leastChanges === 0 || FIXED_START.test(row)) return false;
  if (/^[0-9a-f]+$/.test(row)) return true;
  if (!/[a-z]{4}/.test(row)) return false;
  const kinds = row
    .replace(/[^A-Za-z0-9]/g, "")
    .replace(/[A-Z]/g, "A")
    .replace(/[a-z]/g, "a")
    .replace(/\d/g, "0");
  const changes = kinds.match(/(?:A(?=[a0])|a(?=[A0])|0(?=[Aa]))/g)?.length ?? 0;
  return changes < kinds.length * leastChanges;
}

function* lines(body: string): Generator<{ start: number; text: string }> {
  let start = 0;
  for (const separator of body.matchAll(LINE_BREAK)) {
    yield { start, text: body.slice(start, separator.index) };
    start = separator.index + separator[0].length;
  }
  yield { start, text: body.slice(start) };
}

/** Random data has all kinds of characters. A row of "x" does not. */
function isKey(rows: readonly Row[]): boolean {
  const all = rows.map((row) => row.text).join("");
  return all.length >= SMALLEST_KEY && /[A-Z]/.test(all) && /[a-z]/.test(all) && /\d/.test(all);
}
