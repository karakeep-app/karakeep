import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { OllamaInferenceClient, OpenAIInferenceClient } from "./inference";
import type { OpenAIInferenceConfig } from "./inference";

const capturedBodies: Record<string, unknown>[] = [];
const capturedEmbeddingBodies: Record<string, unknown>[] = [];
const defaultResponse = {
  choices: [{ message: { content: "{}" }, finish_reason: "stop" }],
  usage: { total_tokens: 1 },
};
let nextResponse: unknown = defaultResponse;
const tagSchema = z.object({ tags: z.array(z.string()) });

vi.mock("openai", () => {
  const OpenAIMock = vi.fn().mockImplementation(function () {
    return {
      chat: {
        completions: {
          create: vi.fn(async (body: Record<string, unknown>) => {
            capturedBodies.push(body);
            return nextResponse;
          }),
        },
      },
      embeddings: {
        create: vi.fn(async (body: Record<string, unknown>) => {
          capturedEmbeddingBodies.push(body);
          return {
            data: [{ embedding: Array.from({ length: 1536 }, () => 0.1) }],
            usage: { prompt_tokens: 1, total_tokens: 2 },
          };
        }),
      },
    };
  });

  return { default: OpenAIMock };
});

const ollamaMocks = vi.hoisted(() => ({
  generate: vi.fn(),
  abort: vi.fn(),
}));

vi.mock("ollama", () => ({
  Ollama: vi.fn().mockImplementation(function () {
    return { generate: ollamaMocks.generate, abort: ollamaMocks.abort };
  }),
}));

vi.mock("openai/helpers/zod", () => ({
  zodResponseFormat: (schema: unknown, name: string) => ({
    type: "json_schema",
    json_schema: { name, schema },
  }),
}));

function makeConfig(
  outputSchema: OpenAIInferenceConfig["outputSchema"],
): OpenAIInferenceConfig {
  return {
    apiKey: "test-key",
    textModel: "test-text-model",
    imageModel: "test-image-model",
    contextLength: 2048,
    maxOutputTokens: 1024,
    useMaxCompletionTokens: false,
    outputSchema,
  };
}

describe("OpenAIInferenceClient response_format", () => {
  beforeEach(() => {
    capturedBodies.length = 0;
  });

  it("omits response_format for schema-less text inference in json mode", async () => {
    const client = new OpenAIInferenceClient(makeConfig("json"));

    await client.inferFromText("summarize this text", { schema: null });

    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0].response_format).toBeUndefined();
  });

  it("keeps json_object for schema-backed text inference in json mode", async () => {
    const client = new OpenAIInferenceClient(makeConfig("json"));

    await client.inferFromText("infer tags as json", { schema: tagSchema });

    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0].response_format).toEqual({ type: "json_object" });
  });

  it("omits response_format for schema-less image inference in json mode", async () => {
    const client = new OpenAIInferenceClient(makeConfig("json"));

    await client.inferFromImage("describe this image", "image/png", "BASE64", {
      schema: null,
    });

    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0].response_format).toBeUndefined();
  });

  it("keeps structured response_format for schema-backed text inference in structured mode", async () => {
    const client = new OpenAIInferenceClient(makeConfig("structured"));

    await client.inferFromText("infer tags", { schema: tagSchema });

    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0].response_format).toMatchObject({
      type: "json_schema",
      json_schema: { name: "schema" },
    });
  });
});

describe("OpenAIInferenceClient reasoning_effort", () => {
  beforeEach(() => {
    capturedBodies.length = 0;
  });

  it("sends reasoningEffort for text inference", async () => {
    const client = new OpenAIInferenceClient({
      ...makeConfig("structured"),
      reasoningEffort: "none",
    });

    await client.inferFromText("infer tags", { schema: tagSchema });

    expect(capturedBodies[0].reasoning_effort).toBe("none");
  });

  it("sends imageReasoningEffort for image inference", async () => {
    const client = new OpenAIInferenceClient({
      ...makeConfig("structured"),
      reasoningEffort: "none",
      imageReasoningEffort: "high",
    });

    await client.inferFromImage("tag this image", "image/png", "BASE64", {
      schema: tagSchema,
    });

    expect(capturedBodies[0].reasoning_effort).toBe("high");
  });

  it("doesn't apply the text reasoningEffort to image inference", async () => {
    const client = new OpenAIInferenceClient({
      ...makeConfig("structured"),
      reasoningEffort: "high",
    });

    await client.inferFromImage("tag this image", "image/png", "BASE64", {
      schema: tagSchema,
    });

    expect(capturedBodies[0].reasoning_effort).toBeUndefined();
  });
});

