import { eq } from "drizzle-orm";
import { Ollama } from "ollama";
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";

import { db } from "@karakeep/db";
import { aiTaskAssignmentsTable } from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import { createCustomFetch } from "./customFetch";

export type InferenceTask =
  | "textTagging"
  | "imageTagging"
  | "summarization"
  | "embedding";

export interface InferenceResponse {
  response: string;
  totalTokens: number | undefined;
}

export interface EmbeddingResponse {
  embeddings: number[][];
  totalTokens: number | undefined;
  promptTokens: number | undefined;
}

function isNumberArray(value: unknown): value is number[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "number")
  );
}

function isNumberArray2D(value: unknown): value is number[][] {
  return Array.isArray(value) && value.every(isNumberArray);
}

// `EMBEDDING_DIMENSIONS` is a single global, not per task: an admin assigning
// the embedding task to a model with a different native dimensionality gets
// this thrown error on the first job, not a silently stored wrong-dimension
// vector. A per-task dimension override is a documented follow-up, not done
// here.
function validateEmbeddingDimensions(embeddings: number[][]): void {
  const expectedDimensions = serverConfig.embedding.dimensions;
  for (const [index, embedding] of embeddings.entries()) {
    if (embedding.length !== expectedDimensions) {
      throw new Error(
        `Got embedding response item ${index} with ${embedding.length} dimensions from inference provider; expected ${expectedDimensions} configured by EMBEDDING_DIMENSIONS`,
      );
    }
  }
}

function parseEmbeddingResponse(response: unknown): number[][] {
  if (!response || typeof response !== "object") {
    throw new Error(`Got invalid embedding response from inference provider`);
  }

  if ("data" in response && Array.isArray(response.data)) {
    const embeddings = response.data.map((item) => {
      if (
        item &&
        typeof item === "object" &&
        "embedding" in item &&
        isNumberArray(item.embedding)
      ) {
        return item.embedding;
      }
      throw new Error(
        `Got embedding response item without a numeric embedding array`,
      );
    });
    return embeddings;
  }

  if ("embeddings" in response && isNumberArray2D(response.embeddings)) {
    return response.embeddings;
  }

  if ("embedding" in response && isNumberArray(response.embedding)) {
    return [response.embedding];
  }

  const keys = Object.keys(response).join(", ");
  throw new Error(
    `Got embedding response with unsupported shape from inference provider. Keys: ${keys}`,
  );
}

function getNumericField(
  value: Record<string, unknown>,
  field: string,
): number | undefined {
  const raw = value[field];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
}

function parseEmbeddingUsage(response: unknown): {
  promptTokens: number | undefined;
  totalTokens: number | undefined;
} {
  if (!response || typeof response !== "object") {
    return { promptTokens: undefined, totalTokens: undefined };
  }

  const responseObj = response as Record<string, unknown>;
  const usage = responseObj.usage;
  if (usage && typeof usage === "object") {
    const usageObj = usage as Record<string, unknown>;
    return {
      promptTokens: getNumericField(usageObj, "prompt_tokens"),
      totalTokens: getNumericField(usageObj, "total_tokens"),
    };
  }

  const promptTokens =
    getNumericField(responseObj, "prompt_eval_count") ??
    getNumericField(responseObj, "prompt_tokens");
  const totalTokens =
    getNumericField(responseObj, "total_tokens") ??
    getNumericField(responseObj, "eval_count") ??
    promptTokens;

  return { promptTokens, totalTokens };
}

export interface InferenceOptions {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schema: z.ZodSchema<any> | null;
  abortSignal?: AbortSignal;
}

const defaultInferenceOptions: InferenceOptions = {
  schema: null,
};

export interface EmbeddingClient {
  generateEmbeddingFromText(inputs: string[]): Promise<EmbeddingResponse>;
}

