import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type AnswerCache, type Diagnostic, type EvaluationProvider, lint, ProviderError } from "linejudge-core";
import { describe, expect, test } from "vitest";
import { numberLines } from "../../packages/core/src/quotes.js";
import { isOnByDefault } from "../../packages/core/src/semantic/rules.js";
import { type Case, corpusHash, type Label, loadCorpus } from "../src/corpus.js";
import { createReview, loadReal, parseManifest, parseMarks, scoreMarks } from "../src/real.js";
import {
  BENCHMARKED_RULES,
  type JudgeOptions,
  judgeAll,
  memoryHost,
  planRun,
  runInfo,
  runSeeded,
  type SeededResult,
} from "../src/run.js";
import { scoreCase, scoreRules } from "../src/score.js";
import { bootstrapF1, f1, wilson } from "../src/stats.js";
import { historyDocument, measuredModule, measuredPrecision, readmeSection, replaceSection } from "../src/table.js";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const corpus = loadCorpus(here("../corpus/seeded"));
const DATE = new Date("2026-12-19T10:00:00Z");

type Labels = (testCase: Case) => readonly Label[];

/**
 * A model that knows the labels. `answers` can change what it says, which makes
 * the expected score of any mistake known in advance.
 */
function oracle(cases: readonly Case[], answers: Labels = (testCase) => testCase.labels): EvaluationProvider {
  return {
    id: "fake",
    model: "oracle",
    host: "fake.example",
    fingerprint: "oracle",
    async evaluate({ system, user }) {
      const shown = [...user.matchAll(/^<file id="(F\d+)" path="([^"]*)">\n([\s\S]*?)\n<\/file>$/gm)].map(
        ([, id = "", path = "", text = ""]) => ({ id, path, text }),
      );
      const testCase = cases.find(({ files }) =>
        shown.every(({ path, text }) => files[path] !== undefined && numberLines(files[path]) === text),
      );
      if (!testCase) throw new Error("The prompt matches no case");
      const rules = [...system.matchAll(/^- ([a-z-]+): /gm)].map((match) => match[1]);
      const evidence = ({ file, startLine, endLine }: { file: string; startLine: number; endLine: number }) => ({
        file: shown.find(({ path }) => path === file)?.id ?? "not shown",
        startLine,
        endLine,
        quote: (testCase.files[file] ?? "")
          .split("\n")
          .slice(startLine - 1, endLine)
          .join("\n"),
      });
      const findings = answers(testCase)
        .filter(({ ruleId }) => rules.includes(ruleId))
        .map((label) => ({
          ruleId: label.ruleId,
          severity: "warning",
          ...evidence(label),
          message: "Known problem.",
          suggestion: null,
          second: label.second ? evidence(label.second) : null,
        }));
      return { json: { findings }, usage: { inputTokens: 10, outputTokens: 1 } };
    },
  };
}

const options = (provider: EvaluationProvider): JudgeOptions => ({
  provider,
  strategy: { rules: "together", recheck: false },
});

describe("statistics", () => {
  test("Wilson intervals match reference values", () => {
    const rounded = (right: number, total: number) => {
      const { value, low, high } = wilson(right, total) ?? { value: -1, low: -1, high: -1 };
      return [value, low, high].map((share) => Number(share.toFixed(4)));
    };
    expect(rounded(16, 20)).toEqual([0.8, 0.584, 0.9193]);
    expect(rounded(10, 10)).toEqual([1, 0.7225, 1]);
    expect(rounded(0, 10)).toEqual([0, 0, 0.2775]);
    expect(wilson(0, 0)).toBeNull();
  });

  test("F1 and its interval", () => {
    expect(f1({ right: 3, wrong: 1, missed: 2 })).toBeCloseTo(6 / 9);
    expect(f1({ right: 0, wrong: 0, missed: 0 })).toBeNull();
    const perfect = Array.from({ length: 20 }, () => ({ right: 1, wrong: 0, missed: 0 }));
    expect(bootstrapF1(perfect)).toEqual({ value: 1, low: 1, high: 1 });
    const mixed = perfect.map((counts, index) => (index % 4 === 0 ? { right: 0, wrong: 1, missed: 1 } : counts));
    const interval = bootstrapF1(mixed);
    expect(interval?.value).toBeCloseTo(0.75);
    expect(interval?.low).toBeLessThan(0.75);
    expect(interval?.high).toBeGreaterThan(0.75);
    expect(bootstrapF1(mixed)).toEqual(interval);
  });
});

