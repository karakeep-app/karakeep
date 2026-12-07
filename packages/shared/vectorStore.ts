import { z } from "zod";

import { PluginManager, PluginType } from "./plugins";

export const zBookmarkVectorDocument = z.object({
  id: z.string(),
  userId: z.string(),
  vector: z.array(z.number()),
});

export type BookmarkVectorDocument = z.infer<typeof zBookmarkVectorDocument>;

export type VectorFilterableAttributes = "id";
export type VectorFilterQuery =
  | {
      type: "eq";
      field: VectorFilterableAttributes;
      value: string;
    }
  | {
      type: "in";
      field: VectorFilterableAttributes;
      values: string[];
    };

export interface VectorSearchResult {
  id: string;
  score: number;
}

export interface VectorSearchOptions {
  // Searches are always scoped to one user's vectors.
  userId: string;
  vector: number[];
  // Different filters are ANDed together
  filter?: VectorFilterQuery[];
  limit?: number;
  // Drop hits whose ranking score is below this threshold (0..1)
  rankingScoreThreshold?: number;
}

export interface VectorSimilarSearchOptions {
  userId: string;
  id: string;
  // Different filters are ANDed together
  filter?: VectorFilterQuery[];
  limit?: number;
  // Skip this many eligible hits before returning results.
  offset?: number;
  // Drop hits whose ranking score is below this threshold (0..1). Omitted
  // leaves the vector store's own default in place.
  rankingScoreThreshold?: number;
}

export interface VectorSearchResponse {
  hits: VectorSearchResult[];
  processingTimeMs: number;
  // Whether the store has more hits past the returned window. Callers cannot
  // infer this from a short page when a relevance threshold is applied, since
  // filtered-out hits still consume the window.
  hasMore?: boolean;
}

export interface DeleteVectorsOptions {
  /**
   * The owner of the vectors. Vector stores that partition data per user
   * need it to route the delete. It's optional because delete jobs enqueued
   * before it was added don't carry it.
   */
  userId?: string;
}

/**
 * Thrown by `addVectors` when the store's outcome is unknown: the write may or
 * may not have landed (e.g. the submission or the completion wait failed after
 * the store accepted the request). Callers must not assume nothing was stored.
 */
export class UncertainVectorWriteError extends Error {
  readonly writeOutcomeUnknown = true as const;
  // Declared here rather than passed to `Error`'s options, which older lib
  // targets don't have.
  readonly cause?: unknown;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = "UncertainVectorWriteError";
    this.cause = options?.cause;
  }
}

/**
 * Whether a failed write may still have reached the store. Structural, so it
 * also recognises the batching queues' own error type across package
 * boundaries.
 */
export function isUncertainVectorWriteError(e: unknown): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { writeOutcomeUnknown?: unknown }).writeOutcomeUnknown === true
  );
}

export interface VectorStoreClient {
  /**
   * Add or update vectors in the vector store.
   *
   * Rejects with `UncertainVectorWriteError` when the store may have applied
   * the write anyway; any other rejection means nothing was stored.
   */
  addVectors(documents: BookmarkVectorDocument[]): Promise<void>;

  /**
   * Delete vectors by their IDs
   */
  deleteVectors(ids: string[], options?: DeleteVectorsOptions): Promise<void>;

  /**
   * Delete every vector belonging to the given user
   */
  deleteUserVectors(userId: string): Promise<void>;

  /**
   * Search for similar vectors
   */
  search(options: VectorSearchOptions): Promise<VectorSearchResponse>;

  /**
   * Search for bookmarks similar to the passed bookmarkId
   */
  findSimilar(
    options: VectorSimilarSearchOptions,
  ): Promise<VectorSearchResponse>;

  /**
   * Clear all vectors from the index
   */
  clearIndex(): Promise<void>;

  /**
   * Get the vector store health
   */
  getHealth(): Promise<boolean>;
}

export async function getVectorStoreClient(): Promise<VectorStoreClient | null> {
  return PluginManager.getClient(PluginType.VectorStore);
}
