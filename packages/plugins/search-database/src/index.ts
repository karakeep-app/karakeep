import type { SearchIndexClient } from "@karakeep/shared/search";
import { PluginProvider } from "@karakeep/shared/plugins";

export class DatabaseSearchProvider implements PluginProvider<SearchIndexClient> {
  private client: Promise<SearchIndexClient> | undefined;

  // Imported lazily so that processes loading plugins only for queues or
  // asset stores don't open the database.
  getClient(): Promise<SearchIndexClient | null> {
    this.client ??= (async () => {
      const [{ db }, { DatabaseSearchIndexClient }] = await Promise.all([
        import("@karakeep/db"),
        import("./client"),
      ]);
      return new DatabaseSearchIndexClient(db);
    })();
    return this.client;
  }
}
