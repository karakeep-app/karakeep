import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { OllamaInferenceClient, OpenAIInferenceClient } from "./inference";
import type { OpenAIInferenceConfig } from "./inference";

const capturedBodies: Record<string, unknown>[] = [];
const defaultResponse = {
  choices: [{ message: { content: "{}" }, finish_reason: "stop" }],
  usage: { total_tokens: 1 },
};
let nextResponse: unknown = defaultResponse;
const tagSchema = z.object({ tags: z.array(z.string()) });

// Hoisted so the mock factory below can reach it: what the transcription
// endpoint was asked, and what it should answer.
const audio = vi.hoisted(() => ({
  calls: [] as { body: Record<string, unknown>; opts: unknown }[],
  response: "hello world" as unknown,
}));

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
      audio: {
        transcriptions: {
          create: vi.fn(
            async (body: Record<string, unknown>, opts: unknown) => {
              audio.calls.push({ body, opts });
              return audio.response;
            },
          ),
        },
      },
    };
  });

  return {
    default: OpenAIMock,
    toFile: vi.fn(async (data: Uint8Array, name: string) => ({
      name,
      size: data.byteLength,
    })),
  };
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
    audioModel: "test-audio-model",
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

  it("passes the requested image detail through to the vision call", async () => {
    const client = new OpenAIInferenceClient(makeConfig("plain"));
    await client.inferFromImage("p", "image/jpeg", "AAAA", {
      schema: null,
      imageDetail: "high",
    });
    const body = capturedBodies[capturedBodies.length - 1] as {
      messages: { content: { image_url?: { detail: string } }[] }[];
    };
    const part = body.messages[0].content.find((c) => c.image_url);
    expect(part?.image_url?.detail).toBe("high");
  });

  it("defaults image detail to low", async () => {
    const client = new OpenAIInferenceClient(makeConfig("plain"));
    await client.inferFromImage("p", "image/jpeg", "AAAA", { schema: null });
    const body = capturedBodies[capturedBodies.length - 1] as {
      messages: { content: { image_url?: { detail: string } }[] }[];
    };
    expect(
      body.messages[0].content.find((c) => c.image_url)?.image_url?.detail,
    ).toBe("low");
  });
});

describe("OpenAIInferenceClient transcribeAudio", () => {
  beforeEach(() => {
    audio.calls.length = 0;
    audio.response = "hello world";
  });

  it("posts the audio as a named file with the audio model, text format and abort signal", async () => {
    const client = new OpenAIInferenceClient(makeConfig("json"));
    const controller = new AbortController();

    const text = await client.transcribeAudio(
      new Uint8Array([1, 2, 3]),
      "audio.mp3",
      { abortSignal: controller.signal },
    );

    expect(text).toBe("hello world");
    expect(audio.calls).toHaveLength(1);
    const { body, opts } = audio.calls[0];
    expect(body.model).toBe("test-audio-model");
    expect(body.response_format).toBe("text");
    expect(body.file).toEqual({ name: "audio.mp3", size: 3 });
    expect(opts).toEqual({ signal: controller.signal });
  });

  it("accepts the JSON object shape a gateway may answer with", async () => {
    audio.response = { text: "  from a gateway  " };
    const client = new OpenAIInferenceClient(makeConfig("json"));

    const text = await client.transcribeAudio(new Uint8Array([1]), "a.mp3");

    expect(text).toBe("from a gateway");
  });

  it("returns null for an empty transcript", async () => {
    audio.response = "   ";
    const client = new OpenAIInferenceClient(makeConfig("json"));

    const text = await client.transcribeAudio(new Uint8Array([1]), "a.mp3");

    expect(text).toBeNull();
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

function completionWith(
  message: { content: unknown; refusal?: string | null },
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

  const thinkingBlock = {
    type: "thinking",
    thinking: [{ type: "text", text: "internal reasoning" }],
  };

  it("extracts text chunks from array content and skips thinking blocks", async () => {
    nextResponse = completionWith(
      {
        content: [
          thinkingBlock,
          { type: "text", text: "Part one. " },
          { type: "text", text: "Part two." },
        ],
      },
      "stop",
    );
    const client = new OpenAIInferenceClient(makeConfig("plain"));

    const res = await client.inferFromText("summarize", { schema: null });

    expect(res.response).toBe("Part one. Part two.");
  });

  it("reports the output token limit when array content only has thinking blocks", async () => {
    nextResponse = completionWith({ content: [thinkingBlock] }, "length");
    const client = new OpenAIInferenceClient(makeConfig("plain"));

    await expect(
      client.inferFromText("summarize", { schema: null }),
    ).rejects.toThrow(/INFERENCE_MAX_OUTPUT_TOKENS/);
  });

  it("handles thinking-only array content with finish_reason stop", async () => {
    nextResponse = completionWith({ content: [thinkingBlock] }, "stop");
    const client = new OpenAIInferenceClient(makeConfig("plain"));

    const img = await client.inferFromImage("ocr", "image/png", "BASE64", {
      schema: null,
    });
    expect(img.response).toBe("");

    await expect(
      client.inferFromText("summarize", { schema: null }),
    ).rejects.toThrow(/no message content/);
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
