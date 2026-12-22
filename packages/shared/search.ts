import { z } from "zod";

import { PluginManager, PluginType } from "./plugins";

export const zBookmarkSearchDocument = z.object({
  id: z.string(),
  userId: z.string(),
  url: z.string().nullish(),
  title: z.string().nullish(),
  linkTitle: z.string().nullish(),
  description: z.string().nullish(),
  content: z.string().nullish(),
  metadata: z.string().nullish(),
  fileName: z.string().nullish(),
  createdAt: z.string().nullish(),
  note: z.string().nullish(),
  summary: z.string().nullish(),
  tags: z.array(z.string()).default([]),
  publisher: z.string().nullish(),
  author: z.string().nullish(),
  datePublished: z.date().nullish(),
  dateModified: z.date().nullish(),
});

export type BookmarkSearchDocument = z.infer<typeof zBookmarkSearchDocument>;

export type SortOrder = "asc" | "desc";
export type SortableAttributes = "createdAt";

export type FilterableAttributes = "id";
export type FilterQuery =
  | {
      type: "eq";
      field: FilterableAttributes;
      value: string;
    }
  | {
      type: "in";
      field: FilterableAttributes;
      values: string[];
    };

export interface SearchResult {
  id: string;
  // How well the document matches the query (higher is better). Only
  // comparable within one response.
  score?: number;
}

export interface SearchOptions {
  // Searches are always scoped to one user's bookmarks.
  userId: string;
  query: string;
  // Diffeernt filters are ANDed together
  filter?: FilterQuery[];
  limit?: number;
  offset?: number;
  // Rank matches before pagination, using sort to break ties.
  rankByRelevance?: boolean;
  sort?: { field: SortableAttributes; order: SortOrder }[];
}

export interface SearchResponse {
  hits: SearchResult[];
  // The (estimated) total number of matches, if the index knows it.
  totalHits?: number;
  processingTimeMs: number;
}

export interface IndexingOptions {
  /**
   * Whether to batch requests. Defaults to true.
   * Set to false to bypass batching for improved reliability (e.g., on retries).
   */
  batch?: boolean;
}

export interface DeleteDocumentsOptions extends IndexingOptions {
  /**
   * The owner of the documents. Index plugins that partition data per user
   * need it to route the delete. It's optional because delete jobs enqueued
   * before it was added don't carry it.
   */
  userId?: string;
}

export interface SearchIndexClient {
  /**
   * True when the backend searches the primary database directly, so there's
   * nothing to index and indexing jobs can be skipped.
   */
  readonly skipsIndexing?: boolean;
  addDocuments(
    documents: BookmarkSearchDocument[],
    options?: IndexingOptions,
  ): Promise<void>;
  deleteDocuments(
    ids: string[],
    options?: DeleteDocumentsOptions,
  ): Promise<void>;
  /**
   * Delete every document belonging to the given user from the index.
   */
  deleteUserDocuments(userId: string): Promise<void>;
  search(options: SearchOptions): Promise<SearchResponse>;
  clearIndex(): Promise<void>;
}

export async function getSearchClient(): Promise<SearchIndexClient | null> {
  return PluginManager.getClient(PluginType.Search);
}