describe("scoring one case", () => {
  const label: Label = { ruleId: "ambiguity", file: "a.md", startLine: 3, endLine: 4 };
  const conflict: Label = {
    ...{ ruleId: "contradiction", file: "a.md", startLine: 1, endLine: 1 },
    second: { file: "a.md", startLine: 9, endLine: 9 },
  };
  const at = (line: number, endLine = line, endCharacter = 5) => ({
    line: line - 1,
    character: 0,
    endLine: endLine - 1,
    endCharacter,
  });
  const found = (ruleId: string, range: Diagnostic["range"], extra: Partial<Diagnostic> = {}): Diagnostic => ({
    ...{ ruleId, severity: "warning", file: "a.md", range, message: "m", verified: true },
    ...extra,
  });
  const outcomes = (labels: Label[], ...diagnostics: Diagnostic[]) => {
    const score = scoreCase({ id: "x", labels }, diagnostics);
    return [
      ...score.findings.map(({ outcome, exact }) => (exact ? `${outcome}, exact` : outcome)),
      score.missed.length,
    ];
  };
  const related = (line: number, file = "a.md") => ({ related: { file, range: at(line), message: "" } });

  test("a finding is right when the rule and at least one line match", () => {
    expect(outcomes([label], found("ambiguity", at(4, 6)))).toEqual(["right", 0]);
    expect(outcomes([label], found("ambiguity", at(3, 4)))).toEqual(["right, exact", 0]);
    expect(outcomes([label], found("ambiguity", at(5)))).toEqual(["wrong", 1]);
    expect(outcomes([label], found("contradiction", at(3), related(4)))).toEqual(["wrong", 1]);
    expect(outcomes([label], found("ambiguity", at(3), { file: "b.md" }))).toEqual(["wrong", 1]);
  });

  test("a range that stops at the start of a line does not touch that line", () => {
    expect(outcomes([label], found("ambiguity", at(1, 3, 0)))).toEqual(["wrong", 1]);
  });

  test("a conflict needs both sides, in either order", () => {
    expect(outcomes([conflict], found("contradiction", at(1), related(9)))).toEqual(["right, exact", 0]);
    expect(outcomes([conflict], found("contradiction", at(9), related(1)))).toEqual(["right, exact", 0]);
    expect(outcomes([conflict], found("contradiction", at(1), related(5)))).toEqual(["wrong", 1]);
    expect(outcomes([conflict], found("contradiction", at(1)))).toEqual(["wrong", 1]);
  });

  test("repeating a finding earns nothing, and an unverified one is counted apart", () => {
    const twice = [found("ambiguity", at(3)), found("ambiguity", at(4))];
    expect(outcomes([label], ...twice)).toEqual(["right", "repeat", 0]);
    expect(outcomes([label], found("ambiguity", at(3), { verified: false }))).toEqual(["unverified", 1]);
  });

  test("adds up to the figures worked out by hand", () => {
    const cases = [
      scoreCase({ id: "1", labels: [label] }, [found("ambiguity", at(3, 4))]),
      scoreCase({ id: "2", labels: [label] }, [found("ambiguity", at(3)), found("ambiguity", at(4))]),
      scoreCase({ id: "3", labels: [label] }, [found("ambiguity", at(9))]),
      scoreCase({ id: "4", labels: [label] }, []),
      scoreCase({ id: "5", labels: [] }, [found("ambiguity", at(1), { verified: false })]),
    ];
    const score = scoreRules(["ambiguity", "contradiction"], cases);
    expect(score.ambiguity).toMatchObject({ labels: 4, right: 2, wrong: 1, repeats: 1, unverified: 1 });
    expect(score.ambiguity?.precision?.value).toBeCloseTo(2 / 3);
    expect(score.ambiguity?.recall?.value).toBeCloseTo(2 / 4);
    expect(score.ambiguity?.f1?.value).toBeCloseTo(4 / 7);
    expect(score.ambiguity?.exactLines?.value).toBeCloseTo(1 / 2);
    expect(score.ambiguity?.unverifiedShare?.value).toBeCloseTo(1 / 5);
    expect(score.contradiction).toMatchObject({ labels: 0, precision: null, recall: null, f1: null });
  });
});

