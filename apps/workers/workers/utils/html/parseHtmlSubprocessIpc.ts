import { z } from "zod";

import {
  zReaderViewReasonSchema,
  zReaderViewStatusSchema,
} from "@karakeep/shared/types/bookmarks";

export const parseSubprocessInputSchema = z.object({
  // Path to a temp file containing the HTML to parse. The parent process
  // owns this file and deletes it once the subprocess exits.
  htmlPath: z.string(),
  // Optional path where the subprocess streams restored readable HTML so
  // large inlined-image articles don't have to be materialized as JSON over
  // stdout.
  readableContentPath: z.string().optional(),
  url: z.string(),
  jobId: z.string(),
  // When true, only run metadata extraction and skip the (expensive)
  // readable-content extraction. `readableContent` will be null.
  metadataOnly: z.boolean().optional(),
});

export const parseSubprocessMetadataSchema = z.looseObject({
  title: z.string().nullish(),
  description: z.string().nullish(),
  image: z.string().nullish(),
  logo: z.string().nullish(),
  author: z.string().nullish(),
  publisher: z.string().nullish(),
  datePublished: z.string().nullish(),
  dateModified: z.string().nullish(),
  // Fields known to have no value, rather than not found (see MetadataRule).
  absent: z.array(z.string()).optional(),
});

export const parseSubprocessOutputSchema = z.object({
  metadata: parseSubprocessMetadataSchema,
  readableContent: z.object({ content: z.string() }).nullable(),
  contentProvidedByAdapter: z.boolean().optional(),
  // The content is an adapter's stand-in (see SiteAdapter.provideFallbackContent)
  // rather than recovered content. `contentProvidedByAdapter` then says whether
  // the adapter read the page.
  contentIsFallback: z.boolean().optional(),
  readerViewAssessment: z
    .object({
      status: zReaderViewStatusSchema,
      score: z.number().int().min(0).max(100),
      reasons: z.array(zReaderViewReasonSchema),
      classifierVersion: z.number().int().positive(),
    })
    .nullable(),
});

export const parseSubprocessIpcOutputSchema =
  parseSubprocessOutputSchema.extend({
    // When true, the restored readable HTML was streamed to
    // `readableContentPath` instead of being serialized inline on stdout.
    readableContentInFile: z.boolean().optional(),
  });

export const parseSubprocessErrorSchema = z.object({
  error: z.string(),
  stack: z.string().optional(),
});

export type ParseSubprocessInput = z.infer<typeof parseSubprocessInputSchema>;
export type ParseSubprocessOutput = z.infer<typeof parseSubprocessOutputSchema>;
export type ParseSubprocessError = z.infer<typeof parseSubprocessErrorSchema>;
