import { z } from "zod";

import { PluginManager, PluginType } from "./plugins";

export const zBookmarkVectorDocument = z.object({
  id: z.string(),
  userId: z.string(),
  vectors: z.object({
    // Rich search profile (title, tags, note, domain, metadata, content
    // excerpt, ...). Used by semantic search and tag suggestions. Stored in
    // its own index, so slots can be updated independently. `undefined` leaves
    // the stored vector untouched, `null` removes it.
    search: z.array(z.number()).nullish(),
    // Lean `Title + Summary` (or `Title + Content excerpt`) text, used for
    // similar-article lookups. Stored in its own index. Same tri-state as
    // `search`.
    similar: z.array(z.number()).nullish(),
  }),
});

export type BookmarkVectorDocument = z.infer<typeof zBookmarkVectorDocument>;

// The two vectors stored per bookmark (see zBookmarkVectorDocument above).
export type BookmarkVectorSlot = "search" | "similar";

export type VectorFilterableAttributes = "userId" | "id";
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
  vector: number[];
  // Different filters are ANDed together
  filter?: VectorFilterQuery[];
  limit?: number;
  // Drop hits whose ranking score is below this threshold (0..1)
  rankingScoreThreshold?: number;
}

export interface VectorSimilarSearchOptions {
  id: string;
  // Different filters are ANDed together
  filter?: VectorFilterQuery[];
  limit?: number;
  // Number of hits to skip. Combined with `limit`, this allows paginating
  // through the ranked neighbours.
  offset?: number;
  // Drop hits whose ranking score is below this threshold (0..1)
  rankingScoreThreshold?: number;
  // Which representation to rank against. "similar" (the default) uses the
  // lean similar-articles vectors; "search" uses the rich search-profile
  // vectors — the same representation `search({vector})` ranks against, which
  // is what tag suggestions need.
  embedder?: BookmarkVectorSlot;
}

export interface VectorSearchResponse {
  hits: VectorSearchResult[];
  processingTimeMs: number;
}

export interface VectorStoreClient {
  /**
   * Add or update vectors in the vector store. Each slot is independent: an
   * omitted slot leaves the stored vector untouched, while `null` removes it.
   */
  addVectors(documents: BookmarkVectorDocument[]): Promise<void>;

  /**
   * Delete vectors by their IDs
   */
  deleteVectors(ids: string[]): Promise<void>;

  /**
   * Delete every vector belonging to the given user
   */
  deleteUserVectors(userId: string): Promise<void>;

  /**
   * Search for similar vectors. `options.vector` is expected to be an
   * embedding of the rich search profile (the "search"/"default" embedder).
   */
  search(options: VectorSearchOptions): Promise<VectorSearchResponse>;

  /**
   * Search for bookmarks similar to the passed bookmarkId. Uses the lean
   * similar-articles vectors unless `options.embedder` selects the rich search
   * profile.
   */
  findSimilar(
    options: VectorSimilarSearchOptions,
  ): Promise<VectorSearchResponse>;

  /**
   * Clear the vector store. Pass the slots to clear to rebuild only one of the
   * indexes; defaults to both.
   */
  clearIndex(slots?: BookmarkVectorSlot[]): Promise<void>;

  /**
   * Get the vector store health
   */
  getHealth(): Promise<boolean>;
}

export async function getVectorStoreClient(): Promise<VectorStoreClient | null> {
  return PluginManager.getClient(PluginType.VectorStore);
}
