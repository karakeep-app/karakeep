import { beforeEach, describe, expect, it, vi } from "vitest";

import { getInMemoryDB } from "@karakeep/db/drizzle";
import { aiProvidersTable, aiTaskAssignmentsTable } from "@karakeep/db/schema";

// Separate from inference.test.ts (which must stay unmodified as proof that
// env-var-only behavior is untouched): this file covers the DB-backed task
// assignment path added on top of it.

const capturedBodies: Record<string, unknown>[] = [];
const defaultResponse = {
  choices: [{ message: { content: "{}" }, finish_reason: "stop" }],
  usage: { total_tokens: 1 },
};

vi.mock("openai", () => {
  const OpenAIMock = vi.fn().mockImplementation(function () {
    return {
      chat: {
        completions: {
          create: vi.fn(async (body: Record<string, unknown>) => {
            capturedBodies.push(body);
            return defaultResponse;
          }),
        },
      },
      embeddings: {
        create: vi.fn(async (body: Record<string, unknown>) => {
          capturedBodies.push(body);
          return { data: [{ embedding: [0.1, 0.2] }], usage: {} };
        }),
      },
    };
  });

  return { default: OpenAIMock };
});

vi.mock("openai/helpers/zod", () => ({
  zodResponseFormat: (schema: unknown, name: string) => ({
    type: "json_schema",
    json_schema: { name, schema },
  }),
}));

const ollamaMocks = vi.hoisted(() => ({
  generate: vi.fn(),
  abort: vi.fn(),
  embed: vi.fn(),
}));

vi.mock("ollama", () => ({
  Ollama: vi.fn().mockImplementation(function () {
    return {
      generate: ollamaMocks.generate,
      abort: ollamaMocks.abort,
      embed: ollamaMocks.embed,
    };
  }),
}));

const testDb = getInMemoryDB(true);

vi.mock("@karakeep/db", async (orig) => {
  const mod = await orig<typeof import("@karakeep/db")>();
  return { ...mod, db: testDb };
});

// A deterministic stand-in for env-derived config, independent of whatever
// is (or isn't) actually set in the ambient process env running this test.
vi.mock("@karakeep/shared/config", async (orig) => {
  const mod = await orig<typeof import("@karakeep/shared/config")>();
  return {
    ...mod,
    default: {
      ...mod.default,
      inference: {
        ...mod.default.inference,
        openAIApiKey: undefined,
        ollamaBaseUrl: undefined,
        // Would break a non-reasoning model if ever forwarded to a
        // DB-assigned provider: the DB-assignment path must not do that.
        openAIReasoningEffort: "low",
        openAIImageReasoningEffort: "low",
        openAIServiceTier: "scale",
        useMaxCompletionTokens: true,
        outputSchema: "plain",
      },
      embedding: {
        ...mod.default.embedding,
        openAIApiKey: undefined,
        openAIBaseUrl: undefined,
        textModel: "env-embedding-model",
        // Matches the 2-element embedding vectors the mocks below return.
        dimensions: 2,
      },
    },
  };
});

const { InferenceClientFactory, EmbeddingClientFactory } =
  await import("./inference");

describe("InferenceClientFactory / EmbeddingClientFactory DB task assignment", () => {
  beforeEach(async () => {
    capturedBodies.length = 0;
    ollamaMocks.generate.mockReset();
    ollamaMocks.generate.mockImplementation(async () =>
      (async function* () {
        yield { response: "{}", eval_count: 1, prompt_eval_count: 1 };
      })(),
    );
    await testDb.delete(aiTaskAssignmentsTable);
    await testDb.delete(aiProvidersTable);
  });

  it("resolves a DB-assigned provider, without forwarding env-derived per-model options it may not support", async () => {
    const [provider] = await testDb
      .insert(aiProvidersTable)
      .values({
        name: "Custom OpenAI-compatible",
        kind: "openai",
        baseUrl: "https://custom.example.com/v1",
        apiKey: "db-assigned-key",
      })
      .returning();
    await testDb.insert(aiTaskAssignmentsTable).values({
      task: "textTagging",
      providerId: provider.id,
      model: "gpt-4o-mini",
    });

    const client = await InferenceClientFactory.build("textTagging");
    expect(client).not.toBeNull();
    await client!.inferFromText("infer tags", { schema: null });

    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0].model).toBe("gpt-4o-mini");
    expect(capturedBodies[0].reasoning_effort).toBeUndefined();
    expect(capturedBodies[0].service_tier).toBeUndefined();
    expect(capturedBodies[0].max_tokens).toBeDefined();
    expect(capturedBodies[0].max_completion_tokens).toBeUndefined();
  });

  it("falls back to exactly the env-var-only client when no assignment exists for the task", async () => {
    // Env mock above has no openAIApiKey/ollamaBaseUrl, matching an instance
    // with nothing configured at all: the old behavior is "no client".
    const client = await InferenceClientFactory.build("summarization");
    expect(client).toBeNull();
  });

  it("doesn't let an assignment on one task affect a different, unassigned task", async () => {
    const [provider] = await testDb
      .insert(aiProvidersTable)
      .values({ name: "Img provider", kind: "openai", apiKey: "key" })
      .returning();
    await testDb.insert(aiTaskAssignmentsTable).values({
      task: "imageTagging",
      providerId: provider.id,
      model: "some-vision-model",
    });

    expect(await InferenceClientFactory.build("textTagging")).toBeNull();
    expect(await InferenceClientFactory.build("imageTagging")).not.toBeNull();
  });

  it("uses the DB-assigned model for embeddings (openai), not the global default", async () => {
    const [provider] = await testDb
      .insert(aiProvidersTable)
      .values({ name: "Embed provider", kind: "openai", apiKey: "embed-key" })
      .returning();
    await testDb.insert(aiTaskAssignmentsTable).values({
      task: "embedding",
      providerId: provider.id,
      model: "my-custom-embed-model",
    });

    const client = await EmbeddingClientFactory.build();
    expect(client).not.toBeNull();
    await client!.generateEmbeddingFromText(["hello"]);

    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0].model).toBe("my-custom-embed-model");
  });

  it("uses the DB-assigned model for embeddings (ollama), not the global default", async () => {
    const [provider] = await testDb
      .insert(aiProvidersTable)
      .values({
        name: "Ollama embed provider",
        kind: "ollama",
        baseUrl: "http://ollama.test",
      })
      .returning();
    await testDb.insert(aiTaskAssignmentsTable).values({
      task: "embedding",
      providerId: provider.id,
      model: "ollama-custom-embed-model",
    });

    ollamaMocks.embed.mockImplementation(
      async (body: Record<string, unknown>) => {
        capturedBodies.push(body);
        return { embeddings: [[0.1, 0.2]] };
      },
    );

    const client = await EmbeddingClientFactory.build();
    expect(client).not.toBeNull();
    await client!.generateEmbeddingFromText(["hello"]);

    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0].model).toBe("ollama-custom-embed-model");
  });

  it("falls back to exactly the env-var-only embedding client when no assignment exists", async () => {
    const client = await EmbeddingClientFactory.build();
    expect(client).toBeNull();
  });
});
