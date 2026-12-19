import { describe, expect, test } from "vitest";
import {
  createProvider,
  type HttpFetch,
  InvalidOutputError,
  PROVIDER_IDS,
  ProviderError,
  type ProviderOptions,
} from "../src/index.js";
import { parseRetryAfter, sleep } from "../src/providers/http.js";

const KEY = "test-key-1234567890";
const SCHEMA = { type: "object" };

interface Reply {
  status?: number;
  body: unknown;
  headers?: Record<string, string>;
}

/** A provider that gets the given replies in order, and a record of what it did. */
function scripted(options: Partial<ProviderOptions>, ...replies: Reply[]) {
  const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const waits: number[] = [];
  const fetch: HttpFetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const reply = replies[calls.length - 1];
    if (!reply) throw new Error("No reply was scripted for this request");
    const headers = new Map(Object.entries(reply.headers ?? {}));
    return {
      status: reply.status ?? 200,
      headers: { get: (name) => headers.get(name) ?? null },
      text: async () => (typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body)),
    };
  };
  const provider = createProvider({
    provider: "anthropic",
    model: "some-model",
    apiKey: KEY,
    fetch,
    sleep: async (ms) => {
      waits.push(ms);
    },
    random: () => 1,
    ...options,
  });
  const evaluate = (signal?: AbortSignal) => provider.evaluate({ system: "S", user: "U", schema: SCHEMA, signal });
  return { provider, evaluate, calls, waits };
}

const anthropicOk = (text: string, stop = "end_turn"): Reply => ({
  body: {
    stop_reason: stop,
    content: [
      { type: "thinking", thinking: "" },
      { type: "text", text },
    ],
    usage: { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: null, output_tokens: 7 },
  },
});

const chatOk = (content: string | null, choice: Record<string, unknown> = {}): Reply => ({
  body: {
    choices: [{ finish_reason: "stop", message: { content }, ...choice }],
    usage: { prompt_tokens: 11, completion_tokens: 3 },
  },
});

describe("anthropic", () => {
  test("sends the documented request and reads the answer", async () => {
    const { evaluate, calls } = scripted({}, anthropicOk('{"a":1}'));
    expect(await evaluate()).toEqual({ json: { a: 1 }, usage: { inputTokens: 15, outputTokens: 7 } });
    expect(calls).toEqual([
      {
        url: "https://api.anthropic.com/v1/messages",
        headers: {
          "content-type": "application/json",
          "x-api-key": KEY,
          "anthropic-version": "2026-10-21",
        },
        body: {
          model: "some-model",
          max_tokens: 16_000,
          system: "S",
          messages: [{ role: "user", content: "U" }],
          output_config: { format: { type: "json_schema", schema: SCHEMA } },
        },
      },
    ]);
  });

  test("explains a refusal and an answer that was cut off", async () => {
    await expect(scripted({}, anthropicOk("", "refusal")).evaluate()).rejects.toThrow("declined");
    await expect(scripted({}, anthropicOk('{"a"', "max_tokens")).evaluate()).rejects.toThrow("ran out of room");
  });

  test("rejects a temperature, which Claude's API no longer accepts", () => {
    expect(() => scripted({ temperature: 0 })).toThrow("semantic.temperature");
  });
});

describe("chat completions", () => {
  test("sends the documented request and reads the answer", async () => {
    const { evaluate, calls } = scripted({ provider: "openai", temperature: 0 }, chatOk('{"a":1}'));
    expect(await evaluate()).toEqual({ json: { a: 1 }, usage: { inputTokens: 11, outputTokens: 3 } });
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0]?.body).toEqual({
      model: "some-model",
      messages: [
        { role: "system", content: "S" },
        { role: "user", content: "U" },
      ],
      response_format: { type: "json_schema", json_schema: { name: "findings", strict: true, schema: SCHEMA } },
      temperature: 0,
    });
  });

  test("asks OpenRouter only for providers that apply the schema, and sends no temperature by default", async () => {
    const { evaluate, calls } = scripted({ provider: "openrouter" }, chatOk("{}"));
    await evaluate();
    expect(calls[0]?.body.provider).toEqual({ require_parameters: true });
    expect(calls[0]?.body).not.toHaveProperty("temperature");
  });

  test("works without usage figures, and without a key for a local server", async () => {
    const reply = { body: { choices: [{ message: { content: "{}" } }] } };
    const { evaluate, calls } = scripted({ provider: "ollama", apiKey: undefined }, reply);
    expect((await evaluate()).usage).toEqual({ inputTokens: 0, outputTokens: 0 });
    expect(calls[0]?.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(calls[0]?.headers).not.toHaveProperty("authorization");
  });

  test.each([
    ["a refusal", { message: { refusal: "No." } }, "declined"],
    ["a content filter", { finish_reason: "content_filter" }, "declined"],
    ["a cut-off answer", { finish_reason: "length" }, "ran out of room"],
    ["a failure half-way", { error: { message: "upstream died" } }, "upstream died"],
  ])("explains %s", async (_, choice, expected) => {
    await expect(scripted({ provider: "openai" }, chatOk("", choice)).evaluate()).rejects.toThrow(expected);
  });
});

