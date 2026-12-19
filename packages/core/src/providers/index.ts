import { z } from "zod";
import { errorIn, type HttpFetch, type HttpSettings, postJson, scrub, sleep } from "./http.js";
import { type EvaluationProvider, ProviderError, parseAnswer } from "./types.js";

interface Preset {
  label: string;
  /** Null for "custom", whose address the user supplies. */
  baseUrl: string | null;
  /** Environment variable the command line reads the key from. */
  keyVariable: string;
  needsKey: boolean;
  /** Sent with every request to this provider. */
  extra?: Record<string, unknown>;
}

export const PROVIDERS = {
  anthropic: {
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    keyVariable: "ANTHROPIC_API_KEY",
    needsKey: true,
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    keyVariable: "OPENAI_API_KEY",
    needsKey: true,
  },
  openrouter: {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    keyVariable: "OPENROUTER_API_KEY",
    needsKey: true,
    // Only route to providers that really apply the JSON schema.
    extra: { provider: { require_parameters: true } },
  },
  gemini: {
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyVariable: "GEMINI_API_KEY",
    needsKey: true,
  },
  ollama: {
    label: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    keyVariable: "OLLAMA_API_KEY",
    needsKey: false,
  },
  custom: { label: "Custom server", baseUrl: null, keyVariable: "LINEJUDGE_API_KEY", needsKey: false },
} as const satisfies Record<string, Preset>;

export type ProviderId = keyof typeof PROVIDERS;

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

export interface ProviderOptions {
  provider: ProviderId;
  model: string;
  apiKey?: string | undefined;
  /** Only for "custom". A preset always talks to its own address. */
  baseUrl?: string | undefined;
  temperature?: number | undefined;
  timeoutMs?: number | undefined;
  fetch?: HttpFetch | undefined;
  sleep?: HttpSettings["sleep"] | undefined;
  random?: HttpSettings["random"] | undefined;
}

const DEFAULT_TIMEOUT_MS = 60_000;

export function createProvider(options: ProviderOptions): EvaluationProvider {
  const preset: Preset = PROVIDERS[options.provider];
  const { model, temperature } = options;
  const apiKey = usableKey(options.apiKey, preset.label);
  if (options.baseUrl !== undefined && preset.baseUrl !== null) {
    throw new ProviderError(`${preset.label} has a fixed address. Use the provider "custom" for another server.`);
  }
  if (preset.needsKey && !apiKey) {
    throw new ProviderError(`${preset.label} needs an API key. Set the environment variable ${preset.keyVariable}.`);
  }
  if (options.provider === "anthropic" && temperature !== undefined) {
    throw new ProviderError('Claude\'s API no longer accepts a temperature. Remove "semantic.temperature".');
  }
  const url = serverUrl(options.baseUrl ?? preset.baseUrl, apiKey);
  const http: HttpSettings = {
    fetch: options.fetch ?? fetch,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    sleep: options.sleep ?? sleep,
    random: options.random ?? Math.random,
  };
  const name = `${preset.label} (${model})`;
  const identity = {
    id: options.provider,
    model,
    host: url.host,
    fingerprint: JSON.stringify({ provider: options.provider, url: url.href, model, temperature }),
  };
  const context = { name, http, model, apiKey, base: url.href.replace(/\/+$/, "") };
  const evaluate =
    options.provider === "anthropic"
      ? anthropicMessages(context)
      : openAiChat(context, { ...preset.extra, ...(temperature === undefined ? {} : { temperature }) });
  return { ...identity, evaluate };
}

/**
 * Takes the key and a custom server's address from the environment only. A
 * repository's own configuration must not decide where a key is sent.
 */
export function providerFromEnvironment(
  options: Omit<ProviderOptions, "apiKey" | "baseUrl">,
  env: Readonly<Record<string, string | undefined>>,
): EvaluationProvider {
  return createProvider({
    ...options,
    apiKey: env[PROVIDERS[options.provider].keyVariable],
    baseUrl: options.provider === "custom" ? env.LINEJUDGE_BASE_URL : undefined,
  });
}

/** A key copied from a file often ends with a line break. */
function usableKey(given: string | undefined, label: string): string | undefined {
  const key = given?.trim() || undefined;
  // Sent as it is, such a key would end up in the error message.
  if (key && !/^[\x21-\x7e]+$/.test(key)) {
    throw new ProviderError(
      `The API key for ${label} has a space, a line break or another character inside. Copy it again.`,
    );
  }
  return key;
}