export interface InferenceClient extends EmbeddingClient {
  inferFromText(
    prompt: string,
    opts: Partial<InferenceOptions>,
  ): Promise<InferenceResponse>;
  inferFromImage(
    prompt: string,
    contentType: string,
    image: string,
    opts: Partial<InferenceOptions>,
  ): Promise<InferenceResponse>;
}

const mapInferenceOutputSchema = <
  T,
  S extends typeof serverConfig.inference.outputSchema,
>(
  opts: Record<S, T>,
  type: S,
): T => {
  return opts[type];
};

const mapOpenAIResponseFormat = (
  schema: z.ZodSchema | null,
  outputSchema: typeof serverConfig.inference.outputSchema,
) => {
  if (schema === null) {
    return undefined;
  }

  return mapInferenceOutputSchema(
    {
      structured: zodResponseFormat(schema, "schema"),
      json: { type: "json_object" as const },
      plain: undefined,
    },
    outputSchema,
  );
};

export interface OpenAIInferenceConfig {
  apiKey: string;
  baseURL?: string;
  proxyUrl?: string;
  timeoutSec?: number;
  serviceTier?: typeof serverConfig.inference.openAIServiceTier;
  textModel: string;
  imageModel: string;
  contextLength: number;
  maxOutputTokens: number;
  useMaxCompletionTokens: boolean;
  reasoningEffort?: "none" | "minimal" | "low" | "medium" | "high" | "xhigh";
  // Separate from reasoningEffort: the image model is often a different model,
  // and non-reasoning models (e.g. gpt-4o-mini) reject the field.
  imageReasoningEffort?:
    | "none"
    | "minimal"
    | "low"
    | "medium"
    | "high"
    | "xhigh";
  outputSchema: "structured" | "json" | "plain";
}

interface OpenAIClientConnectionConfig {
  apiKey: string;
  baseURL?: string;
  proxyUrl?: string;
  timeoutSec?: number;
}

export interface OpenAIEmbeddingConfig extends OpenAIClientConnectionConfig {
  model: string;
}

const buildOpenAIClient = (config: OpenAIClientConnectionConfig) =>
  new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseURL,
    timeout:
      config.timeoutSec !== undefined ? config.timeoutSec * 1000 : undefined,
    defaultHeaders: {
      "X-Title": "Karakeep",
      "HTTP-Referer": "https://karakeep.app",
    },
    fetch: createCustomFetch(
      config.timeoutSec !== undefined
        ? config.timeoutSec * 1000
        : OpenAI.DEFAULT_TIMEOUT,
      config.proxyUrl,
    ),
  });

/**
 * Looks up the admin-configured provider for a task, straight from the DB on
 * every call. Measured at ~5us per lookup (see the AI providers plan's PR-0
 * spike), negligible next to a network inference call, so there's no cache or
 * refresh interval to keep in sync.
 */
async function resolveTaskAssignment(task: InferenceTask) {
  return db.query.aiTaskAssignmentsTable.findFirst({
    where: eq(aiTaskAssignmentsTable.task, task),
    with: { provider: true },
  });
}

