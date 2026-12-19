import { type LintResult, type Range, RULES, ruleDocsUrl, type Severity } from "linejudge-core";

const LEVELS: Record<Severity, string> = { error: "error", warning: "warning", info: "note" };

export function formatSarif(result: LintResult, version: string): string {
  const known = new Set(RULES.map((rule) => rule.id));
  // The user's own rules have no page to link to.
  const custom = new Set(result.diagnostics.map((found) => found.ruleId).filter((id) => !known.has(id)));
  const ruleIds = [...known, ...custom];
  const log = {
    $schema: "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "linejudge",
            version,
            informationUri: "https://github.com/manojkamedi/linejudge",
            rules: [
              ...RULES.map((rule) => ({
                id: rule.id,
                shortDescription: { text: rule.summary },
                helpUri: ruleDocsUrl(rule.id),
                defaultConfiguration: { level: LEVELS[rule.defaultSeverity] },
              })),
              ...[...custom].map((id) => ({ id })),
            ],
          },
        },
        columnKind: "utf16CodeUnits",
        invocations: [
          {
            // False when an instruction file exists and could not be checked.
            executionSuccessful: !result.skipped.some(({ kind }) => kind),
            toolExecutionNotifications: result.skipped.map(({ path, reason }) => ({
              level: "warning",
              message: { text: `Not checked: ${path} (${reason})` },
            })),
          },
        ],
        results: result.diagnostics.map((found) => ({
          ruleId: found.ruleId,
          ruleIndex: ruleIds.indexOf(found.ruleId),
          level: LEVELS[found.severity],
          message: { text: found.suggestion ? `${found.message}\n${found.suggestion}` : found.message },
          locations: [location(found.file, found.range)],
          ...(found.verified !== undefined && { properties: { verified: found.verified } }),
          ...(found.related && {
            relatedLocations: [
              { ...location(found.related.file, found.related.range), message: { text: found.related.message } },
            ],
          }),
        })),
      },
    ],
  };
  return `${JSON.stringify(log, null, 2)}\n`;
}

function location(file: string, range: Range) {
  return {
    physicalLocation: {
      artifactLocation: { uri: file.split("/").map(encodeURIComponent).join("/") },
      // SARIF counts from one. This is the only place that converts.
      region: {
        startLine: range.line + 1,
        startColumn: range.character + 1,
        endLine: range.endLine + 1,
        endColumn: range.endCharacter + 1,
      },
    },
  };
}
