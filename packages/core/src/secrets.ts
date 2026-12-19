export interface SecretMatch {
  type: string;
  start: number;
  end: number;
}

/**
 * The key has to follow its first line at once, also when it is quoted, indented or written in one line with "\\n" in
 * it. So a sentence that only mentions the first line is no key. The END line may be missing.
 */
const PRIVATE_KEY = (() => {
  const edge = (word: string) => `-----${word} (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----`;
  const space = `(?:[\\s>"',|]|\\\\[rn])*`;
  const headers = `(?:${space}(?:Proc-Type|DEK-Info|Version|Comment|Hash):[^\\r\\n]*)*`;
  const lines = `(?:${space}[A-Za-z0-9+/=]{16,})+`;
  return new RegExp(`${edge("BEGIN")}${headers}${lines}(?:${space}[A-Za-z0-9+/=]*${space}${edge("END")})?`, "g");
})();

/**
 * Documented credential prefixes. Formats without a distinctive prefix are left
 * out on purpose, because matching them would mostly report ordinary text.
 */
const SECRET_FORMATS: ReadonlyArray<{ type: string; pattern: RegExp }> = [
  { type: "Anthropic API key", pattern: /\bsk-ant-[A-Za-z0-9_-]{24,}/g },
  { type: "OpenRouter API key", pattern: /\bsk-or-v1-[A-Za-z0-9]{32,}/g },
  { type: "OpenAI API key", pattern: /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{24,}|\bsk-[A-Za-z0-9]{40,}/g },
  { type: "GitHub token", pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}|\bgithub_pat_[A-Za-z0-9_]{60,}/g },
  { type: "GitLab token", pattern: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { type: "npm token", pattern: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { type: "AWS access key ID", pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { type: "Google API key", pattern: /\bAIza[A-Za-z0-9_-]{35}/g },
  { type: "Slack token", pattern: /\bxox[abeoprs]-[A-Za-z0-9-]{20,}/g },
  {
    type: "Slack webhook URL",
    pattern: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{16,}/g,
  },
  { type: "Stripe live key", pattern: /\b[sr]k_live_[A-Za-z0-9]{20,}/g },
  { type: "SendGrid API key", pattern: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{32,}/g },
  { type: "Hugging Face token", pattern: /\bhf_[A-Za-z0-9]{34,}/g },
  { type: "private key", pattern: PRIVATE_KEY },
];

const MIN_DISTINCT_CHARACTERS = 8;

const PLACEHOLDER_WORDS =
  /example|placeholder|replace|change[-_]?me|insert|dummy|sample|redacted|your[-_]?(?:own|api|key|token|secret)/i;

/** "sk-ant-xxxxxxxx", "ghp_1234567890abc..." and AWS's documented "...EXAMPLE" keys are not secrets. */
function isPlaceholder(value: string): boolean {
  if (value.startsWith("-----BEGIN")) return !/[A-Za-z0-9+/=]{40,}/.test(value);
  const end = value.slice(-20);
  return PLACEHOLDER_WORDS.test(value) || isCounting(end) || new Set(end).size < MIN_DISTINCT_CHARACTERS;
}

/** True when most of the text is made of rows such as "1234" and "abcd", which no random key is. */
function isCounting(text: string): boolean {
  const codes = [...text.toLowerCase()].map((character) => character.charCodeAt(0));
  let inRows = 0;
  let row = 1;
  codes.forEach((code, index) => {
    if (code + 1 === codes[index + 1]) row++;
    else {
      if (row >= 4) inRows += row;
      row = 1;
    }
  });
  return inRows > text.length / 2 + 1;
}

export function findSecrets(text: string): SecretMatch[] {
  const found: SecretMatch[] = [];
  for (const { type, pattern } of SECRET_FORMATS) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      const overlaps = found.some((other) => start < other.end && other.start < end);
      if (!overlaps && !isPlaceholder(match[0])) found.push({ type, start, end });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Replaces every detected secret, so no output can carry one. */
export function maskSecrets(text: string): string {
  return replaceSecrets(text, () => "").text;
}

export interface Redacted {
  text: string;
  /** Maps an offset in the redacted text back to the original. */
  toOriginal(offset: number): number;
}

/** Replaces secrets but keeps every line where it was, so line numbers stay true. */
export function redact(text: string): Redacted {
  const { text: redacted, kept } = replaceSecrets(text, (secret) => (secret.match(/\r\n|\r|\n/g) ?? []).join(""));
  return {
    text: redacted,
    toOriginal(offset) {
      const part = kept.findLast((candidate) => candidate.start <= offset);
      return part ? part.originalStart + Math.min(offset - part.start, part.length) : 0;
    },
  };
}

function replaceSecrets(text: string, suffix: (secret: string) => string) {
  const kept: Array<{ start: number; originalStart: number; length: number }> = [];
  let result = "";
  let cursor = 0;
  const keep = (end: number) => {
    kept.push({ start: result.length, originalStart: cursor, length: end - cursor });
    result += text.slice(cursor, end);
  };
  for (const secret of findSecrets(text)) {
    keep(secret.start);
    result += `[${secret.type} removed]${suffix(text.slice(secret.start, secret.end))}`;
    cursor = secret.end;
  }
  keep(text.length);
  return { text: result, kept };
}
