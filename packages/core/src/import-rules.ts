import type { SkippedPath } from "./discover.js";
import type { IgnoringRule } from "./gitignore.js";
import type { ImportSyntax } from "./kinds.js";
import { findImports, type ImportCandidate } from "./references.js";
import type { SourceFile, Workspace } from "./source.js";
import type { Range, Severity } from "./types.js";

export interface Finding {
  ruleId: string;
  /** Replaces the rule's default. Set for model findings only. */
  severity?: Severity;
  /** True when this is probably no mistake. It stays information, whatever level the rule has. */
  isRemark?: boolean;
  /** See Diagnostic.verified. */
  verified?: boolean;
  file: string;
  range: Range;
  message: string;
  suggestion?: string;
  related?: { file: string; range: Range; message: string };
  /** Findings with the same identity are one problem. Default: file, rule and range. */
  identity?: string;
}

interface ImportEdge {
  candidate: ImportCandidate;
  target: string;
}

export const CAN_HOLD_IMPORTS = /\.(?:md|mdx|mdc|markdown|txt)$/i;

/**
 * Follows the imports of one instruction file the way its tool does, breadth
 * first, so each file is judged at the shallowest depth that loads it.
 * Returns the findings and every file that was followed.
 */
export async function checkImports(
  workspace: Workspace,
  entry: string,
  syntax: ImportSyntax,
  signal?: AbortSignal,
): Promise<{ findings: Finding[]; loaded: string[]; skipped: SkippedPath[] }> {
  const findings: Finding[] = [];
  const skipped: SkippedPath[] = [];
  const edges = new Map<string, ImportEdge[]>();
  const depth = new Map<string, number>([[entry, 0]]);
  const tooDeep: Array<{ source: SourceFile; edge: ImportEdge }> = [];
  const queue = [entry];

  for (const path of queue) {
    signal?.throwIfAborted();
    let source: SourceFile;
    try {
      source = await workspace.read(path);
    } catch (error) {
      skipped.push({ path, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const hops = (depth.get(path) ?? 0) + 1;
    const found: ImportEdge[] = [];
    for (const candidate of findImports(source.document.text, source.markdown.opaque, source.bodyStart)) {
      const range = source.document.rangeAt(candidate.start, candidate.end);
      const resolution = await workspace.resolve(path, candidate.path);
      if (resolution.status === "file") {
        const edge = { candidate, target: resolution.path };
        found.push(edge);
        if (hops > syntax.maxDepth) tooDeep.push({ source, edge });
        else if (!depth.has(edge.target)) {
          depth.set(edge.target, hops);
          if (CAN_HOLD_IMPORTS.test(edge.target)) queue.push(edge.target);
        }
      } else if (candidate.explicit && resolution.status === "missing") {
        const ignored = await workspace.ignoredBy(path, candidate.path);
        const missing = `The import "@${candidate.path}" does not exist`;
        findings.push({
          ruleId: "broken-reference",
          file: path,
          range,
          message: ignored
            ? createdLater(missing, ignored)
            : `${missing}. ${syntax.tool} looks for ${resolution.path}.`,
          isRemark: ignored !== null,
        });
      } else if (candidate.explicit && resolution.status === "outside") {
        findings.push({
          ruleId: "outside-workspace",
          file: path,
          range,
          message: `The import "@${candidate.path}" is outside the workspace, so it was not checked.`,
        });
      }
    }
    edges.set(path, found);
  }

  for (const { source, edge } of tooDeep) {
    if (depth.has(edge.target)) continue;
    findings.push({
      ruleId: "import-depth",
      file: source.path,
      range: source.document.rangeAt(edge.candidate.start, edge.candidate.end),
      message:
        `${edge.target} is ${syntax.maxDepth + 1} imports away from ${entry}. ` +
        `${syntax.tool} stops after ${syntax.maxDepth}, so it is not loaded.`,
    });
  }
  findings.push(...(await findCycles(workspace, entry, edges)));
  return { findings, loaded: [...depth.keys()], skipped };
}

/** The message for a missing file that Git ignores. */
export function createdLater(missing: string, { file, line }: IgnoringRule): string {
  return `${missing} here. ${file} ignores it on line ${line}, so it is probably created later.`;
}

/** Reports each import that leads back to a file already being loaded. */
async function findCycles(
  workspace: Workspace,
  entry: string,
  edges: ReadonlyMap<string, readonly ImportEdge[]>,
): Promise<Finding[]> {
  const findings: Finding[] = [];
  const finished = new Set<string>();
  const trail: string[] = [];

  async function walk(path: string): Promise<void> {
    trail.push(path);
    for (const { candidate, target } of edges.get(path) ?? []) {
      const loopStart = trail.indexOf(target);
      if (loopStart >= 0) {
        const source = await workspace.read(path);
        const members = trail.slice(loopStart);
        const loop = [...members, target].join(" -> ");
        findings.push({
          ruleId: "import-cycle",
          file: path,
          range: source.document.rangeAt(candidate.start, candidate.end),
          message: path === target ? "This file imports itself." : `These files import each other in a loop: ${loop}.`,
          identity: `cycle:${JSON.stringify([...members].sort())}`,
        });
      } else if (!finished.has(target)) await walk(target);
    }
    trail.pop();
    finished.add(path);
  }

  await walk(entry);
  return findings;
}