function buildInferenceClientFromProvider(
  provider: {
    kind: "openai" | "ollama";
    baseUrl: string | null;
    apiKey: string | null;
  },
  model: string,
): InferenceClient {
  if (provider.kind === "ollama") {
    return new OllamaInferenceClient({
      baseUrl: provider.baseUrl ?? "",
      textModel: model,
      imageModel: model,
      // Also set for the embedding task's case: generateEmbeddingFromText
      // reads this field, not textModel/imageModel.
      embeddingModel: model,
      contextLength: serverConfig.inference.contextLength,
      maxOutputTokens: serverConfig.inference.maxOutputTokens,
      keepAlive: serverConfig.inference.ollamaKeepAlive,
      outputSchema: serverConfig.inference.outputSchema,
    });
  }
  // serviceTier/useMaxCompletionTokens/outputSchema/reasoningEffort are tuned in
  // packages/shared/config.ts for Karakeep's own env-configured default model
  // (some only kick in when the model name matches that default exactly). None
  // of that applies to an admin-assigned DB provider/model, which could be
  // anything, so use safe, broadly-compatible defaults here instead of
  // blindly forwarding the env-derived values: omit serviceTier and the
  // reasoning-effort fields (a non-reasoning model rejects them if present),
  // use the legacy `max_tokens` field (accepted by far more OpenAI-compatible
  // endpoints than `max_completion_tokens`), and assume structured output
  // support (Karakeep's own general baseline absent an env override).
  return new OpenAIInferenceClient({
    apiKey: provider.apiKey ?? "",
    baseURL: provider.baseUrl ?? undefined,
    proxyUrl: serverConfig.inference.openAIProxyUrl,
    timeoutSec: serverConfig.inference.openAITimeoutSec,
    serviceTier: undefined,
    textModel: model,
    imageModel: model,
    contextLength: serverConfig.inference.contextLength,
    maxOutputTokens: serverConfig.inference.maxOutputTokens,
    useMaxCompletionTokens: false,
    outputSchema: "structured",
    reasoningEffort: undefined,
    imageReasoningEffort: undefined,
  });
}

/**
 * Exactly today's env-var-only derivation, kept as its own function so both
 * factories can fall back to it without going through each other's
 * DB-backed task resolution.
 */
function buildFallbackInferenceClient(): InferenceClient | null {
  if (serverConfig.inference.openAIApiKey) {
    return OpenAIInferenceClient.fromConfig();
  }

  if (serverConfig.inference.ollamaBaseUrl) {
    return OllamaInferenceClient.fromConfig();
  }
  return null;
}

export class InferenceClientFactory {
  static async build(task: InferenceTask): Promise<InferenceClient | null> {
    const assignment = await resolveTaskAssignment(task);
    if (assignment) {
      return buildInferenceClientFromProvider(
        assignment.provider,
        assignment.model,
      );
    }

    // No admin-configured assignment for this task: fall back to exactly
    // today's env-var-only behavior.
    return buildFallbackInferenceClient();
  }
}

export class EmbeddingClientFactory {
  static async build(): Promise<EmbeddingClient | null> {
    const assignment = await resolveTaskAssignment("embedding");
    if (assignment) {
      if (assignment.provider.kind === "ollama") {
        return buildInferenceClientFromProvider(
          assignment.provider,
          assignment.model,
        );
      }
      if (!assignment.provider.apiKey) {
        logger.error(
          `AI provider "${assignment.provider.name}" assigned to the embedding task has no API key configured`,
        );
        return null;
      }
      return new OpenAIEmbeddingClient({
        apiKey: assignment.provider.apiKey,
        baseURL: assignment.provider.baseUrl ?? undefined,
        proxyUrl: serverConfig.inference.openAIProxyUrl,
        timeoutSec: serverConfig.inference.openAITimeoutSec,
        model: assignment.model,
      });
    }

    // No admin-configured assignment for the embedding task: fall back to
    // exactly today's env-var-only behavior.
    if (
      serverConfig.embedding.openAIApiKey ||
      serverConfig.embedding.openAIBaseUrl
    ) {
      const apiKey =
        serverConfig.embedding.openAIApiKey ??
        serverConfig.inference.openAIApiKey;
      if (!apiKey) {
        logger.error(
          "EMBEDDING_OPENAI_API_KEY or OPENAI_API_KEY must be set when using EMBEDDING_OPENAI_BASE_URL",
        );
        return null;
      }
      return new OpenAIEmbeddingClient({
        apiKey,
        baseURL:
          serverConfig.embedding.openAIBaseUrl ??
          serverConfig.inference.openAIBaseUrl,
        proxyUrl: serverConfig.inference.openAIProxyUrl,
        timeoutSec: serverConfig.inference.openAITimeoutSec,
        model: serverConfig.embedding.textModel,
      });
    }

    return buildFallbackInferenceClient();
  }
}

