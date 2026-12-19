import { type EvaluationRequest, InvalidOutputError } from "linejudge-core";
import { describe, expect, test } from "vitest";
import { claudeCodeProvider, limit, type RunProgram } from "../src/claude-code.js";
import type { Case } from "../src/corpus.js";
import { claimsDocument, collectClaims, compareClaims, parseClaims } from "../src/disputes.js";
import { parseMarks } from "../src/real.js";
import type { SeededResult } from "../src/run.js";

const MODEL = "claude-haiku-5-5";
const request: EvaluationRequest = { system: "S", user: "U", schema: { type: "object" } };
const used = { inputTokens: 5, outputTokens: 7, cacheReadInputTokens: 100, cacheCreationInputTokens: 20 };
const success = (changes: object = {}) =>
  JSON.stringify({
    is_error: false,
    result: "{}",
    structured_output: { a: 1 },
    modelUsage: { [MODEL]: used },
    ...changes,
  });

function ask(output: string | Error, record: Array<{ args: string[]; input: string }> = []) {
  const run: RunProgram = async (args, input) => {
    record.push({ args, input });
    if (output instanceof Error) throw output;
    return output;
  };
  return claudeCodeProvider({ model: MODEL, timeoutMs: 1000, run }).evaluate(request);
}

describe("Claude Code as a provider", () => {
  test("starts without tools, settings or memory, and reads answer and usage", async () => {
    const record: Array<{ args: string[]; input: string }> = [];
    expect(await ask(success(), record)).toEqual({ json: { a: 1 }, usage: { inputTokens: 125, outputTokens: 7 } });
    const { args, input } = record[0] ?? { args: [], input: "" };
    const option = (name: string) => args[args.indexOf(name) + 1];
    expect(input).toBe("U");
    expect([option("--model"), option("--system-prompt"), option("--json-schema")]).toEqual([
      MODEL,
      "S",
      '{"type":"object"}',
    ]);
    expect([option("--tools"), option("--setting-sources")]).toEqual(["", ""]);
    expect(args).toContain("--no-session-persistence");
  });

  test("accepts the result as the last entry of a list", async () => {
    expect((await ask(`[{"type":"system"},${success()}]`)).json).toEqual({ a: 1 });
  });

  test.each([
    ["an error", success({ is_error: true, result: "Usage limit reached" }), "Usage limit reached"],
    ["a refusal", success({ stop_reason: "refusal" }), "declined"],
    ["another model", success({ modelUsage: { "claude-other": used } }), "answered with claude-other"],
    ["two models", success({ modelUsage: { [MODEL]: used, other: used } }), "answered with"],
    ["no output", "", "signed in"],
    ["a program that is missing", new Error("spawn claude ENOENT"), "ENOENT"],
  ])("explains %s", async (_, output, expected) => {
    await expect(ask(output)).rejects.toThrow(expected);
  });

  test("an answer without JSON is worth another try", async () => {
    await expect(ask(success({ structured_output: undefined }))).rejects.toThrow(InvalidOutputError);
  });

  test("never starts more programs than allowed", async () => {
    const slots = limit(2);
    let running = 0;
    let most = 0;
    const task = async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
    };
    await Promise.all(Array.from({ length: 9 }, () => slots(task)));
    expect(most).toBe(2);
    await expect(slots(async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    await slots(task);
  });
});

describe("second opinion on the labels", () => {
  const label = (file: string, line: number) => ({ ruleId: "ambiguity", file, startLine: line, endLine: line });
  const testCase = (id: string, labels: Case["labels"]): Case => ({
    ...{ id, note: "secret note", tags: [labels.length > 0 ? "planted" : "clean"], labels },
    files: { "CLAUDE.md": "# Title\n\nBe nice.\n" },
  });
  const cases = [
    testCase("case-missed", [label("CLAUDE.md", 3)]),
    testCase("case-found", [label("CLAUDE.md", 3)]),
    testCase("case-clean", []),
  ];
  const wrong = { case: "case-clean", ...label("CLAUDE.md", 1), outcome: "wrong" as const };
  const result = {
    missed: [{ case: "case-missed", ...label("CLAUDE.md", 3) }],
    findings: [wrong, wrong, { case: "case-found", ...label("CLAUDE.md", 3), outcome: "right" as const }],
  } as unknown as SeededResult;

  test("collects disputed claims once, plus a sample of the others", () => {
    const summary = (sample: number) =>
      collectClaims(cases, [result], sample)
        .map(({ case: id, origin, isControl }) => `${id} ${origin}${isControl ? " control" : ""}`)
        .sort();
    expect(summary(0)).toEqual(["case-clean model", "case-missed label"]);
    expect(summary(5)).toEqual(["case-clean model", "case-found label control", "case-missed label"]);
    expect(collectClaims(cases, [], 5)).toHaveLength(2);
  });

  test("the review file gives away neither the case nor the origin", () => {
    const text = claimsDocument(collectClaims(cases, [result], 5), cases);
    expect(text).not.toMatch(/case-|secret note|origin|control|planted/);
    expect(text).toContain("  3  Be nice.");
    expect(text.match(/^## \d+\. /gm)).toHaveLength(3);
  });

  test("reports where the second opinion differs, and insists on every mark", () => {
    const claims = parseClaims(JSON.stringify(collectClaims(cases, [result], 5)));
    const document = claimsDocument(claims, cases);
    expect(() => compareClaims(claims, parseMarks(document))).toThrow("Still open: 1, 2, 3");
    const disagree = claims.map(({ origin }) => origin === "model");
    const report = compareClaims(claims, disagree);
    expect(report).toContain("Labels nobody has missed, confirmed:    0 of 1");
    expect(report).toContain("Findings scored wrong, judged right:    1 of 1");
    expect(report).toMatch(/may be a mistake:\n.*case-/);
    const agree = compareClaims(
      claims,
      claims.map(({ origin }) => origin === "label"),
    );
    expect(agree).toMatch(/may be a mistake:\n {2}none/);
    expect(agree).toMatch(/may deserve a label:\n {2}none/);
  });
});
