import { type Config, ConfigError, DEFAULT_CONFIG } from "./config.js";
import { discover, type SkippedPath } from "./discover.js";
import { checkEmpty, checkHeadings, checkKindFrontmatter, checkLinks, checkSecrets, checkSize } from "./file-rules.js";
import { checkImports, type Finding } from "./import-rules.js";
import type { FileKind } from "./kinds.js";
import { toPosix } from "./paths.js";
import { defaultSeverity } from "./rules.js";
import { checkScripts } from "./script-rules.js";
import { maskSecrets } from "./secrets.js";
import { enabledSemanticRules, evaluate, type SemanticOptions, type SemanticSummary } from "./semantic/evaluate.js";
import { type SourceFile, Workspace } from "./source.js";
import type { Diagnostic, Host } from "./types.js";

export interface LintOptions {
  host: Host;
  /** Absolute path of the workspace. Nothing outside it is read. */
  root: string;
  config?: Config;
  /** Absolute files or folders to check. Default: the whole workspace. */
  paths?: readonly string[];
  signal?: AbortSignal;
  /** Adds the model check. Without it, nothing leaves the machine. */
  semantic?: SemanticOptions;
}

export interface LintResult {
  files: Array<{ path: string; kind: string }>;
  diagnostics: Diagnostic[];
  /** Paths that could not be read, with the reason. */
  skipped: SkippedPath[];
  /** Present when the model check ran. */
  semantic?: SemanticSummary;
}

const START = { line: 0, character: 0, endLine: 0, endCharacter: 0 };

/** Runs the offline rules and, when asked to, the model check. */
export async function lint(options: LintOptions): Promise<LintResult> {
  const { host, signal, config = DEFAULT_CONFIG } = options;
  if (options.semantic && enabledSemanticRules(config, options.semantic.provider).length === 0) {
    throw new ConfigError(
      "No model rule is switched on. A rule is on by default only for models that reached 80% precision in the " +
        `benchmark, and ${options.semantic.provider.model} has no such result. Switch a rule on in the configuration, ` +
        'for example "rules": { "contradiction": "warning" }.',
    );
  }
  const givenRoot = toPosix(options.root);
  const root = await host.realPath(givenRoot);
  if (root === null) throw new Error(`The workspace ${options.root} does not exist`);

  const found = await discover(host, root, config, options.paths?.map(toPosix), signal, givenRoot);
  const workspace = new Workspace(host, root);
  const skipped = [...found.skipped];
  const findings: Finding[] = found.outside.map(({ path }) => ({
    ruleId: "outside-workspace",
    file: path,
    range: START,
    message: "This file is a symlink to a path outside the workspace, so it was not read.",
  }));
  const checked = new Set(found.files.map((file) => file.path));
  const imported = new Set<string>();

  for (const { path, kind } of found.files) {
    signal?.throwIfAborted();
    try {
      const source = await workspace.read(path);
      findings.push(...(await checkFile(workspace, source, kind, config)));
      if (!kind.imports) continue;
      const imports = await checkImports(workspace, path, kind.imports, signal);
      findings.push(...imports.findings);
      skipped.push(...imports.skipped);
      for (const loaded of imports.loaded) if (!checked.has(loaded)) imported.add(loaded);
    } catch (error) {
      signal?.throwIfAborted();
      skipped.push({ path, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  // An imported file reaches the model too, so a credential in it matters as much.
  for (const path of imported) {
    try {
      findings.push(...checkSecrets(await workspace.read(path)));
    } catch (error) {
      skipped.push({ path, reason: error instanceof Error ? error.message : String(error) });
    }
  }

  const unread = new Map(skipped.map((entry) => [entry.path, entry]));
  const realPaths = new Map(found.files.map((file) => [file.path, file.realPath]));
  const result: LintResult = {
    files: found.files.map(({ path, kind }) => ({ path, kind: kind.id })),
    diagnostics: [],
    skipped: [...unread.values()],
  };
  if (options.semantic) {
    const readable = found.files.filter((file) => file.realPath === file.path && !unread.has(file.path));
    const model = await evaluate(workspace, readable, config, options.semantic, signal);
    findings.push(...model.findings);
    result.semantic = model.summary;
  }
  result.diagnostics = finish(findings, config, realPaths);
  return result;
}

async function checkFile(workspace: Workspace, source: SourceFile, kind: FileKind, config: Config): Promise<Finding[]> {
  const custom = config.limits[kind.id];
  const limits = custom ?? kind.limits ?? {};
  const reason = custom ? "The limit comes from your configuration" : (kind.limits?.reason ?? "");
  return [
    ...checkEmpty(source),
    ...checkKindFrontmatter(source, kind),
    ...checkSize(source, limits, reason),
    ...checkHeadings(source),
    ...checkSecrets(source),
    ...(await checkLinks(workspace, source)),
    ...(await checkScripts(workspace, source, kind)),
  ];
}

/** Applies severities, masks secrets, drops repeats and sorts. */
function finish(findings: Finding[], config: Config, realPaths: ReadonlyMap<string, string>): Diagnostic[] {
  const unique = new Map<string, Diagnostic>();
  // Real files first, so a symlinked copy such as CLAUDE.md -> AGENTS.md is the one dropped.
  const isAlias = (file: string) => Number((realPaths.get(file) ?? file) !== file);
  for (const finding of [...findings].sort((a, b) => isAlias(a.file) - isAlias(b.file))) {
    const { ruleId, file, range, suggestion, related, verified } = finding;
    const setting = config.rules[ruleId];
    if (setting === "off") continue;
    // A finding without proof stays a remark, whatever severity its rule has.
    const severity = verified === false ? "info" : (setting ?? finding.severity ?? defaultSeverity(ruleId));
    const diagnostic: Diagnostic = { ruleId, severity, file, range, message: maskSecrets(finding.message) };
    if (verified !== undefined) diagnostic.verified = verified;
    if (suggestion !== undefined) diagnostic.suggestion = maskSecrets(suggestion);
    if (related) diagnostic.related = { ...related, message: maskSecrets(related.message) };
    // One import can be reached from several files. The first report is enough.
    const key = finding.identity ?? JSON.stringify([realPaths.get(file) ?? file, ruleId, range]);
    if (!unique.has(key)) unique.set(key, diagnostic);
  }
  return [...unique.values()].sort(
    (a, b) =>
      compare(a.file, b.file) ||
      a.range.line - b.range.line ||
      a.range.character - b.range.character ||
      compare(a.ruleId, b.ruleId),
  );
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
