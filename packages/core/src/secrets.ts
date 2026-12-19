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

/** Replaces every detected secret, so no output or request can carry one. */
export function maskSecrets(text: string): string {
  let masked = "";
  let cursor = 0;
  for (const secret of findSecrets(text)) {
    masked += `${text.slice(cursor, secret.start)}[${secret.type} removed]`;
    cursor = secret.end;
  }
  return masked + text.slice(cursor);
}
