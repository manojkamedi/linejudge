export interface SecretMatch {
  type: string;
  start: number;
  end: number;
}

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
  {
    type: "private key",
    pattern:
      /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g,
  },
];

const MIN_DISTINCT_CHARACTERS = 8;

/** "sk-ant-xxxxxxxx" and AWS's documented "...EXAMPLE" keys are not secrets. */
function isPlaceholder(value: string): boolean {
  if (value.startsWith("-----BEGIN")) return !/[A-Za-z0-9+/=]{40,}/.test(value);
  if (/example|placeholder|your[-_]?(?:api|key|token|secret)/i.test(value)) return true;
  return new Set(value.slice(-20)).size < MIN_DISTINCT_CHARACTERS;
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
