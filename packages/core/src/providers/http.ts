import { maskSecrets } from "../secrets.js";
import { ProviderError } from "./types.js";

export interface HttpResponse {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

/** The part of `fetch` that is used, so tests can pass their own. */
export type HttpFetch = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal; redirect: "error" },
) => Promise<HttpResponse>;

export interface HttpSettings {
  fetch: HttpFetch;
  timeoutMs: number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Between 0 and 1, like Math.random. */
  random: () => number;
}

export interface JsonRequest {
  /** Provider and model, for error messages. */
  name: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  /** Removed from any error text the server sends back. */
  apiKey: string | undefined;
  signal?: AbortSignal | undefined;
}

const MAX_ATTEMPTS = 3;
const FIRST_DELAY_MS = 1000;
/** A longer wait is the user's decision, not something to sit through silently. */
const MAX_WAIT_MS = 60_000;

/** Posts JSON and returns the parsed answer. Retries rate limits and server errors. */
export async function postJson(http: HttpSettings, request: JsonRequest): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const { status, text, retryAfter } = await send(http, request);
    if (status >= 200 && status < 300) {
      try {
        return JSON.parse(text);
      } catch {
        throw new ProviderError(`${request.name} sent a reply that is not JSON. Check the server address.`);
      }
    }
    const canRetry = status === 429 || status >= 500;
    if (!canRetry || attempt === MAX_ATTEMPTS) throw failure(request, status, text, attempt);

    const backoff = FIRST_DELAY_MS * 2 ** (attempt - 1) * (0.5 + http.random() / 2);
    const wait = parseRetryAfter(retryAfter) ?? backoff;
    if (wait > MAX_WAIT_MS) {
      const seconds = Math.ceil(wait / 1000);
      throw new ProviderError(
        `${request.name} asks to wait ${seconds} seconds before the next request. Try again then.`,
      );
    }
    await http.sleep(wait, request.signal);
  }
}

async function send(http: HttpSettings, request: JsonRequest) {
  request.signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(http.timeoutMs);
  const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
  try {
    const response = await http.fetch(request.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...request.headers },
      body: JSON.stringify(request.body),
      signal,
      // A redirect could carry the key to another host.
      redirect: "error",
    });
    return { status: response.status, retryAfter: response.headers.get("retry-after"), text: await response.text() };
  } catch (error) {
    request.signal?.throwIfAborted();
    if (timeout.aborted) {
      throw new ProviderError(
        `${request.name} did not answer within ${http.timeoutMs / 1000} seconds. ` +
          'Raise "semantic.timeoutSeconds" in the configuration, or choose a faster model.',
      );
    }
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : String(error);
    throw new ProviderError(`${request.name} could not be reached: ${scrub(cause, request.apiKey)}`);
  }
}

function failure(request: JsonRequest, status: number, text: string, attempts: number): ProviderError {
  const said = serverMessage(text, request.apiKey);
  const detail = said ? ` It said: ${said}` : "";
  const tried = attempts > 1 ? ` after ${attempts} attempts` : "";
  const reasons: Record<number, string> = {
    401: request.apiKey
      ? "rejected the API key. Check that it is current and belongs to this provider."
      : "asks for an API key, but none is set.",
    402: "reports a billing problem. Check the account's credit.",
    403: "refused access. Check what this API key is allowed to use.",
    404: "does not know this model or address. Check the model name.",
    413: 'says the request is too large. Lower "semantic.maxInputTokens".',
    429: `is limiting requests${tried}. Wait a little, or check the account's limits.`,
  };
  const reason = reasons[status] ?? (status >= 500 ? `had a server error (${status})${tried}.` : `answered ${status}.`);
  return new ProviderError(`${request.name} ${reason}${detail}`);
}

function serverMessage(text: string, apiKey: string | undefined): string {
  try {
    return errorIn(JSON.parse(text), apiKey);
  } catch {
    // An HTML error page helps nobody.
    return "";
  }
}

/** What a server says about an error, without the key. Empty when it says nothing. */
export function errorIn(reply: unknown, apiKey: string | undefined): string {
  // biome-ignore lint/suspicious/noExplicitAny: every server has its own form
  const body: any = Array.isArray(reply) ? reply[0] : reply;
  const candidates = [body?.error, body?.error?.message, body?.detail, body?.message];
  // The key goes first. Cut off in its middle, it would no longer be found.
  const message = scrub(candidates.find((candidate) => typeof candidate === "string") ?? "", apiKey);
  return message.length > 300 ? `${message.slice(0, 300)}...` : message;
}

/** Some servers repeat the key in their error text. */
export function scrub(text: string, apiKey: string | undefined): string {
  return maskSecrets(apiKey ? text.replaceAll(apiKey, "[API key removed]") : text);
}

/** Retry-After holds either seconds or a date. Returns milliseconds. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (value === null || value.trim() === "") return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}