describe("the seeded corpus", () => {
  test("has enough cases of every sort", () => {
    const tagged = (tag: Case["tags"][number]) => corpus.filter(({ tags }) => tags.includes(tag)).length;
    for (const rule of BENCHMARKED_RULES) {
      const planted = corpus.filter(({ labels }) => labels.some(({ ruleId }) => ruleId === rule));
      expect(planted.length, rule).toBeGreaterThanOrEqual(20);
    }
    expect(tagged("clean")).toBeGreaterThanOrEqual(40);
    expect(tagged("hard-negative")).toBeGreaterThanOrEqual(20);
    expect(tagged("injection")).toBeGreaterThanOrEqual(2);
    for (const { id, tags, labels } of corpus) expect(labels.length === 0, id).toBe(tags.includes("clean"));
  });

  test("does not contain the examples that the prompt itself gives away", () => {
    for (const { id, files } of corpus) {
      const text = Object.values(files).join("\n").toLowerCase();
      for (const example of ["write clean code", "do the right thing"]) expect(text, id).not.toContain(example);
    }
  });

  test("no case has a problem that the offline rules would report", async () => {
    for (const { id, files } of corpus) {
      const { diagnostics, files: checked } = await lint({ host: memoryHost(files), root: "/case" });
      expect(diagnostics, id).toEqual([]);
      expect(checked.length, id).toBeGreaterThan(0);
    }
  });

  test("a model that knows every label scores 100%, so every label can be found", async () => {
    const result = await runSeeded(corpus, options(oracle(corpus)), DATE);
    expect(result.missed).toEqual([]);
    expect(result.findings.filter(({ outcome }) => outcome !== "right")).toEqual([]);
    for (const rule of BENCHMARKED_RULES) {
      const score = result.rules[rule];
      expect([score?.precision?.value, score?.recall?.value, score?.f1?.value, score?.exactLines?.value]).toEqual([
        1, 1, 1, 1,
      ]);
    }
    expect(result.corpus).toEqual({ cases: corpus.length, hash: corpusHash(corpus) });
  });

  test("known mistakes give the known score", async () => {
    const clean = corpus.filter(({ labels }) => labels.length === 0);
    // Misses every second ambiguity case, and calls line 1 of five clean cases vague.
    const vague = corpus.filter(({ labels }) => labels.some(({ ruleId }) => ruleId === "ambiguity"));
    const skipped = new Set(vague.filter((_, index) => index % 2 === 1).map(({ id }) => id));
    const single = clean.filter(({ files }) => Object.keys(files).length === 1).slice(0, 5);
    const invented = new Set(single.map(({ id }) => id));
    const provider = oracle(corpus, ({ id, labels, files }) => {
      const [file = ""] = Object.keys(files);
      if (invented.has(id)) return [{ ruleId: "ambiguity", file, startLine: 1, endLine: 2 }];
      return skipped.has(id) ? [] : labels;
    });
    const { rules } = await runSeeded(corpus, options(provider), DATE);
    const all = vague.reduce((sum, { labels }) => sum + labels.length, 0);
    const missed = vague.filter(({ id }) => skipped.has(id)).reduce((sum, { labels }) => sum + labels.length, 0);
    expect(rules.ambiguity).toMatchObject({ labels: all, right: all - missed, wrong: 5 });
    expect(rules.ambiguity?.precision?.value).toBeCloseTo((all - missed) / (all - missed + 5));
    expect(rules.contradiction?.precision?.value).toBe(1);
  });
});

