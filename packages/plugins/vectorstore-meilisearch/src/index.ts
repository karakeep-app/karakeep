import type { Index } from "meilisearch";
import { Meilisearch } from "meilisearch";

import type {
  BookmarkVectorDocument,
  BookmarkVectorSlot,
  VectorFilterQuery,
  VectorSearchOptions,
  VectorSearchResponse,
  VectorStoreClient,
  VectorSimilarSearchOptions,
} from "@karakeep/shared/vectorStore";
import serverConfig from "@karakeep/shared/config";
import { PluginProvider } from "@karakeep/shared/plugins";

import { envConfig } from "./env";
import { BatchingDocumentQueue } from "../../lib/batchingDocumentQueue";

// Meilisearch document type that includes the vector field. Karakeep computes
// vectors itself, so the embedder is userProvided. Every vector index stores a
// single vector per document: the rich search profile for semantic search and
// tag suggestions, or the lean similar-articles vector. Keeping the two
// representations in separate indexes means one can be refreshed without
// reading (and risking clobbering) the other.
interface MeiliVectorDocument {
  id: string;
  userId: string;
  _vectors: {
    default: unknown;
  };
}

function filterToMeiliSearchFilter(filter: VectorFilterQuery): string {
  switch (filter.type) {
    case "eq":
      return `${filter.field} = ${JSON.stringify(filter.value)}`;
    case "in":
      return `${filter.field} IN [${filter.values
        .map((v) => JSON.stringify(v))
        .join(",")}]`;
    default: {
      const exhaustiveCheck: never = filter;
      throw new Error(`Unhandled filter type: ${exhaustiveCheck}`);
    }
  }
}

/**
 * Configures a vector index (filterable attributes + the userProvided
 * `default` embedder). Each index stores exactly one vector per document, so
 * the embedder can be configured when the index is created and never has to be
 * added to an index that already contains documents (which Meilisearch
 * rejects).
 */
async function configureVectorIndex(
  meiliClient: Meilisearch,
  index: Index<MeiliVectorDocument>,
  indexName: string,
): Promise<void> {
  const desiredFilterableAttributes = ["id", "userId"].sort();

  const settings = await index.getSettings();

  // Configure filterable attributes
  if (
    JSON.stringify(settings.filterableAttributes?.sort()) !==
    JSON.stringify(desiredFilterableAttributes)
  ) {
    console.log(
      `[meilisearch-vector][${indexName}] Updating filterable attributes to ${desiredFilterableAttributes} from ${settings.filterableAttributes}`,
    );
    const taskId = await index.updateFilterableAttributes(
      desiredFilterableAttributes,
    );
    await meiliClient.tasks.waitForTask(taskId.taskUid);
  }

  // Configure the embedder for vector search. It is userProvided since we
  // generate embeddings ourselves.
  const current = settings.embedders?.default;
  const desiredDimensions = serverConfig.embedding.dimensions;
  if (
    current?.source === "userProvided" &&
    current.dimensions === desiredDimensions
  ) {
    return;
  }

  console.log(
    `[meilisearch-vector][${indexName}] Configuring user-provided embedder (dimensions=${desiredDimensions})`,
  );
  try {
    // waitForTask resolves even for failed tasks; check the outcome
    // explicitly.
    const taskId = await index.updateEmbedders({
      default: {
        source: "userProvided",
        dimensions: desiredDimensions,
      },
    });
    const task = await meiliClient.tasks.waitForTask(taskId.taskUid);
    if (task.error) {
      console.warn(
        `[meilisearch-vector][${indexName}] Failed to configure the embedder: ${task.error.message}. ` +
          `Vector search results may be incomplete; run \`karakeep admin jobs regenerate-embeddings --status all\` ` +
          `to rebuild the index with the current embedding model.`,
      );
    }
  } catch (error) {
    console.warn(
      `[meilisearch-vector][${indexName}] Failed to enqueue the embedder update. Vector search may not work: ${error}`,
    );
  }
}

class MeiliSearchVectorClient implements VectorStoreClient {
  private searchBatchQueue: BatchingDocumentQueue<MeiliVectorDocument>;
  private similarBatchQueue: BatchingDocumentQueue<MeiliVectorDocument>;