export class OpenAIEmbeddingClient implements EmbeddingClient {
  private openAI: OpenAI;
  private model: string;

  constructor(config: OpenAIEmbeddingConfig) {
    this.openAI = buildOpenAIClient(config);
    this.model = config.model;
  }

  async generateEmbeddingFromText(
    inputs: string[],
  ): Promise<EmbeddingResponse> {
    const embedResponse = await this.openAI.embeddings.create({
      model: this.model,
      input: inputs,
      encoding_format: "float",
      ...(serverConfig.embedding.textModelDimensionOverride !== undefined
        ? {
            dimensions: serverConfig.embedding.textModelDimensionOverride,
          }
        : {}),
    });
    const embeddings = parseEmbeddingResponse(embedResponse);
    validateEmbeddingDimensions(embeddings);
    const usage = parseEmbeddingUsage(embedResponse);
    return { embeddings, ...usage };
  }
}

function extractOpenAIMessageContent(
  chatCompletion: OpenAI.Chat.Completions.ChatCompletion,
  opts: { allowEmpty: boolean },
): string {
  const choice = chatCompletion.choices[0];
  if (!choice) {
    throw new Error(`Got no choices in the response from OpenAI`);
  }
  const content = choice.message.content;
  if (content) {
    return content;
  }
  if (choice.message.refusal) {
    throw new Error(`OpenAI refused the request: ${choice.message.refusal}`);
  }
  if (choice.finish_reason === "length") {
    throw new Error(
      `Got no message content from OpenAI: the model hit the output token limit (INFERENCE_MAX_OUTPUT_TOKENS) before producing an answer. If you're using a reasoning model, consider increasing INFERENCE_MAX_OUTPUT_TOKENS.`,
    );
  }
  if (opts.allowEmpty && choice.finish_reason === "stop") {
    return "";
  }
  throw new Error(
    `Got no message content from OpenAI (finish_reason: ${choice.finish_reason})`,
  );
}

export class OpenAIInferenceClient implements InferenceClient {
  openAI: OpenAI;
  private config: OpenAIInferenceConfig;

  constructor(config: OpenAIInferenceConfig) {
    this.config = config;

    this.openAI = buildOpenAIClient(config);
  }

  static fromConfig(): OpenAIInferenceClient {
    return new OpenAIInferenceClient({
      apiKey: serverConfig.inference.openAIApiKey!,
      baseURL: serverConfig.inference.openAIBaseUrl,
      proxyUrl: serverConfig.inference.openAIProxyUrl,
      timeoutSec: serverConfig.inference.openAITimeoutSec,
      serviceTier: serverConfig.inference.openAIServiceTier,
      textModel: serverConfig.inference.textModel,
      imageModel: serverConfig.inference.imageModel,
      contextLength: serverConfig.inference.contextLength,
      maxOutputTokens: serverConfig.inference.maxOutputTokens,
      useMaxCompletionTokens: serverConfig.inference.useMaxCompletionTokens,
      outputSchema: serverConfig.inference.outputSchema,
      reasoningEffort: serverConfig.inference.openAIReasoningEffort,
      imageReasoningEffort: serverConfig.inference.openAIImageReasoningEffort,
    });
  }

  async inferFromText(
    prompt: string,
    _opts: Partial<InferenceOptions>,
  ): Promise<InferenceResponse> {
    const optsWithDefaults: InferenceOptions = {
      ...defaultInferenceOptions,
      ..._opts,
    };
    const chatCompletion = await this.openAI.chat.completions.create(
      {
        messages: [{ role: "user", content: prompt }],
        model: this.config.textModel,
        ...(this.config.serviceTier
          ? { service_tier: this.config.serviceTier }
          : {}),
        ...(this.config.useMaxCompletionTokens
          ? { max_completion_tokens: this.config.maxOutputTokens }
          : { max_tokens: this.config.maxOutputTokens }),
        response_format: mapOpenAIResponseFormat(
          optsWithDefaults.schema,
          this.config.outputSchema,
        ),
        reasoning_effort: this.config.reasoningEffort,
      },
      {
        signal: optsWithDefaults.abortSignal,
      },
    );

    const response = extractOpenAIMessageContent(chatCompletion, {
      allowEmpty: false,
    });
    return { response, totalTokens: chatCompletion.usage?.total_tokens };
  }