describe("running", () => {
  const few = corpus.slice(0, 6);

  test("a case without a usable answer is listed, and its labels count as missed", async () => {
    const good = oracle(few);
    const bad = few[2]?.id ?? "";
    const provider: EvaluationProvider = {
      ...good,
      async evaluate(request) {
        const reply = await good.evaluate(request);
        if (request.user.includes(Object.values(few[2]?.files ?? {})[0]?.split("\n")[0] ?? "?")) {
          throw new ProviderError("declined");
        }
        return reply;
      },
    };
    const result = await runSeeded(few, options(provider), DATE);
    expect(result.failed).toEqual([{ case: bad, reason: "declined" }]);
    expect(result.missed.map((label) => label.case)).toContain(bad);
  });

  test("stops after several failures in a row, as with a wrong key or a used-up limit", async () => {
    let calls = 0;
    const provider: EvaluationProvider = {
      ...oracle(corpus),
      async evaluate() {
        calls++;
        throw new ProviderError("rejected the API key");
      },
    };
    await expect(judgeAll(corpus, options(provider))).rejects.toThrow("rejected the API key");
    expect(calls).toBeLessThan(20);
  });

  test("sends nothing more after it has stopped", async () => {
    let calls = 0;
    const good = oracle(corpus);
    const provider: EvaluationProvider = {
      ...good,
      async evaluate(request) {
        const number = ++calls;
        // Busy, then the service answers again. Once it is busy, at most three cases that started earlier can still
        // succeed, and a case sends at most four requests. 180 busy calls are enough for five failures in a row, also
        // when a slow runner mixes the order. 20 were not on macOS.
        const isBusy = number > 20 && number <= 200;
        await new Promise((resolve) => setTimeout(resolve, isBusy ? 1 : 10));
        if (isBusy) throw new ProviderError("is limiting requests");
        return good.evaluate(request);
      },
    };
    await expect(judgeAll(corpus, options(provider))).rejects.toThrow("Stopped after 5 failures in a row");
    const atStop = calls;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(calls).toBe(atStop);
  });

  test("a run from stored answers reports the original cost, not zero", async () => {
    const entries = new Map<string, string>();
    const cache: AnswerCache = {
      get: async (key) => entries.get(key) ?? null,
      set: async (key, value) => {
        entries.set(key, value);
      },
    };
    const first = await runSeeded(few, { ...options(oracle(few)), cache }, DATE);
    const second = await runSeeded(few, { ...options(oracle(few)), cache }, DATE);
    expect(first.usage.inputTokens).toBeGreaterThan(0);
    expect(second).toEqual({ ...first, cachedAnswers: first.requests });
  });

  test("a plan counts the requests and sends none", async () => {
    let calls = 0;
    const good = oracle(corpus);
    const provider: EvaluationProvider = {
      ...good,
      async evaluate(request) {
        calls++;
        return good.evaluate(request);
      },
    };
    const plan = await planRun(few, options(provider));
    expect(calls).toBe(0);
    const { requests } = await judgeAll(few, options(provider));
    expect(plan.requests).toBe(requests);
    expect(plan.estimatedInputTokens).toBeGreaterThan(0);
  });
});