  constructor(
    private searchIndex: Index<MeiliVectorDocument>,
    private similarIndex: Index<MeiliVectorDocument>,
    private client: Meilisearch,
    jobTimeoutSec: number,
    batchSize: number,
    batchTimeoutMs: number,
  ) {
    this.searchBatchQueue = new BatchingDocumentQueue(
      searchIndex,
      jobTimeoutSec,
      batchSize,
      batchTimeoutMs,
      "meilisearch-vector-search",
    );
    this.similarBatchQueue = new BatchingDocumentQueue(
      similarIndex,
      jobTimeoutSec,
      batchSize,
      batchTimeoutMs,
      "meilisearch-vector-similar",
    );
  }

  async addVectors(documents: BookmarkVectorDocument[]): Promise<void> {
    const writes: Promise<void>[] = [];
    for (const doc of documents) {
      // Each slot lives in its own index, so updating one never touches the
      // other. `undefined` leaves the stored vector alone, `null` removes it.
      if (doc.vectors.search !== undefined) {
        writes.push(
          this.writeVector(this.searchBatchQueue, doc, doc.vectors.search),
        );
      }
      if (doc.vectors.similar !== undefined) {
        writes.push(
          this.writeVector(this.similarBatchQueue, doc, doc.vectors.similar),
        );
      }
    }
    await Promise.all(writes);
  }

  private writeVector(
    queue: BatchingDocumentQueue<MeiliVectorDocument>,
    doc: BookmarkVectorDocument,
    vector: number[] | null | undefined,
  ): Promise<void> {
    if (!vector) {
      return queue.deleteDocument(doc.id);
    }
    return queue.addDocument({
      id: doc.id,
      userId: doc.userId,
      _vectors: { default: vector },
    });
  }

  async deleteVectors(ids: string[]): Promise<void> {
    await Promise.all([
      ...ids.map((id) => this.searchBatchQueue.deleteDocument(id)),
      ...ids.map((id) => this.similarBatchQueue.deleteDocument(id)),
    ]);
  }

  async deleteUserVectors(userId: string): Promise<void> {
    // Filter-based deletion can't go through the id-based batch queue, so it
    // is sent directly. Both indexes hold vectors for this user.
    await Promise.all(
      [this.searchIndex, this.similarIndex].map(async (index) => {
        const task = await index.deleteDocuments({
          filter: `userId = ${JSON.stringify(userId)}`,
        });
        await this.ensureTaskSuccess(task.taskUid);
      }),
    );
  }

  async search(options: VectorSearchOptions): Promise<VectorSearchResponse> {
    const result = await this.searchIndex.search("", {
      vector: options.vector,
      hybrid: {
        semanticRatio: 1.0, // Pure vector search
        embedder: "default",
      },
      filter: options.filter?.map((f) => filterToMeiliSearchFilter(f)),
      limit: options.limit ?? 10,
      attributesToRetrieve: ["id"],
      showRankingScore: true,
      rankingScoreThreshold: options.rankingScoreThreshold,
    });

    return {
      hits: result.hits.map((hit) => ({
        id: hit.id,
        score: hit._rankingScore ?? 0,
      })),
      processingTimeMs: result.processingTimeMs,
    };
  }

  async findSimilar(
    options: VectorSimilarSearchOptions,
  ): Promise<VectorSearchResponse> {
    // "similar" (the default) ranks against the lean similar-articles index.
    // "search" ranks against the rich search-profile index, matching what
    // search({vector}) uses (e.g. for tag suggestions).
    const index =
      options.embedder === "search" ? this.searchIndex : this.similarIndex;
    const results = await index.searchSimilarDocuments({
      id: options.id,
      filter: options.filter?.map((f) => filterToMeiliSearchFilter(f)),
      limit: options.limit ?? 10,
      offset: options.offset,
      attributesToRetrieve: ["id"],
      showRankingScore: true,
      embedder: "default",
      rankingScoreThreshold: options.rankingScoreThreshold,
    });

    return {
      hits: results.hits.map((hit) => ({
        id: hit.id,
        score: hit._rankingScore ?? 0,
      })),
      processingTimeMs: results.processingTimeMs,
    };
  }

  async clearIndex(
    slots: BookmarkVectorSlot[] = ["search", "similar"],
  ): Promise<void> {
    const clears: Promise<void>[] = [];
    if (slots.includes("search")) {
      clears.push(this.clearVectorIndex(this.searchIndex, "search"));
    }
    if (slots.includes("similar")) {
      clears.push(this.clearVectorIndex(this.similarIndex, "similar"));
    }
    await Promise.all(clears);
  }

  private async clearVectorIndex(
    index: Index<MeiliVectorDocument>,
    indexName: string,
  ): Promise<void> {
    const task = await index.deleteAllDocuments();
    await this.ensureTaskSuccess(task.taskUid);
    await configureVectorIndex(this.client, index, indexName);
  }