describe("addresses and keys", () => {
  test("every provider that needs a key names its environment variable", () => {
    const needsKey = PROVIDER_IDS.filter((id) => id !== "custom" && id !== "ollama");
    for (const provider of needsKey) {
      expect(() => createProvider({ provider, model: "m" })).toThrow(/Set the environment variable [A-Z_]+_API_KEY/);
    }
  });

  test("a preset cannot be pointed at another server", () => {
    expect(() => scripted({ provider: "openai", baseUrl: "https://evil.example" })).toThrow("fixed address");
  });

  test("a custom server works with and without a trailing slash", async () => {
    for (const baseUrl of ["https://llm.example/v1", "https://llm.example/v1/"]) {
      const { evaluate, calls, provider } = scripted({ provider: "custom", baseUrl }, chatOk("{}"));
      await evaluate();
      expect(calls[0]?.url).toBe("https://llm.example/v1/chat/completions");
      expect(provider.host).toBe("llm.example");
    }
  });

  test("checks the custom address, and never sends a key unencrypted over a network", () => {
    const custom = (baseUrl?: string, apiKey?: string) => () =>
      createProvider({ provider: "custom", model: "m", baseUrl, apiKey });
    expect(custom()).toThrow("LINEJUDGE_BASE_URL");
    expect(custom("ftp://llm.example")).toThrow("https://");
    expect(custom("not an address")).toThrow("https://");
    expect(custom("http://llm.example/v1", KEY)).toThrow("unencrypted");
    expect(custom("http://llm.example/v1")).not.toThrow();
    expect(custom("http://localhost:1234/v1", KEY)).not.toThrow();
  });

  test("an address with a password and a damaged key are refused without printing them", () => {
    const custom = (baseUrl: string, apiKey?: string) => () =>
      createProvider({ provider: "custom", model: "m", baseUrl, apiKey });
    const messageOf = (create: () => unknown) => {
      try {
        create();
      } catch (error) {
        return String(error);
      }
      return "no error";
    };
    const address = messageOf(custom("https://me:hunter2@llm.example/v1"));
    expect(address).toContain("LINEJUDGE_API_KEY");
    expect(address).not.toContain("hunter2");
    const damaged = messageOf(custom("https://llm.example/v1", `${KEY}\n${KEY}`));
    expect(damaged).toContain("The API key");
    expect(damaged).not.toContain(KEY);
  });

  test("a line break after the key, as in a file, does no harm", async () => {
    const { evaluate, calls } = scripted({ apiKey: `${KEY}\r\n` }, anthropicOk("{}"));
    await evaluate();
    expect(calls[0]?.headers["x-api-key"]).toBe(KEY);
  });

  test("the fingerprint changes with whatever can change an answer, and holds no key", () => {
    const fingerprint = (options: Partial<ProviderOptions>) =>
      scripted({ provider: "openai", ...options }).provider.fingerprint;
    const all = [{}, { model: "other" }, { temperature: 0 }, { provider: "gemini" as const }].map(fingerprint);
    expect(new Set(all).size).toBe(4);
    expect(all.join()).not.toContain(KEY);
    expect(fingerprint({ apiKey: "another-key" })).toBe(fingerprint({}));
  });
});

