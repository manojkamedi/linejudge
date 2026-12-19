export interface EvaluationRequest {
  system: string;
  user: string;
  /** JSON schema the answer has to follow. */
  schema: Record<string, unknown>;
  signal?: AbortSignal | undefined;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/** One model that can answer with JSON. Implementations validate nothing but the envelope. */
export interface EvaluationProvider {
  readonly id: string;
  readonly model: string;
  /** Where the text is sent, for the user to see before it happens. */
  readonly host: string;
  /** Everything besides the prompt that can change an answer. Part of the cache key. */
  readonly fingerprint: string;
  evaluate(request: EvaluationRequest): Promise<{ json: unknown; usage: TokenUsage }>;
}

/** The provider could not give an answer. The message says what to try and never holds a key. */
export class ProviderError extends Error {
  override name = "ProviderError";
}

/** The provider answered, but not with usable JSON. Worth one more try. */
export class InvalidOutputError extends Error {
  override name = "InvalidOutputError";

  constructor(
    message: string,
    readonly usage: TokenUsage,
  ) {
    super(message);
  }
}

export function parseAnswer(text: string, usage: TokenUsage): { json: unknown; usage: TokenUsage } {
  try {
    return { json: JSON.parse(text), usage };
  } catch {
    throw new InvalidOutputError("The answer was not valid JSON.", usage);
  }
}