  private async ensureTaskSuccess(taskUid: number): Promise<void> {
    const task = await this.client.tasks.waitForTask(taskUid, {
      interval: 200,
      timeout: serverConfig.embedding.jobTimeoutSec * 1000 * 0.9,
    });
    if (task.error) {
      throw new Error(`Vector store task failed: ${task.error.message}`);
    }
  }

  async getHealth(): Promise<boolean> {
    if (!this.client) {
      return false;
    }
    const health = await this.client.health();
    return health.status === "available";
  }
}

export class MeiliSearchVectorProvider implements PluginProvider<VectorStoreClient> {
  private client: Meilisearch | undefined;
  private version: string | undefined;
  private vectorClient: VectorStoreClient | undefined;
  private initPromise: Promise<VectorStoreClient | null> | undefined;
  // The search-profile vectors. This index also exists on installations that
  // predate the split into two indexes, so upgrading keeps every existing
  // embedding.
  private readonly searchIndexName = "bookmarks_vectors";
  // The lean similar-articles vectors, introduced together with the split.
  private readonly similarIndexName = "bookmarks_similar_vectors";

  constructor() {
    if (MeiliSearchVectorProvider.isConfigured()) {
      this.client = new Meilisearch({
        host: envConfig.MEILI_ADDR!,
        apiKey: envConfig.MEILI_MASTER_KEY,
      });
    }
  }

  static isConfigured(): boolean {
    return !!envConfig.MEILI_ADDR;
  }

  async getClient(): Promise<VectorStoreClient | null> {
    if (this.vectorClient) {
      return this.vectorClient;
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.initClient();
    try {
      return await this.initPromise;
    } finally {
      // Always clear the in-flight promise, including when init rejected.
      // Otherwise a transient failure (e.g. meilisearch restarting) would be
      // cached as a permanently rejected promise and every later call would
      // replay it for the lifetime of the process.
      this.initPromise = undefined;
    }
  }

  private async getOrCreateVectorIndex(
    indexName: string,
  ): Promise<Index<MeiliVectorDocument>> {
    const indices = await this.client!.getIndexes({ limit: 100 });
    const indexFound = indices.results.find((i) => i.uid === indexName);
    if (!indexFound) {
      const idx = await this.client!.createIndex(indexName, {
        primaryKey: "id",
      });
      await this.client!.tasks.waitForTask(idx.taskUid);
    }
    return await this.client!.getIndex<MeiliVectorDocument>(indexName);
  }

  private async initClient(): Promise<VectorStoreClient | null> {
    if (!this.client) {
      return null;
    }

    this.version = (await this.client.getVersion()).pkgVersion;
    const versionParts = this.version.split(".");
    if (Number(versionParts[0]) < 1) {
      throw new Error(
        `Meilisearch version ${this.version[0]} is not supported. Please upgrade to v1.x.`,
      );
    } else if (Number(versionParts[1]) < 3) {
      console.warn(
        `[meilisearch-vector] Meilisearch version before v1.3.0 doesn't support embeddings. Please upgrade to v1.3.0 or later. You are using ${this.version}`,
      );
      return null;
    } else if (Number(versionParts[1]) < 13) {
      console.warn(
        `[meilisearch-vector] Meilisearch version before v1.13.0 didn't have the embeddings API stabilizied. Please upgrade to v1.13.0 or later. You are using ${this.version}`,
      );
      return null;
    } else if (Number(versionParts[1]) < 38) {
      console.warn(
        `[meilisearch-vector] Meilisearch version v1.38.0 introduced major vector speed improvements. Please upgrade to v1.38.0 or later to take advantage of these improvements. You are using ${this.version}`,
      );
    }

    const searchIndex = await this.getOrCreateVectorIndex(this.searchIndexName);
    const similarIndex = await this.getOrCreateVectorIndex(
      this.similarIndexName,
    );
    await Promise.all([
      configureVectorIndex(this.client, searchIndex, this.searchIndexName),
      configureVectorIndex(this.client, similarIndex, this.similarIndexName),
    ]);

    this.vectorClient = new MeiliSearchVectorClient(
      searchIndex,
      similarIndex,
      this.client,
      serverConfig.embedding.jobTimeoutSec,
      envConfig.MEILI_BATCH_SIZE,
      envConfig.MEILI_BATCH_TIMEOUT_MS,
    );
    return this.vectorClient;
  }
}