  async inferFromImage(
    prompt: string,
    contentType: string,
    image: string,
    _opts: Partial<InferenceOptions>,
  ): Promise<InferenceResponse> {
    const optsWithDefaults: InferenceOptions = {
      ...defaultInferenceOptions,
      ..._opts,
    };
    const chatCompletion = await this.openAI.chat.completions.create(
      {
        model: this.config.imageModel,
        ...(this.config.serviceTier
          ? { service_tier: this.config.serviceTier }
          : {}),
        ...(this.config.useMaxCompletionTokens
          ? { max_completion_tokens: this.config.maxOutputTokens }
          : { max_tokens: this.config.maxOutputTokens }),
        response_format: mapOpenAIResponseFormat(
          optsWithDefaults.schema,
          this.config.outputSchema,
        ),
        reasoning_effort: this.config.imageReasoningEffort,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              {
                type: "image_url",
                image_url: {
                  url: `data:${contentType};base64,${image}`,
                  detail: "low",
                },
              },
            ],
          },
        ],
      },
      {
        signal: optsWithDefaults.abortSignal,
      },
    );

    // Free-form image prompts (e.g. OCR) can legitimately produce an empty
    // answer when there's nothing to extract, so don't treat that as an error.
    // Structured requests (e.g. tagging) always expect a JSON payload.
    const response = extractOpenAIMessageContent(chatCompletion, {
      allowEmpty: optsWithDefaults.schema === null,
    });
    return { response, totalTokens: chatCompletion.usage?.total_tokens };
  }

  async generateEmbeddingFromText(
    inputs: string[],
  ): Promise<EmbeddingResponse> {
    const model = serverConfig.embedding.textModel;
    const embedResponse = await this.openAI.embeddings.create({
      model: model,
      input: inputs,
      encoding_format: "float",
      ...(serverConfig.embedding.textModelDimensionOverride !== undefined
        ? {
            dimensions: serverConfig.embedding.textModelDimensionOverride,
          }
        : {}),
    });
    const embedding2D = parseEmbeddingResponse(embedResponse);
    validateEmbeddingDimensions(embedding2D);
    const usage = parseEmbeddingUsage(embedResponse);
    return { embeddings: embedding2D, ...usage };
  }
}

export interface OllamaInferenceConfig {
  baseUrl: string;
  textModel: string;
  imageModel: string;
  contextLength: number;
  maxOutputTokens: number;
  keepAlive?: string;
  outputSchema: "structured" | "json" | "plain";
  // Separate from textModel/imageModel: those serve inferFromText/inferFromImage,
  // which an admin can assign to a different provider/model than embeddings.
  // Undefined on the env-var-only `fromConfig()` path, where
  // EMBEDDING_TEXT_MODEL is read directly instead (see generateEmbeddingFromText).
  embeddingModel?: string;
}

export class OllamaInferenceClient implements InferenceClient {
  ollama: Ollama;
  private config: OllamaInferenceConfig;

  constructor(config: OllamaInferenceConfig) {
    this.config = config;
    this.ollama = new Ollama({
      host: config.baseUrl,
      fetch: createCustomFetch(serverConfig.inference.fetchTimeoutSec * 1000),
    });
  }