function serverUrl(address: string | null, apiKey: string | undefined): URL {
  if (!address) {
    throw new ProviderError('The provider "custom" needs a server address. Set LINEJUDGE_BASE_URL.');
  }
  const url = URL.parse(address);
  if (!url || !/^https?:$/.test(url.protocol)) {
    throw new ProviderError("The server address must start with https:// or http://.");
  }
  if (url.username || url.password) {
    throw new ProviderError(
      "The server address must not hold a user name or password. Use LINEJUDGE_API_KEY for a key.",
    );
  }
  const isLocal = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/.test(url.hostname);
  if (apiKey && url.protocol === "http:" && !isLocal) {
    throw new ProviderError(`An API key is not sent over an unencrypted connection to ${url.host}. Use https.`);
  }
  return url;
}

interface Context {
  name: string;
  http: HttpSettings;
  model: string;
  apiKey: string | undefined;
  base: string;
}

type Evaluate = EvaluationProvider["evaluate"];

const count = z
  .number()
  .nullish()
  .transform((value) => value ?? 0);

const anthropicReply = z.looseObject({
  stop_reason: z.string().nullish(),
  content: z.array(z.looseObject({ type: z.string(), text: z.string().optional() })),
  usage: z.looseObject({
    input_tokens: count,
    cache_creation_input_tokens: count,
    cache_read_input_tokens: count,
    output_tokens: count,
  }),
});

/** Anthropic's Messages API. */
function anthropicMessages(context: Context): Evaluate {
  return async ({ system, user, schema, signal }) => {
    const reply = read(
      context,
      anthropicReply,
      await postJson(context.http, {
        ...context,
        url: `${context.base}/messages`,
        headers: { "x-api-key": context.apiKey ?? "", "anthropic-version": "2026-10-21" },
        body: {
          model: context.model,
          max_tokens: 16_000,
          system,
          messages: [{ role: "user", content: user }],
          output_config: { format: { type: "json_schema", schema } },
        },
        signal,
      }),
    );
    if (reply.stop_reason === "refusal") throw declined(context);
    if (reply.stop_reason === "max_tokens") throw cutOff(context);
    const { usage } = reply;
    return parseAnswer(reply.content.map((block) => (block.type === "text" ? (block.text ?? "") : "")).join(""), {
      inputTokens: usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens,
      outputTokens: usage.output_tokens,
    });
  };
}

const openAiReply = z.looseObject({
  choices: z
    .array(
      z.looseObject({
        finish_reason: z.string().nullish(),
        message: z.looseObject({ content: z.string().nullish(), refusal: z.string().nullish() }).optional(),
        // OpenRouter reports a failure half-way through an answer here, with status 200.
        error: z.looseObject({ message: z.string().optional() }).nullish(),
      }),
    )
    .min(1),
  usage: z.looseObject({ prompt_tokens: count, completion_tokens: count }).nullish(),
});

/** The Chat Completions API that OpenAI, OpenRouter, Gemini, Ollama, LM Studio and others offer. */
function openAiChat(context: Context, extra: Record<string, unknown>): Evaluate {
  return async ({ system, user, schema, signal }) => {
    const reply = read(
      context,
      openAiReply,
      await postJson(context.http, {
        ...context,
        url: `${context.base}/chat/completions`,
        headers: context.apiKey ? { authorization: `Bearer ${context.apiKey}` } : {},
        body: {
          model: context.model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          response_format: { type: "json_schema", json_schema: { name: "findings", strict: true, schema } },
          ...extra,
        },
        signal,
      }),
    );
    const choice = reply.choices[0];
    if (choice?.error) {
      const said = scrub(choice.error.message ?? "no reason given", context.apiKey);
      throw new ProviderError(`${context.name} stopped half-way through its answer: ${said}`);
    }
    if (choice?.message?.refusal || choice?.finish_reason === "content_filter") throw declined(context);
    if (choice?.finish_reason === "length") throw cutOff(context);
    return parseAnswer(choice?.message?.content ?? "", {
      inputTokens: reply.usage?.prompt_tokens ?? 0,
      outputTokens: reply.usage?.completion_tokens ?? 0,
    });
  };
}

function read<T>(context: Context, schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  // OpenRouter answers with status 200 and only an error when the provider behind it failed.
  const said = errorIn(body, context.apiKey);
  if (said) throw new ProviderError(`${context.name} reported a problem: ${said}`);
  throw new ProviderError(`${context.name} sent a reply in an unexpected format. Check the server address.`);
}

function declined(context: Context): ProviderError {
  return new ProviderError(`${context.name} declined to evaluate this text. Try another model.`);
}

function cutOff(context: Context): ProviderError {
  return new ProviderError(
    `${context.name} ran out of room before finishing its answer. Check fewer files at once, or try another model.`,
  );
}
