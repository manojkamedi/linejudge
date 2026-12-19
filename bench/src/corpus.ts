import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

/** Lines count from one, as a person reading the file would. */
const place = { file: z.string(), startLine: z.int().positive(), endLine: z.int().positive() };

const labelSchema = z.strictObject({
  ruleId: z.string(),
  ...place,
  /** The other side of a conflict. */
  second: z.strictObject(place).optional(),
});

const caseSchema = z.strictObject({
  note: z.string().min(1),
  tags: z.array(z.enum(["planted", "clean", "hard-negative", "injection"])),
  labels: z.array(labelSchema),
});

export type Label = z.infer<typeof labelSchema>;

export interface Case extends z.infer<typeof caseSchema> {
  id: string;
  /** File contents by workspace-relative path. */
  files: Record<string, string>;
}

/**
 * Files are stored with this ending, so that coding agents working in this
 * repository do not load them as their own instructions.
 */
export const STORED_SUFFIX = ".txt";

export function loadCorpus(folder: string): Case[] {
  return readdirSync(folder)
    .sort()
    .map((id) => {
      const root = join(folder, id);
      const details = caseSchema.parse(JSON.parse(readFileSync(join(root, "case.json"), "utf8")));
      const files: Record<string, string> = {};
      for (const name of readdirSync(join(root, "files"), { recursive: true, encoding: "utf8" }).sort()) {
        if (!name.endsWith(STORED_SUFFIX)) continue;
        const path = name.replaceAll("\\", "/").slice(0, -STORED_SUFFIX.length);
        files[path] = readFileSync(join(root, "files", name), "utf8");
      }
      checkLabels(id, details.labels, files);
      return { id, ...details, files };
    });
}

function checkLabels(id: string, labels: readonly Label[], files: Record<string, string>): void {
  for (const { file, startLine, endLine } of labels.flatMap((label) => [
    label,
    ...(label.second ? [label.second] : []),
  ])) {
    const lines = files[file]?.split("\n").slice(startLine - 1, endLine);
    if (!lines || lines.length !== endLine - startLine + 1 || lines.some((line) => line.trim() === "")) {
      throw new Error(`Case ${id}: the label ${file}:${startLine}-${endLine} does not point at text`);
    }
  }
}

/** Changes with any change of a case, so results from different corpora are never mixed. */
export function corpusHash(cases: readonly Case[]): string {
  const content = cases.map(({ id, labels, files }) => [id, labels, Object.entries(files)]);
  return createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 12);
}
