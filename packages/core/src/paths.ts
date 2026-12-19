/** Path helpers for absolute, forward-slash paths such as "/repo/a" and "C:/repo/a". */

export function toPosix(path: string): string {
  const slashed = path.replaceAll("\\", "/");
  return slashed.replace(/^([a-z]):/, (_, drive: string) => `${drive.toUpperCase()}:`);
}

export function isAbsolute(path: string): boolean {
  return /^([A-Za-z]:)?[\\/]/.test(path);
}

/** Collapses ".", ".." and repeated slashes. ".." never climbs above the root. */
export function normalize(path: string): string {
  const posix = toPosix(path);
  // "C:/", a network share such as "//server", "/" or nothing.
  const prefix = /^(?:[A-Z]:\/|\/\/(?=[^/])|\/)/.exec(posix)?.[0] ?? "";
  const parts: string[] = [];
  for (const part of posix.slice(prefix.length).split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.length > 0 && parts.at(-1) !== "..") parts.pop();
    else if (prefix === "") parts.push("..");
  }
  return prefix + parts.join("/");
}

export function dirname(path: string): string {
  const index = path.lastIndexOf("/");
  if (index < 0) return "";
  const parent = path.slice(0, index);
  return parent === "" || /^[A-Z]:$/.test(parent) ? `${parent}/` : parent;
}

export function join(base: string, relative: string): string {
  return normalize(base.endsWith("/") ? base + relative : `${base}/${relative}`);
}

/** Path of `target` below `root`, "" when they are equal, null when it is outside. */
export function relativeInside(root: string, target: string, caseSensitive: boolean): string | null {
  const base = normalize(root).replace(/\/$/, "");
  const full = normalize(target);
  const fold = (value: string) => (caseSensitive ? value : value.toLowerCase());
  if (fold(full) === fold(base)) return "";
  return fold(full).startsWith(`${fold(base)}/`) ? full.slice(base.length + 1) : null;
}
