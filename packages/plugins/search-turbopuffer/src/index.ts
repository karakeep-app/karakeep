import type { Turbopuffer } from "@turbopuffer/turbopuffer";

import type { PluginProvider } from "@karakeep/shared/plugins";
import type {
  BookmarkSearchDocument,
  DeleteDocumentsOptions,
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
  vectorNamespace,
} from "../../lib/turbopufferNamespaces";
import {
  buildScoreExpression,
  buildTextFilters,
  CREATED_AT_ATTRIBUTE,
  FULL_TEXT_SCHEMA,
  parseQueryText,
  toFullTextRow,
} from "./query";

const PLUGIN_NAME = "turbopuffer";
const DEFAULT_LIMIT = 20;

export interface TurbopufferSearchConfig {
  namespacePrefix: string;
  consistency: QueryConsistency;
}

export class TurbopufferSearchIndexClient implements SearchIndexClient {
  constructor(
    private client: Turbopuffer,
    private config: TurbopufferSearchConfig,
  ) {}

  private namespaceFor(userId: string): string {
    return fullTextNamespace(this.config.namespacePrefix, userId);
  }

  // `options.batch` is ignored: writes are durable and visible to the next
  // (strongly consistent) query as soon as the request returns.
  async addDocuments(documents: BookmarkSearchDocument[]): Promise<void> {
    await Promise.all(
      [...groupByUserId(documents)].map(([userId, docs]) =>
        this.client.namespace(this.namespaceFor(userId)).write({
          upsert_rows: docs.map(toFullTextRow),
          schema: FULL_TEXT_SCHEMA,
        }),
      ),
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
    try {
      await this.client
        .namespace(this.namespaceFor(userId))
        .write({ deletes: ids });
    } catch (error) {
      // The user never had anything indexed: nothing to delete.
      if (isNotFound(error)) {
        return;
      }
      throw error;
    }
  }

  async deleteUserDocuments(userId: string): Promise<void> {
    await Promise.all([
      deleteNamespace(this.client, this.namespaceFor(userId)),
      deleteNamespace(
        this.client,
        vectorNamespace(this.config.namespacePrefix, userId),
      ),
    ]);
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
      },
    );
    return this.indexClient;
  }
}
