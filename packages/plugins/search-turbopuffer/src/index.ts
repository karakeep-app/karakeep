import type { Row, Turbopuffer } from "@turbopuffer/turbopuffer";

import type { PluginProvider } from "@karakeep/shared/plugins";
import type {
  BookmarkSearchDocument,
  DeleteDocumentsOptions,
  IndexingOptions,
  SearchIndexClient,
  SearchOptions,
  SearchResponse,
} from "@karakeep/shared/search";
import logger from "@karakeep/shared/logger";

import {
  combineFilters,
  consistencyParams,
  createTurbopufferClient,
  deleteNamespace,
  deleteNamespaces,
  groupByUserId,
  isNotFound,
  isTurbopufferConfigured,
  listNamespaces,
  toFilters,
  turbopufferEnv,
} from "../../lib/turbopuffer";
import type { QueryConsistency } from "../../lib/turbopuffer";
import {
  fullTextNamespace,
  isFullTextNamespace,
} from "../../lib/turbopufferNamespaces";
import {
  buildScoreExpression,
  buildTextFilters,
  CREATED_AT_ATTRIBUTE,
  FULL_TEXT_SCHEMA,
  parseQueryText,
  toFullTextRow,
} from "./query";
import { NamespaceWriteBatcher } from "./writeBatcher";

const PLUGIN_NAME = "turbopuffer";
const DEFAULT_LIMIT = 20;

export interface TurbopufferSearchConfig {
  namespacePrefix: string;
  consistency: QueryConsistency;
  batchSize: number;
  batchTimeoutMs: number;
}

export class TurbopufferSearchIndexClient implements SearchIndexClient {
  private batcher: NamespaceWriteBatcher;

  constructor(
    private client: Turbopuffer,
    private config: TurbopufferSearchConfig,
  ) {
    this.batcher = new NamespaceWriteBatcher(
      (namespace, upserts, deletes) =>
        this.writeRows(namespace, upserts, deletes),
      config.batchSize,
      config.batchTimeoutMs,
    );
  }

  private namespaceFor(userId: string): string {
    return fullTextNamespace(this.config.namespacePrefix, userId);
  }

  private async writeRows(
    namespace: string,
    upserts: Row[],
    deletes: string[],
  ): Promise<void> {
    try {
      await this.client.namespace(namespace).write({
        ...(upserts.length > 0
          ? { upsert_rows: upserts, schema: FULL_TEXT_SCHEMA }
          : {}),
        ...(deletes.length > 0 ? { deletes } : {}),
      });
    } catch (error) {
      // Only deletes, and the user never had anything indexed: nothing to
      // delete.
      if (upserts.length === 0 && isNotFound(error)) {
        return;
      }
      throw error;
    }
  }

  async addDocuments(
    documents: BookmarkSearchDocument[],
    options?: IndexingOptions,
  ): Promise<void> {
    await Promise.all(
      [...groupByUserId(documents)].map(([userId, docs]) => {
        const namespace = this.namespaceFor(userId);
        const rows = docs.map(toFullTextRow);
        return options?.batch === false
          ? this.batcher.now(namespace, () =>
              this.writeRows(namespace, rows, []),
            )
          : this.batcher.enqueue(namespace, { upserts: rows });
      }),
    );
  }

  async deleteDocuments(
    ids: string[],
    options?: DeleteDocumentsOptions,
  ): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    const userId = options?.userId;
    if (!userId) {
      // Delete jobs enqueued before the payload carried the owner can't be
      // routed to a namespace.
      logger.warn(
        `[${PLUGIN_NAME}] Skipping the deletion of ${ids.length} document(s) (${ids.join(", ")}) because the owner is unknown`,
      );
      return;
    }
    const namespace = this.namespaceFor(userId);
    if (options.batch === false) {
      await this.batcher.now(namespace, () =>
        this.writeRows(namespace, [], ids),
      );
    } else {
      await this.batcher.enqueue(namespace, { deletes: ids });
    }
  }

  async deleteUserDocuments(userId: string): Promise<void> {
    const namespace = this.namespaceFor(userId);
    // After the queued writes, which would otherwise recreate the namespace.
    await this.batcher.now(namespace, () =>
      deleteNamespace(this.client, namespace),
    );
  }

  async search(options: SearchOptions): Promise<SearchResponse> {
    const start = Date.now();
    const empty = () => ({ hits: [], processingTimeMs: Date.now() - start });
    const filters = toFilters(options.filter);
    if (filters === null) {
      return empty();
    }
    const sort = options.sort?.[0];
    if (sort && sort.field !== CREATED_AT_ATTRIBUTE) {
      throw new Error(`[${PLUGIN_NAME}] Unsupported sort field: ${sort.field}`);
    }
    const parsed = parseQueryText(options.query);
    if (
      options.query.trim() &&
      parsed.words.length === 0 &&
      parsed.phrases.length === 0
    ) {
      // Only symbols (e.g. an emoji), which aren't indexed. Without this, the
      // query would have no text filter and match every bookmark.
      return empty();
    }
    const score = buildScoreExpression(parsed);
    const offset = options.offset ?? 0;

    try {
      const resp = await this.client
        .namespace(this.namespaceFor(options.userId))
        .query({
          rank_by: [CREATED_AT_ATTRIBUTE, sort?.order ?? "desc"],
          top_k: options.limit ?? DEFAULT_LIMIT,
          ...(offset > 0 ? { offset } : {}),
          ...(score ? { compute_attributes: { score } } : {}),
          filters: combineFilters([...buildTextFilters(parsed), ...filters]),
          include_attributes: false,
          ...consistencyParams(this.config.consistency),
        });
      return {
        hits: (resp.rows ?? []).map((row) => ({
          id: String(row.id),
          ...(score ? { score: Number(row.score) } : {}),
        })),
        processingTimeMs: Date.now() - start,
      };
    } catch (error) {
      // The namespace is created by the first write, so a user who never had
      // anything indexed has none yet.
      if (isNotFound(error)) {
        return empty();
      }
      throw error;
    }
  }

  async clearIndex(): Promise<void> {
    const prefix = this.config.namespacePrefix;
    const namespaces = (await listNamespaces(this.client, `${prefix}-`)).filter(
      (ns) => isFullTextNamespace(prefix, ns),
    );
    logger.info(
      `[${PLUGIN_NAME}] Clearing the index: deleting ${namespaces.length} namespace(s)`,
    );
    await deleteNamespaces(this.client, namespaces);
  }
}

export class TurbopufferSearchProvider implements PluginProvider<SearchIndexClient> {
  private indexClient: SearchIndexClient | undefined;

  static isConfigured(): boolean {
    return isTurbopufferConfigured();
  }

  async getClient(): Promise<SearchIndexClient | null> {
    if (!TurbopufferSearchProvider.isConfigured()) {
      return null;
    }
    this.indexClient ??= new TurbopufferSearchIndexClient(
      createTurbopufferClient(),
      {
        namespacePrefix: turbopufferEnv.TURBOPUFFER_NAMESPACE_PREFIX,
        consistency: turbopufferEnv.TURBOPUFFER_QUERY_CONSISTENCY,
        batchSize: turbopufferEnv.TURBOPUFFER_BATCH_SIZE,
        batchTimeoutMs: turbopufferEnv.TURBOPUFFER_BATCH_TIMEOUT_MS,
      },
    );
    return this.indexClient;
  }
}