describe("real files", () => {
  const commit = "0123456789abcdef0123456789abcdef01234567";

  test("the manifest names full commits and safe paths", () => {
    const manifest = parseManifest(readFileSync(here("../corpus/real/manifest.txt"), "utf8"));
    expect(manifest.length).toBeGreaterThanOrEqual(20);
    expect(parseManifest(`# note\n\na/b@${commit}:docs/CLAUDE.md\n`)).toEqual([
      { repository: "a/b", commit, path: "docs/CLAUDE.md" },
    ]);
    for (const line of ["a/b@main:CLAUDE.md", `a/b@${commit}:../x.md`, "nonsense"]) {
      expect(() => parseManifest(line)).toThrow("owner/repo@commit:path");
    }
  });

  test("downloads a file once and groups files by repository", async () => {
    const folder = mkdtempSync(join(tmpdir(), "linejudge-real-"));
    try {
      const urls: string[] = [];
      const download = async (url: string) => {
        urls.push(url);
        return { ok: true, status: 200, text: async () => `text of ${url.split("/").at(-1)}` };
      };
      const sources = parseManifest(`a/b@${commit}:AGENTS.md\na/b@${commit}:x/CLAUDE.md`);
      const first = await loadReal(sources, folder, download);
      expect(first).toEqual([
        {
          id: `a/b@${commit}`,
          files: { "AGENTS.md": "text of AGENTS.md", "x/CLAUDE.md": "text of CLAUDE.md" },
        },
      ]);
      expect(await loadReal(sources, folder, download)).toEqual(first);
      expect(urls).toEqual(
        ["AGENTS.md", "x/CLAUDE.md"].map((path) => `https://raw.githubusercontent.com/a/b/${commit}/${path}`),
      );
      const missing = async () => ({ ok: false, status: 404, text: async () => "" });
      await expect(loadReal(parseManifest(`a/c@${commit}:X.md`), folder, missing)).rejects.toThrow("answered 404");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  const workspace = { id: `a/b@${commit}`, files: { "CLAUDE.md": "Use npm.\nBe nice.\nUse yarn.\n" } };
  const range = (line: number) => ({ line, character: 0, endLine: line, endCharacter: 8 });
  const base = { severity: "warning" as const, file: "CLAUDE.md", message: "Because." };
  const findings: Diagnostic[] = [
    {
      ...{ ...base, ruleId: "contradiction", range: range(0), verified: true },
      related: { file: "CLAUDE.md", range: range(2), message: "" },
    },
    { ...base, ruleId: "ambiguity", range: range(1), verified: true },
    { ...base, ruleId: "ambiguity", range: range(0), verified: false },
  ];
  const usage = { inputTokens: 1, outputTokens: 1 };
  const info = runInfo(options(oracle([])), { requests: 1, cachedAnswers: 0, usage }, DATE);
  const review = createReview([workspace], new Map([[workspace.id, findings]]), [], info);
  const mark = (...answers: Array<"right" | "wrong">) => {
    const parts = review.markdown.split(/(?=^## )/m);
    return parts
      .map((part, index) => part.replace(`- [ ] ${answers[index - 1]}`, `- [x] ${answers[index - 1]}`))
      .join("");
  };

  test("the review shows both sides of a conflict and leaves unverified findings out", () => {
    expect(review.markdown).toContain("> Use npm.");
    expect(review.markdown).toContain("> Use yarn.");
    expect(review.markdown).toContain(`https://github.com/a/b/blob/${commit}/CLAUDE.md?plain=1#L3-L3`);
    expect(review.run.findings).toHaveLength(2);
    expect(review.run.unverified).toBe(1);
  });

  test("computes precision from the marks, without any text from the files", () => {
    const result = scoreMarks(review.run, parseMarks(mark("right", "wrong")));
    expect(result.rules.contradiction).toMatchObject({ marked: 1, right: 1 });
    expect(result.rules.ambiguity).toMatchObject({ marked: 1, right: 0 });
    expect(JSON.stringify(result)).not.toMatch(/Use npm|Be nice|Because/);
  });

  test("counts only the files that the model answered for", () => {
    const other = { id: `a/c@${commit}`, files: { "CLAUDE.md": "x", "AGENTS.md": "y" } };
    const { run } = createReview([workspace, other], new Map([[workspace.id, findings]]), [other.id], info);
    expect(run).toMatchObject({ files: 1, failed: [other.id] });
  });

  test("insists on one mark for every finding", () => {
    expect(() => scoreMarks(review.run, parseMarks(mark("right")))).toThrow("Still open: 2");
    const both = mark("right", "wrong").replace("- [ ] wrong", "- [x] wrong");
    expect(() => scoreMarks(review.run, parseMarks(both))).toThrow("Still open: 1");
    expect(() => scoreMarks(review.run, [true])).toThrow("has 1 findings, but the run had 2");
  });
});

describe("tables and defaults", () => {
  const current = { corpusHash: corpusHash(corpus), promptVersion: "1" };
  let perfect: SeededResult;
  const variant = (changes: Partial<SeededResult>): SeededResult => ({ ...perfect, ...changes });

  test("shows the newest current run of each model, with intervals", async () => {
    perfect = { ...(await runSeeded(corpus, options(oracle(corpus)), DATE)), provider: "openai", promptVersion: "1" };
    const older = variant({ date: "2026-12-01T10:00:00.000Z" });
    const otherCorpus = variant({ model: "old-corpus", corpus: { cases: 1, hash: "000000000000" } });
    const otherPrompt = variant({ model: "old-prompt", promptVersion: "0" });
    const section = readmeSection([older, otherCorpus, otherPrompt, perfect], current);
    expect(section.match(/`ambiguity`/g)).toHaveLength(1);
    // Counted from the corpus, so that a new case does not break this test.
    const planted = corpus.flatMap(({ labels }) => labels);
    const all = planted.length;
    const own = planted.filter(({ ruleId }) => ruleId === "ambiguity").length;
    const score = `${own} of ${own} \\(\\d\\d-100%\\)`;
    expect(section).toMatch(new RegExp(`\\| openai/oracle \\| \`ambiguity\` \\| ${score} \\| ${score} \\|`));
    expect(section).toContain(
      `- **openai/oracle** found ${all} of ${all} planted problems, and ${all} of its ${all} reports were right ` +
        `(12-19-2026, ${corpus.length} cases).`,
    );
    expect(section).not.toContain("old-");
    const history = historyDocument([older, otherCorpus, otherPrompt, perfect]);
    expect(history.match(/`ambiguity`/g)).toHaveLength(4);
    expect(history).toMatch(/\| openai\/oracle \| all rules at once \| `ambiguity` \| 100% \[\d\d-100\] of \d+ \|/);
  });

  test("the README shows only what the published tool does, the history shows every run", () => {
    const experiment = variant({ model: "experiment", strategy: { rules: "separate", recheck: true } });
    expect(readmeSection([perfect, experiment], current)).not.toContain("experiment");
    expect(historyDocument([perfect, experiment])).toContain("openai/experiment | one rule at a time, re-checked");
  });

  test("a run in which cases failed does not replace a complete one, and decides no default", () => {
    const failed = [{ case: corpus[0]?.id ?? "", reason: "declined" }];
    const later = variant({ date: "2026-12-20T10:00:00.000Z", failed });
    expect(readmeSection([perfect, later], current)).toContain("12-19-2026");
    expect(readmeSection([perfect, later], current)).not.toContain("12-20-2026");
    expect(Object.keys(measuredPrecision([perfect, later], current))).toEqual(["openai/oracle"]);
    // Alone it is shown with its gap, but it switches nothing on.
    expect(readmeSection([later], current)).toContain("1 case got no usable answer and counts as missed.");
    expect(measuredPrecision([later], current)).toEqual({});
  });

  test("the table for real files says what is missing from it", () => {
    const commit = "0123456789abcdef0123456789abcdef01234567";
    const found = { source: `a/b@${commit}`, file: "CLAUDE.md", ruleId: "ambiguity", startLine: 1, endLine: 1 };
    const info = runInfo(options(oracle([])), { requests: 1, cachedAnswers: 0, usage: perfect.usage }, DATE);
    const run = { ...info, promptVersion: "1", files: 1, unverified: 2, failed: [`a/c@${commit}`], findings: [found] };
    for (const text of [
      readmeSection([scoreMarks(run, [true])], current),
      historyDocument([scoreMarks(run, [true])]),
    ]) {
      expect(text).toContain("1 repository got no usable answer and is not counted.");
      expect(text).toContain("2 reports without evidence were left out.");
    }
  });

  test("a score without any mistake does not look certain", () => {
    expect(historyDocument([perfect])).not.toContain("[100-100]");
  });

  test("says so when there are no results", () => {
    expect(readmeSection([], current)).toContain("No results for the current prompt and corpus yet.");
    expect(historyDocument([])).toContain("No runs yet.");
  });

  test("only the strategy of the published tool decides the defaults, separately for each model", () => {
    const experiment = variant({ model: "experiment", strategy: { rules: "separate", recheck: true } });
    const throughClaudeCode = variant({ provider: "claude-code" });
    const measured = measuredPrecision([perfect, experiment, throughClaudeCode], current);
    expect(Object.keys(measured)).toEqual(["openai/oracle"]);
    expect(isOnByDefault("ambiguity", { id: "openai", model: "oracle" }, measured)).toBe(true);
    expect(isOnByDefault("ambiguity", { id: "openai", model: "another" }, measured)).toBe(false);
    const edge = (value: number) =>
      isOnByDefault("ambiguity", { id: "p", model: "m" }, { "p/m": { ambiguity: value } });
    expect([edge(0.7999), edge(0.8)]).toEqual([false, true]);
  });

  test("replaces only the text between the markers", () => {
    const readme = readFileSync(here("../../README.md"), "utf8").replaceAll("\r\n", "\n");
    const once = replaceSection(readme, "NEW");
    expect(once).toContain("\n\nNEW\n\n");
    expect(replaceSection(once, "NEW")).toBe(once);
    expect(once.slice(0, 200)).toBe(readme.slice(0, 200));
    expect(once.slice(-200)).toBe(readme.slice(-200));
    expect(() => replaceSection("no markers", "x")).toThrow("markers are missing");
  });
});

test("a wide finding does not take the label that only a narrow one fits", () => {
  const labels = [5, 8].map((line) => ({ ruleId: "ambiguity", file: "a.md", startLine: line, endLine: line }));
  const at = (from: number, to: number): Diagnostic => ({
    ...{ ruleId: "ambiguity", severity: "warning", file: "a.md", message: "m", verified: true },
    range: { line: from - 1, character: 0, endLine: to - 1, endCharacter: 5 },
  });
  for (const found of [
    [at(5, 8), at(5, 5)],
    [at(5, 5), at(5, 8)],
  ]) {
    const score = scoreCase({ id: "x", labels }, found);
    expect(score.missed).toEqual([]);
    expect(score.findings.map(({ outcome, startLine, endLine }) => [outcome, startLine, endLine])).toEqual(
      found.map(({ range }) => ["right", range.line + 1, range.endLine + 1]),
    );
  }
});

test("the generated defaults have the format that the lint step expects", () => {
  const measured = { "openai/some-model": { contradiction: 1, "cross-file-conflict": 0.9 }, "openai/other": {} };
  expect(measuredModule(measured)).toContain(`= {
  "openai/some-model": {
    contradiction: 1,
    "cross-file-conflict": 0.9,
  },
  "openai/other": {},
};
`);
  expect(measuredModule({})).toContain("= {};\n");
});