describe("failures", () => {
  const busy = (status = 429, headers = {}): Reply => ({ status, body: { error: { message: "busy" } }, headers });

  test("retries rate limits and server errors with growing waits, then succeeds", async () => {
    const { evaluate, calls, waits } = scripted({}, busy(429), busy(529), anthropicOk("{}"));
    await evaluate();
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([1000, 2000]);
  });

  test("spreads the waits with jitter", async () => {
    const { evaluate, waits } = scripted({ random: () => 0 }, busy(), anthropicOk("{}"));
    await evaluate();
    expect(waits).toEqual([500]);
  });

  test("gives up after three attempts", async () => {
    const { evaluate, calls } = scripted({}, busy(500), busy(500), busy(500), anthropicOk("{}"));
    await expect(evaluate()).rejects.toThrow("had a server error (500) after 3 attempts");
    expect(calls).toHaveLength(3);
  });

  test("honours Retry-After, but does not sit through a long one", async () => {
    const short = scripted({}, busy(429, { "retry-after": "7" }), anthropicOk("{}"));
    await short.evaluate();
    expect(short.waits).toEqual([7000]);
    const long = scripted({}, busy(429, { "retry-after": "3600" }));
    await expect(long.evaluate()).rejects.toThrow("asks to wait 3600 seconds");
    expect(long.waits).toEqual([]);
  });

  test("reads Retry-After as seconds or as a date", () => {
    const now = Date.parse("2026-12-19T10:00:00Z");
    expect(parseRetryAfter("1.5", now)).toBe(1500);
    expect(parseRetryAfter("Sat, 19 Dec 2026 10:00:30 GMT", now)).toBe(30_000);
    expect(parseRetryAfter("soon", now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
  });

  test.each([
    [400, "answered 400"],
    [401, "rejected the API key"],
    [403, "refused access"],
    [404, "Check the model name"],
    [413, "semantic.maxInputTokens"],
  ])("does not retry %i, and says what to do", async (status, expected) => {
    const { evaluate, calls } = scripted({}, { status, body: { error: { message: "detail" } } });
    const error = await evaluate().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ProviderError);
    expect(String(error)).toContain(expected);
    expect(String(error)).toContain("Anthropic (some-model)");
    expect(String(error)).toContain("detail");
    expect(calls).toHaveLength(1);
  });

  test.each([
    [{ error: { code: 502, message: "upstream overloaded" } }, "upstream overloaded"],
    [{ detail: "the model is still loading" }, "the model is still loading"],
  ])("passes on the reason when a reply with status 200 holds only an error: %j", async (body, expected) => {
    await expect(scripted({ provider: "openrouter" }, { body }).evaluate()).rejects.toThrow(expected);
    await expect(scripted({ provider: "openrouter" }, { status: 400, body }).evaluate()).rejects.toThrow(expected);
  });

  test("never prints a part of the key, wherever the server's message is cut", async () => {
    for (let before = 270; before <= 300; before++) {
      const body = { error: { message: `${"x".repeat(before)}${KEY} is wrong` } };
      const error = await scripted({}, { status: 401, body })
        .evaluate()
        .catch((reason: unknown) => String(reason));
      expect(error).not.toContain(KEY.slice(0, 6));
    }
  });

  test("never repeats the key, even when the server does", async () => {
    const body = { error: { message: `Incorrect API key provided: ${KEY}` } };
    const error = await scripted({}, { status: 401, body })
      .evaluate()
      .catch((reason: unknown) => reason);
    expect(String(error)).toContain("[API key removed]");
    expect(JSON.stringify(error) + String(error) + (error as Error).stack).not.toContain(KEY);
  });

  test("does not blame a key that was never set", async () => {
    const server = { provider: "custom", baseUrl: "http://localhost:1234/v1", apiKey: undefined } as const;
    const error = await scripted(server, { status: 401, body: {} })
      .evaluate()
      .catch((reason: unknown) => reason);
    expect(String(error)).toContain("asks for an API key, but none is set");
    expect(String(error)).not.toContain("rejected");
  });

  test("tells invalid JSON from a reply that is not the API's", async () => {
    await expect(scripted({}, anthropicOk("Sure! Here you go")).evaluate()).rejects.toThrow(InvalidOutputError);
    await expect(scripted({}, { body: "<html>" }).evaluate()).rejects.toThrow("not JSON");
    await expect(scripted({}, { body: { hello: 1 } }).evaluate()).rejects.toThrow("unexpected format");
  });

  test("explains a server that cannot be reached", async () => {
    const fetch: HttpFetch = async () => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:11434") });
    };
    await expect(scripted({ provider: "ollama", fetch }).evaluate()).rejects.toThrow("ECONNREFUSED");
  });

  /** Answers only when the request is given up on. */
  const hangs: HttpFetch = (_, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    });

  test("times out, and names the setting that helps", async () => {
    await expect(scripted({ fetch: hangs, timeoutMs: 20 }).evaluate()).rejects.toThrow("semantic.timeoutSeconds");
  });

  test("stops when the caller cancels, during a request and during a wait", async () => {
    const stop = new AbortController();
    const running = scripted({ fetch: hangs }).evaluate(stop.signal);
    stop.abort(new Error("cancelled by the user"));
    await expect(running).rejects.toThrow("cancelled by the user");

    const during = new AbortController();
    const waiting = scripted({ sleep }, busy()).evaluate(during.signal);
    setTimeout(() => during.abort(new Error("cancelled while waiting")), 10);
    await expect(waiting).rejects.toThrow("cancelled while waiting");
  });
});
