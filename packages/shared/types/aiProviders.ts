import { z } from "zod";

const MAX_PROVIDER_NAME_LENGTH = 100;
const MAX_BASE_URL_LENGTH = 500;
const MAX_API_KEY_LENGTH = 500;
const MAX_MODEL_LENGTH = 200;

export const zAiProviderKindSchema = z.enum(["openai", "ollama"]);
export type ZAiProviderKind = z.infer<typeof zAiProviderKindSchema>;

export const zAiTaskSchema = z.enum([
  "textTagging",
  "imageTagging",
  "summarization",
  "embedding",
]);
export type ZAiTask = z.infer<typeof zAiTaskSchema>;

export const zAiProviderSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: zAiProviderKindSchema,
  baseUrl: z.string().nullable(),
  hasApiKey: z.boolean(),
  createdAt: z.date(),
});
export type ZAiProvider = z.infer<typeof zAiProviderSchema>;

// A blank "Base URL" form field submits as "", which a plain `.url()` check
// would reject. Accepting the empty string here keeps the schema's input and
// output types identical (unlike `z.preprocess`), which react-hook-form's
// resolver typing needs; callers still treat "" the same as "not set".
const zBaseUrlSchema = z.union([
  z.literal(""),
  z.string().max(MAX_BASE_URL_LENGTH).url(),
]);

export const zNewAiProviderSchema = z.object({
  name: z.string().min(1).max(MAX_PROVIDER_NAME_LENGTH),
  kind: zAiProviderKindSchema,
  baseUrl: zBaseUrlSchema.optional(),
  apiKey: z.string().max(MAX_API_KEY_LENGTH).optional(),
});

export const zUpdateAiProviderSchema = z.object({
  providerId: z.string(),
  name: z.string().min(1).max(MAX_PROVIDER_NAME_LENGTH).optional(),
  baseUrl: zBaseUrlSchema.nullish(),
  // Omitted: keep the existing key. Empty string: clear it. Non-empty: replace it.
  apiKey: z.string().max(MAX_API_KEY_LENGTH).optional(),
});

export const zAiTaskAssignmentSchema = z.object({
  task: zAiTaskSchema,
  providerId: z.string(),
  providerName: z.string(),
  model: z.string(),
});
export type ZAiTaskAssignment = z.infer<typeof zAiTaskAssignmentSchema>;

export const zSetAiTaskAssignmentSchema = z.object({
  task: zAiTaskSchema,
  providerId: z.string(),
  model: z.string().min(1).max(MAX_MODEL_LENGTH),
});