  static fromConfig(): OllamaInferenceClient {
    return new OllamaInferenceClient({
      baseUrl: serverConfig.inference.ollamaBaseUrl!,
      textModel: serverConfig.inference.textModel,
      imageModel: serverConfig.inference.imageModel,
      contextLength: serverConfig.inference.contextLength,
      maxOutputTokens: serverConfig.inference.maxOutputTokens,
      keepAlive: serverConfig.inference.ollamaKeepAlive,
      outputSchema: serverConfig.inference.outputSchema,
    });
  }

  async runModel(
    model: string,
    prompt: string,
    _opts: InferenceOptions,
    image?: string,
  ) {
    const optsWithDefaults: InferenceOptions = {
      ...defaultInferenceOptions,
      ..._opts,
    };

    // The request is only cancelled through `onabort` below, which never fires
    // for a signal that has already aborted (e.g. the job timed out before
    // getting here), so check it up front.
    optsWithDefaults.abortSignal?.throwIfAborted();

    let newAbortSignal = undefined;
    if (optsWithDefaults.abortSignal) {
      newAbortSignal = AbortSignal.any([optsWithDefaults.abortSignal]);
      newAbortSignal.onabort = () => {
        this.ollama.abort();
      };
    }
    const chatCompletion = await this.ollama.generate({
      model: model,
      format: mapInferenceOutputSchema(
        {
          // Use Zod 4's native JSON Schema emitter for Ollama structured output.
          structured: optsWithDefaults.schema
            ? z.toJSONSchema(optsWithDefaults.schema)
            : undefined,
          json: "json",
          plain: undefined,
        },
        this.config.outputSchema,
      ),
      stream: true,
      keep_alive: this.config.keepAlive,
      options: {
        num_ctx: this.config.contextLength,
        num_predict: this.config.maxOutputTokens,
      },
      prompt: prompt,
      images: image ? [image] : undefined,
    });

    let totalTokens = 0;
    let response = "";
    try {
      for await (const part of chatCompletion) {
        response += part.response;
        if (!isNaN(part.eval_count)) {
          totalTokens += part.eval_count;
        }
        if (!isNaN(part.prompt_eval_count)) {
          totalTokens += part.prompt_eval_count;
        }
      }
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        throw e;
      }
      // There seem to be some bug in ollama where you can get some successful response, but still throw an error.
      // Using stream + accumulating the response so far is a workaround.
      // https://github.com/ollama/ollama-js/issues/72
      totalTokens = NaN;
      logger.warn(
        `Got an exception from ollama, will still attempt to deserialize the response we got so far: ${e}`,
      );
    } finally {
      if (newAbortSignal) {
        newAbortSignal.onabort = null;
      }
    }

    return { response, totalTokens };
  }

  async inferFromText(
    prompt: string,
    _opts: Partial<InferenceOptions>,
  ): Promise<InferenceResponse> {
    const optsWithDefaults: InferenceOptions = {
      ...defaultInferenceOptions,
      ..._opts,
    };
    return await this.runModel(
      this.config.textModel,
      prompt,
      optsWithDefaults,
      undefined,
    );
  }

  async inferFromImage(
    prompt: string,
    _contentType: string,
    image: string,
    _opts: Partial<InferenceOptions>,
  ): Promise<InferenceResponse> {
    const optsWithDefaults: InferenceOptions = {
      ...defaultInferenceOptions,
      ..._opts,
    };
    return await this.runModel(
      this.config.imageModel,
      prompt,
      optsWithDefaults,
      image,
    );
  }

  async generateEmbeddingFromText(
    inputs: string[],
  ): Promise<EmbeddingResponse> {
    const embedding = await this.ollama.embed({
      model: this.config.embeddingModel ?? serverConfig.embedding.textModel,
      input: inputs,
      // Truncate the input to fit into the model's max token limit,
      // in the future we want to add a way to split the input into multiple parts.
      truncate: true,
    });
    validateEmbeddingDimensions(embedding.embeddings);
    const usage = parseEmbeddingUsage(embedding);
    return { embeddings: embedding.embeddings, ...usage };
  }
}