describe("OpenAIInferenceClient extraBody", () => {
  beforeEach(() => {
    capturedBodies.length = 0;
    capturedEmbeddingBodies.length = 0;
    nextResponse = defaultResponse;
  });

  it("includes extraBody fields on text and image completion requests", async () => {
    const client = new OpenAIInferenceClient({
      ...makeConfig("structured"),
      extraBody: {
        thinking: { type: "disabled" },
        custom_flag: true,
      },
    });

    await client.inferFromText("infer tags", { schema: tagSchema });
    await client.inferFromImage("tag image", "image/png", "BASE64", {
      schema: tagSchema,
    });

    expect(capturedBodies).toHaveLength(2);
    expect(capturedBodies[0].thinking).toEqual({ type: "disabled" });
    expect(capturedBodies[0].custom_flag).toBe(true);
    expect(capturedBodies[1].thinking).toEqual({ type: "disabled" });
    expect(capturedBodies[1].custom_flag).toBe(true);
  });

  it("prevents extraBody from overriding Karakeep-controlled fields including unset serviceTier and stream", async () => {
    const client = new OpenAIInferenceClient({
      ...makeConfig("structured"),
      reasoningEffort: "low",
      extraBody: {
        model: "evil-model",
        messages: [{ role: "user", content: "hijacked" }],
        max_tokens: 1,
        max_completion_tokens: 1,
        response_format: { type: "text" },
        service_tier: "flex",
        reasoning_effort: "high",
        stream: true,
        thinking: { type: "disabled" },
      },
    });

    await client.inferFromText("infer tags", { schema: tagSchema });

    expect(capturedBodies).toHaveLength(1);
    const body = capturedBodies[0];
    expect(body.model).toBe("test-text-model");
    expect(body.messages).toEqual([{ role: "user", content: "infer tags" }]);
    expect(body.max_tokens).toBe(1024);
    expect(body.max_completion_tokens).toBeUndefined();
    expect(body.response_format).toMatchObject({ type: "json_schema" });
    expect(body.service_tier).toBeUndefined();
    expect(body.reasoning_effort).toBe("low");
    expect(body.stream).toBeUndefined();
    expect(body.thinking).toEqual({ type: "disabled" });
  });

  it("preserves max_completion_tokens over extraBody when useMaxCompletionTokens is true", async () => {
    const client = new OpenAIInferenceClient({
      ...makeConfig("structured"),
      useMaxCompletionTokens: true,
      extraBody: {
        max_completion_tokens: 1,
        max_tokens: 1,
        thinking: { type: "disabled" },
      },
    });

    await client.inferFromText("infer tags", { schema: tagSchema });

    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0].max_completion_tokens).toBe(1024);
    expect(capturedBodies[0].max_tokens).toBeUndefined();
    expect(capturedBodies[0].thinking).toEqual({ type: "disabled" });
  });

  it("rejects dangerous prototype keys when extraBody is supplied programmatically", async () => {
    const client = new OpenAIInferenceClient({
      ...makeConfig("structured"),
      extraBody: JSON.parse('{"__proto__":{"polluted":true}}') as Record<
        string,
        unknown
      >,
    });

    await expect(
      client.inferFromText("infer tags", { schema: tagSchema }),
    ).rejects.toThrow(/cannot contain key "__proto__"/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("does not forward extraBody to generateEmbeddingFromText", async () => {
    const client = new OpenAIInferenceClient({
      ...makeConfig("structured"),
      extraBody: {
        thinking: { type: "disabled" },
      },
    });

    await client.generateEmbeddingFromText(["hello world"]);

    expect(capturedEmbeddingBodies).toHaveLength(1);
    expect(capturedEmbeddingBodies[0]).not.toHaveProperty("thinking");
  });
});

function completionWith(
  message: { content: string | null; refusal?: string | null },
  finishReason: string,
) {
  return {
    choices: [{ message, finish_reason: finishReason }],
    usage: { total_tokens: 1 },
  };
}

describe("OpenAIInferenceClient response handling", () => {
  beforeEach(() => {
    capturedBodies.length = 0;
    nextResponse = defaultResponse;
  });

  it("returns an empty string for image inference that legitimately produced no text", async () => {
    nextResponse = completionWith({ content: "" }, "stop");
    const client = new OpenAIInferenceClient(makeConfig("plain"));

    const res = await client.inferFromImage("ocr", "image/png", "BASE64", {
      schema: null,
    });

    expect(res.response).toBe("");
  });

  it("still throws on empty schema-backed image inference", async () => {
    nextResponse = completionWith({ content: "" }, "stop");
    const client = new OpenAIInferenceClient(makeConfig("json"));

    await expect(
      client.inferFromImage("tag this image", "image/png", "BASE64", {
        schema: tagSchema,
      }),
    ).rejects.toThrow(/no message content/);
  });

  it("still throws on empty text inference", async () => {
    nextResponse = completionWith({ content: "" }, "stop");
    const client = new OpenAIInferenceClient(makeConfig("plain"));

    await expect(
      client.inferFromText("summarize", { schema: null }),
    ).rejects.toThrow(/no message content/);
  });

  it("explains when the output token limit was hit", async () => {
    nextResponse = completionWith({ content: null }, "length");
    const client = new OpenAIInferenceClient(makeConfig("plain"));

    await expect(
      client.inferFromImage("ocr", "image/png", "BASE64", { schema: null }),
    ).rejects.toThrow(/INFERENCE_MAX_OUTPUT_TOKENS/);
  });

  it("surfaces refusals", async () => {
    nextResponse = completionWith(
      { content: null, refusal: "I can't help with that" },
      "stop",
    );
    const client = new OpenAIInferenceClient(makeConfig("plain"));

    await expect(
      client.inferFromImage("ocr", "image/png", "BASE64", { schema: null }),
    ).rejects.toThrow(/refused the request: I can't help with that/);
  });
});

describe("OllamaInferenceClient abort handling", () => {
  const makeClient = () =>
    new OllamaInferenceClient({
      baseUrl: "http://ollama.test",
      textModel: "test-text-model",
      imageModel: "test-image-model",
      contextLength: 2048,
      maxOutputTokens: 1024,
      outputSchema: "plain",
    });

  beforeEach(() => {
    vi.clearAllMocks();
    ollamaMocks.generate.mockImplementation(async () =>
      (async function* () {
        yield { response: "some text", eval_count: 2, prompt_eval_count: 3 };
      })(),
    );
  });

  it("doesn't start a request when the signal has already aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("Job timed out"));

    await expect(
      makeClient().inferFromImage("prompt", "image/png", "aGVsbG8=", {
        abortSignal: controller.signal,
      }),
    ).rejects.toThrow("Job timed out");
    expect(ollamaMocks.generate).not.toHaveBeenCalled();
  });

  it("aborts the in-flight request when the signal fires", async () => {
    const controller = new AbortController();
    ollamaMocks.generate.mockImplementation(async () => {
      controller.abort(new Error("Job timed out"));
      return (async function* () {
        yield { response: "partial" };
      })();
    });

    await makeClient().inferFromText("prompt", {
      abortSignal: controller.signal,
    });
    expect(ollamaMocks.abort).toHaveBeenCalledOnce();
  });

  it("runs normally with a live signal", async () => {
    await expect(
      makeClient().inferFromText("prompt", {
        abortSignal: new AbortController().signal,
      }),
    ).resolves.toEqual({ response: "some text", totalTokens: 5 });
    expect(ollamaMocks.generate).toHaveBeenCalledOnce();
    expect(ollamaMocks.abort).not.toHaveBeenCalled();
  });
});
