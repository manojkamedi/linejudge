import type { Finding } from "./import-rules.js";
import type { FileKind } from "./kinds.js";
import { dirname } from "./paths.js";
import type { SourceFile, Workspace } from "./source.js";

/** Files that are often copied in from elsewhere, so their commands may be meant for another project. */
const PORTABLE_KINDS = new Set(["skill", "claude-skill", "claude-agent"]);
/** Only npm and pnpm: "yarn run" and "bun run" also start programs and files that are not scripts. */
const COMMAND =
  /(?<![\w./-])(npm|pnpm) (?:(?:run|run-script) (?:(?:-s|--silent) )?([A-Za-z0-9][\w:./-]*)|(test))(?=$|[\s"'`;&|)])/g;
/** Options that run the command in another package, or accept that the script is missing. */
const ELSEWHERE =
  /(?:^|[\s`(])(?:cd|pushd|-w|--workspaces?|--prefix|-C|--dir|-F|--filter|-r|--recursive|--if-present)(?:[\s=`]|$)/;
/** "There is no `npm run lint`" and "replace `npm run old`" are right about a script that is gone. */
const NOT_AN_INSTRUCTION =
  /\b(?:no|not|never|don't|doesn't|cannot|can't|avoid|without|instead of|removed?|replace[sd]?|deprecated|old|former|legacy|missing|add|create|planned|e\.g\.|example)\b/i;
const SHELL_FENCE = /^(?:`{3,}|~{3,})[ \t]*(?:sh|bash|shell|zsh|console|shell-session|powershell|pwsh|text)?[ \t]*$/i;
const BUILT_IN = new Set(["env"]);
const MAX_LISTED = 8;

/**
 * Reports "npm run x" when no package.json that applies to the file has a script x.
 * Stays silent whenever the command could be meant for another package.
 */
export async function checkScripts(workspace: Workspace, source: SourceFile, kind: FileKind): Promise<Finding[]> {
  if (PORTABLE_KINDS.has(kind.id)) return [];
  const commands = findScriptCommands(source);
  if (commands.length === 0) return [];
  const scripts = await scriptsFor(workspace, source.path);
  if (scripts === null) return [];
  const known = [...scripts];
  const listed = known.slice(0, MAX_LISTED).join(", ") + (known.length > MAX_LISTED ? ", ..." : "");
  const hint = known.length > 0 ? ` It has: ${listed}.` : " It has no scripts.";
  return commands
    .filter(({ name }) => !scripts.has(name))
    .map(({ name, start, end }) => ({
      ruleId: "missing-script",
      file: source.path,
      range: source.document.rangeAt(start, end),
      message: `package.json has no script "${name}", so this command fails.${hint}`,
    }));
}

interface ScriptCommand {
  name: string;
  start: number;
  end: number;
}

/** Commands in code spans and shell blocks. Prose is too loose to judge. */
function findScriptCommands(source: SourceFile): ScriptCommand[] {
  const { text } = source.document;
  const found: ScriptCommand[] = [];
  for (const span of source.markdown.opaque) {
    const code = text.slice(span.start, span.end);
    if (code.startsWith("<!--")) continue;
    const fenced = /^(?:`{3,}|~{3,})/.test(code);
    if (fenced && !SHELL_FENCE.test((code.split("\n")[0] ?? "").trimEnd())) continue;
    // After "cd", the rest of a block runs in another folder.
    if (fenced && ELSEWHERE.test(code.replaceAll("\n", " "))) continue;
    for (const match of code.matchAll(COMMAND)) {
      const start = span.start + match.index;
      const line = lineAround(text, start);
      if (ELSEWHERE.test(line) || NOT_AN_INSTRUCTION.test(line) || /^\s*#/.test(fenced ? line : "")) continue;
      const name = match[2] ?? match[3] ?? "";
      if (!BUILT_IN.has(name)) found.push({ name, start, end: start + match[0].length });
    }
  }
  return found;
}

function lineAround(text: string, offset: number): string {
  const end = text.indexOf("\n", offset);
  return text.slice(text.lastIndexOf("\n", offset - 1) + 1, end < 0 ? undefined : end);
}

/**
 * The scripts of every package.json from the file's folder up to the root, or null when
 * there is none, one cannot be read, or the project has several packages.
 */
async function scriptsFor(workspace: Workspace, file: string): Promise<Set<string> | null> {
  const scripts = new Set<string>();
  let found = false;
  for (let folder = dirname(file); ; folder = dirname(folder)) {
    const prefix = folder === "" || folder === "." ? "" : `${folder}/`;
    for (const name of ["pnpm-workspace.yaml", "lerna.json"]) {
      if ((await workspace.resolve("", `${prefix}${name}`)).status === "file") return null;
    }
    const manifest = await workspace.readJson(`${prefix}package.json`);
    if (manifest === "unreadable") return null;
    if (manifest !== null) {
      if ("workspaces" in manifest) return null;
      found = true;
      const own = manifest.scripts;
      if (typeof own === "object" && own !== null) for (const name of Object.keys(own)) scripts.add(name);
    }
    if (prefix === "") return found ? scripts : null;
  }
}
