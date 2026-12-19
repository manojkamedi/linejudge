import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Diagnostic } from "linejudge-core";
import { z } from "zod";
import { STORED_SUFFIX } from "./corpus.js";
import type { RunInfo, Workspace } from "./run.js";
import { type Estimate, wilson } from "./stats.js";

export interface Source {
  repository: string;
  commit: string;
  path: string;
}

/** One "owner/repo@commit:path" per line. Lines that start with "#" are comments. */
export function parseManifest(text: string): Source[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => {
      const match = /^([\w.-]+\/[\w.-]+)@([0-9a-f]{40}):([\w./-]+)$/.exec(line);
      const [, repository, commit, path] = match ?? [];
      if (!repository || !commit || !path || path.split("/").includes("..")) {
        throw new Error(`Not "owner/repo@commit:path" with a full commit id: ${line}`);
      }
      return { repository, commit, path };
    });
}

type Download = (url: string) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/**
 * Reads the files from the local cache and downloads what is missing. Files from
 * one repository form one workspace, so conflicts between them can be found.
 */
export async function loadReal(sources: readonly Source[], cacheFolder: string, download: Download) {
  const workspaces = new Map<string, Workspace>();
  for (const { repository, commit, path } of sources) {
    const id = `${repository}@${commit}`;
    const stored = join(cacheFolder, repository, commit, `${path}${STORED_SUFFIX}`);
    let text: string;
    try {
      text = readFileSync(stored, "utf8");
    } catch {
      const url = `https://raw.githubusercontent.com/${repository}/${commit}/${path}`;
      const response = await download(url);
      if (!response.ok) throw new Error(`${url} answered ${response.status}`);
      text = await response.text();
      mkdirSync(dirname(stored), { recursive: true });
      writeFileSync(stored, text);
    }
    const workspace = workspaces.get(id) ?? { id, files: {} };
    workspace.files[path] = text;
    workspaces.set(id, workspace);
  }
  return [...workspaces.values()];
}

const findingSchema = z.strictObject({
  /** "owner/repo@commit" */
  source: z.string(),
  file: z.string(),
  ruleId: z.string(),
  startLine: z.number(),
  endLine: z.number(),
});

const runSchema = z.strictObject({
  date: z.string(),
  provider: z.string(),
  model: z.string(),
  promptVersion: z.string(),
  strategy: z.strictObject({ rules: z.enum(["together", "separate"]), recheck: z.boolean() }),
  requests: z.number(),
  cachedAnswers: z.number(),
  usage: z.strictObject({ inputTokens: z.number(), outputTokens: z.number() }),
  files: z.number(),
  unverified: z.number(),
  failed: z.array(z.string()),
  /** Set for a trial with --only, which must not replace a full result. */
  partial: z.boolean().optional(),
  findings: z.array(findingSchema),
});

/** Saved next to the review file, so the marks can be matched to the findings. */
export type ReviewRun = z.infer<typeof runSchema>;

export function parseReviewRun(text: string): ReviewRun {
  return runSchema.parse(JSON.parse(text));
}

/** Writes the findings as a Markdown file in which a person marks each one. */
export function createReview(
  workspaces: readonly Workspace[],
  findings: ReadonlyMap<string, readonly Diagnostic[]>,
  /** Repositories without a usable answer. Their files do not count as checked. */
  failed: readonly string[],
  info: RunInfo,
): { run: ReviewRun; markdown: string } {
  const all = workspaces.flatMap(({ id, files }) => (findings.get(id) ?? []).map((found) => ({ id, files, found })));
  const proven = all.filter(({ found }) => found.verified !== false);
  const blocks = proven.map(({ id, files, found }, index) => {
    const sides = [found, ...(found.related ? [found.related] : [])].map(({ file, range }) => {
      const [first, last] = [range.line + 1, range.endLine + 1];
      const [repository, commit] = id.split("@");
      const link = `https://github.com/${repository}/blob/${commit}/${file}?plain=1#L${first}-L${last}`;
      const quoted = files[file]?.split(/\r?\n/).slice(range.line, range.endLine + 1) ?? [];
      return [`[${file}, line ${first}](${link})`, "", ...quoted.map((line) => `> ${line}`)].join("\n");
    });
    return [
      `## ${index + 1}. ${found.ruleId} in ${id.split("@")[0]}`,
      ...sides,
      found.message,
      "- [ ] right\n- [ ] wrong",
    ].join("\n\n");
  });
  const intro = [
    "# Findings to review",
    `Model: ${info.provider}/${info.model}. Put an x in one box for each finding: "right" when you agree that it is a ` +
      'real problem of the named kind, "wrong" when you do not. Decide from the file, not from the explanation.',
  ];
  return {
    run: {
      ...info,
      files: workspaces
        .filter(({ id }) => !failed.includes(id))
        .reduce((sum, { files }) => sum + Object.keys(files).length, 0),
      unverified: all.length - proven.length,
      failed: [...failed],
      findings: proven.map(({ id, found }) => ({
        source: id,
        file: found.file,
        ruleId: found.ruleId,
        startLine: found.range.line + 1,
        endLine: found.range.endLine + 1,
      })),
    },
    markdown: `${[...intro, ...blocks].join("\n\n")}\n`,
  };
}

/** Reads the marks. Returns one entry per finding, null when no single box is ticked. */
export function parseMarks(markdown: string): Array<boolean | null> {
  return markdown
    .split(/^## \d+\. /m)
    .slice(1)
    .map((block) => {
      const right = /^- \[[xX]\] right\s*$/m.test(block);
      const wrong = /^- \[[xX]\] wrong\s*$/m.test(block);
      return right === wrong ? null : right;
    });
}

export interface RealResult extends Omit<ReviewRun, "findings"> {
  kind: "real";
  rules: Record<string, { marked: number; right: number; precision: Estimate | null }>;
  marks: Array<ReviewRun["findings"][number] & { right: boolean }>;
}

export class MarksError extends Error {
  override name = "MarksError";
}

/** Precision from the marks. Holds no text from the files, so it can be committed. */
export function scoreMarks(run: ReviewRun, marks: ReadonlyArray<boolean | null>): RealResult {
  if (marks.length !== run.findings.length) {
    throw new MarksError(`The review file has ${marks.length} findings, but the run had ${run.findings.length}.`);
  }
  // Scoring only the easy ones would flatter the result.
  const open = marks.flatMap((mark, index) => (mark === null ? [index + 1] : []));
  if (open.length > 0) throw new MarksError(`Tick exactly one box for every finding. Still open: ${open.join(", ")}.`);

  const marked = run.findings.map((finding, index) => ({ ...finding, right: marks[index] === true }));
  const ruleIds = [...new Set(marked.map((finding) => finding.ruleId))].sort();
  const { findings: _, ...info } = run;
  return {
    kind: "real",
    ...info,
    rules: Object.fromEntries(
      ruleIds.map((ruleId) => {
        const own = marked.filter((finding) => finding.ruleId === ruleId);
        const right = own.filter((finding) => finding.right).length;
        return [ruleId, { marked: own.length, right, precision: wilson(right, own.length) }];
      }),
    ),
    marks: marked,
  };
}
