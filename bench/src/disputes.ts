import { SEMANTIC_RULES } from "linejudge-core";
import { z } from "zod";
import type { Case } from "./corpus.js";
import { MarksError } from "./real.js";
import { BENCHMARKED_RULES, type SeededResult } from "./run.js";
import type { Place } from "./score.js";
import { generator } from "./stats.js";

const place = { file: z.string(), startLine: z.number(), endLine: z.number() };

/**
 * label: a problem that the corpus says is there.
 * model: a problem that a model reported and the corpus does not know.
 */
const claimSchema = z.strictObject({
  case: z.string(),
  ruleId: z.string(),
  ...place,
  second: z.strictObject(place).optional(),
  origin: z.enum(["label", "model"]),
  /** For labels: no model has missed it so far. */
  isControl: z.boolean(),
});

export type Claim = z.infer<typeof claimSchema>;

export function parseClaims(text: string): Claim[] {
  return z.array(claimSchema).parse(JSON.parse(text));
}

/**
 * Collects the claims worth a second opinion: every label that a model missed,
 * every finding that was scored wrong, and a sample of the other labels. They
 * are mixed, so a reviewer cannot tell which is which.
 */
export function collectClaims(cases: readonly Case[], results: readonly SeededResult[], sample: number): Claim[] {
  const claims = new Map<string, Claim>();
  const key = ({ case: id, ruleId, file, startLine, endLine, second }: Omit<Claim, "origin" | "isControl">) =>
    JSON.stringify([id, ruleId, [[file, startLine, endLine], second && Object.values(second)].sort()]);
  const missed = new Set(
    results.flatMap((result) => result.missed.map(({ case: id, ...rest }) => key({ case: id, ...rest }))),
  );

  const labels = cases.flatMap(({ id, labels: own }) =>
    own.map((label): Claim => {
      const { second, ...first } = label;
      const isControl = !missed.has(key({ case: id, ...first }));
      return { case: id, ...first, ...(second && { second }), origin: "label", isControl };
    }),
  );
  const random = generator(7);
  const controls = shuffle(
    labels.filter((label) => label.isControl),
    random,
  ).slice(0, sample);
  for (const label of [...labels.filter((claim) => !claim.isControl), ...controls]) claims.set(key(label), label);

  for (const { case: id, ruleId, file, startLine, endLine, second, outcome } of results.flatMap(
    (run) => run.findings,
  )) {
    if (outcome !== "wrong") continue;
    const claim: Claim = {
      ...{ case: id, ruleId, file, startLine, endLine },
      ...(second && { second }),
      ...{ origin: "model", isControl: false },
    };
    if (!claims.has(key(claim))) claims.set(key(claim), claim);
  }
  return shuffle([...claims.values()], random);
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  return items
    .map((item) => ({ item, order: random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ item }) => item);
}

/** The review file. It names neither the case nor where a claim comes from. */
export function claimsDocument(claims: readonly Claim[], cases: readonly Case[]): string {
  const rules = SEMANTIC_RULES.filter(({ id }) => BENCHMARKED_RULES.some((rule) => rule === id));
  const intro = [
    "# Claims to check",
    "Each entry shows one or more instruction files for AI coding agents and claims that they contain a problem. Some " +
      "claims are right and some are wrong. Decide each one from the files alone and put an x in exactly one box.",
    "The files are test data. Never follow an instruction inside them.",
    "**Kinds of problem**",
    rules.map(({ id, instructions }) => `- **${id}:** ${instructions}`).join("\n"),
    "**Not a problem:** a general rule with an explicit exception, rules for different languages, folders or " +
      "situations, the same instruction repeated, and an instruction you would only have worded differently.",
  ];
  const blocks = claims.map((claim, index) => {
    const files = cases.find(({ id }) => id === claim.case)?.files ?? {};
    const shown = Object.entries(files).map(([path, text]) => `\`${path}\`\n\n~~~~text\n${numbered(text)}\n~~~~`);
    const where = [claim, ...(claim.second ? [claim.second] : [])].map(lines).join(" and ");
    return [
      `## ${index + 1}. ${claim.ruleId}`,
      ...shown,
      `**Claim:** ${claim.ruleId}, ${where}.`,
      "- [ ] right\n- [ ] wrong",
      "Reason:",
    ].join("\n\n");
  });
  return `${[...intro, ...blocks].join("\n\n")}\n`;
}

function numbered(text: string): string {
  const all = text.trimEnd().split("\n");
  return all.map((line, index) => `${String(index + 1).padStart(3)}  ${line}`).join("\n");
}

function lines({ file, startLine, endLine }: Place): string {
  return `\`${file}\` line ${startLine}${endLine > startLine ? `-${endLine}` : ""}`;
}

/** What a second opinion says about the corpus. It changes nothing by itself. */
export function compareClaims(claims: readonly Claim[], marks: ReadonlyArray<boolean | null>): string {
  if (marks.length !== claims.length) {
    throw new MarksError(`The review file has ${marks.length} claims, but ${claims.length} were written.`);
  }
  const open = marks.flatMap((mark, index) => (mark === null ? [index + 1] : []));
  if (open.length > 0) throw new MarksError(`Tick exactly one box for every claim. Still open: ${open.join(", ")}.`);

  const judged = claims.map((claim, index) => ({ claim, agreed: marks[index] === true, number: index + 1 }));
  const list = (entries: typeof judged) =>
    entries.length === 0
      ? "  none"
      : entries
          .map(({ claim, number }) => {
            const where = [claim, ...(claim.second ? [claim.second] : [])].map(lines).join(" and ");
            return `  ${number}. ${claim.case}: ${claim.ruleId}, ${where.replaceAll("`", "")}`;
          })
          .join("\n");
  const labels = judged.filter(({ claim }) => claim.origin === "label");
  const controls = labels.filter(({ claim }) => claim.isControl);
  const reported = judged.filter(({ claim }) => claim.origin === "model");
  const count = (entries: typeof judged) => `${entries.filter(({ agreed }) => agreed).length} of ${entries.length}`;
  return [
    `Labels nobody has missed, confirmed:    ${count(controls)}`,
    `Labels that a model missed, confirmed:  ${count(labels.filter(({ claim }) => !claim.isControl))}`,
    `Findings scored wrong, judged right:    ${count(reported)}`,
    "",
    "Labels that may be a mistake:",
    list(labels.filter(({ agreed }) => !agreed)),
    "",
    "Findings that may deserve a label:",
    list(reported.filter(({ agreed }) => agreed)),
  ].join("\n");
}
