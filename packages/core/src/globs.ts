/**
 * Matches the patterns of the configuration, which can belong to a stranger. A regular expression can take hours for a
 * short pattern. Here the time grows only with the length of the pattern times the length of the path.
 */

type Token = { type: "star" } | { type: "any" } | { type: "text"; text: string } | { type: "set"; set: RegExp };
/** One name between two slashes, or "**" for any number of names. */
export type Part = Token[] | "**";

const MOST_VARIANTS = 100;

/** True when a path matches. `dot` lets wildcards match names that start with a dot. */
export function compileGlob(pattern: string, dot: boolean): (path: string) => boolean {
  const marks = /^!*/.exec(pattern)?.[0].length ?? 0;
  const variants = (expandBraces(pattern.slice(marks).replace(/^\.\//, "")) ?? []).map(toParts);
  const isForFolders = pattern.endsWith("/");
  const isMatch = (path: string) => {
    if (isForFolders && !path.endsWith("/")) return false;
    const names = path.replace(/\/$/, "").split("/");
    return variants.some((parts) => matchesPath(parts, names, dot));
  };
  return marks % 2 === 1 ? (path) => !isMatch(path) : isMatch;
}

/** "a{b,c}" becomes "ab" and "ac". Null when that gives too many. */
export function expandBraces(pattern: string): string[] | null {
  let done = [""];
  for (let at = 0; at < pattern.length; ) {
    const list = pattern[at] === "{" ? readList(pattern, at) : null;
    const end = list?.end ?? (pattern[at] === "\\" ? at + 2 : at + 1);
    let choices: string[] = [pattern.slice(at, end)];
    if (list) {
      choices = [];
      for (const item of list.items) {
        const inner = expandBraces(item);
        if (!inner || choices.length + inner.length > MOST_VARIANTS) return null;
        choices.push(...inner);
      }
    }
    if (done.length * choices.length > MOST_VARIANTS) return null;
    done = done.flatMap((start) => choices.map((choice) => start + choice));
    at = end;
  }
  return done;
}

function readList(pattern: string, start: number): { items: string[]; end: number } | null {
  const items: string[] = [];
  let depth = 0;
  let from = start + 1;
  for (let at = start; at < pattern.length; at++) {
    const character = pattern[at];
    if (character === "\\") at++;
    else if (character === "{") depth++;
    else if (character === "," && depth === 1) {
      items.push(pattern.slice(from, at));
      from = at + 1;
    } else if (character === "}" && --depth === 0) {
      items.push(pattern.slice(from, at));
      return items.length > 1 ? { items, end: at + 1 } : null;
    }
  }
  return null;
}

function toParts(pattern: string): Part[] {
  return pattern
    .replace(/\/$/, "")
    .split("/")
    .map((part) => (part === "**" ? part : toTokens(part)));
}

export function toTokens(part: string): Token[] {
  const tokens: Token[] = [];
  for (let at = 0; at < part.length; at++) {
    const character = part.charAt(at);
    const set = character === "[" ? /^\[([!^]?)(\]?(?:\\.|[^\]\\])*)\]/.exec(part.slice(at)) : null;
    if (character === "*") {
      if (tokens.at(-1)?.type !== "star") tokens.push({ type: "star" });
    } else if (character === "?") tokens.push({ type: "any" });
    else if (set?.[2]) {
      tokens.push({ type: "set", set: toSet(set[1] !== "", set[2]) });
      at += set[0].length - 1;
    } else {
      if (character === "\\" && at + 1 < part.length) at++;
      tokens.push({ type: "text", text: part.charAt(at) });
    }
  }
  return tokens;
}

function toSet(isNegated: boolean, content: string): RegExp {
  const escaped = content.replace(/\\(.)|[\][^\\]/g, (found, after?: string) => `\\${after ?? found}`);
  try {
    return new RegExp(`^[${isNegated ? "^" : ""}${escaped}]$`);
  } catch {
    // "[z-a]" matches nothing.
    return /^(?!)/;
  }
}

/** After each part of the pattern, `reached` says how many names can be used up. */
export function matchesPath(parts: readonly Part[], names: readonly string[], dot: boolean): boolean {
  const isHidden = (name: string) => !dot && name.startsWith(".");
  let reached = new Set([0]);
  for (const part of parts) {
    const next = new Set<number>();
    if (part === "**") {
      let isOpen = false;
      for (let at = 0; at <= names.length; at++) {
        isOpen = reached.has(at) || (isOpen && !isHidden(names[at - 1] ?? ""));
        if (isOpen) next.add(at);
      }
    } else {
      for (const at of reached) {
        const name = names[at];
        if (name !== undefined && matchesName(part, name, dot)) next.add(at + 1);
      }
    }
    if (next.size === 0) return false;
    reached = next;
  }
  return reached.has(names.length);
}

/** Only the last star ever has to take more, so there is nothing to multiply. */
function matchesName(tokens: readonly Token[], name: string, dot: boolean): boolean {
  const first = tokens[0];
  if (!dot && name.startsWith(".") && first?.type !== "text") return false;
  if (name === "") return tokens.length === 0;
  let [token, at, star, starAt] = [0, 0, -1, 0];
  while (at < name.length) {
    const current = tokens[token];
    if (current?.type === "star") {
      star = token++;
      starAt = at;
    } else if (current && matchesCharacter(current, name.charAt(at))) {
      token++;
      at++;
    } else if (star >= 0) {
      token = star + 1;
      at = ++starAt;
    } else return false;
  }
  while (tokens[token]?.type === "star") token++;
  return token === tokens.length;
}

function matchesCharacter(token: Token, character: string): boolean {
  if (token.type === "text") return token.text === character;
  return token.type === "set" ? token.set.test(character) : token.type === "any";
}
