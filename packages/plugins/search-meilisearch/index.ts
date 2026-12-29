// Auto-register the MeiliSearch provider when this package is imported
import type { PluginProvider } from "@karakeep/shared/plugins";
import { PluginManager, PluginType } from "@karakeep/shared/plugins";
import type { SearchIndexClient } from "@karakeep/shared/search";

import { envConfig } from "./src/env";

class LazyMeiliSearchProvider implements PluginProvider<SearchIndexClient> {
  private provider: PluginProvider<SearchIndexClient> | null = null;

  async getClient(): Promise<SearchIndexClient | null> {
    if (!this.provider) {
      const { MeiliSearchProvider } = await import("./src");
      this.provider ??= new MeiliSearchProvider();
    }
    return this.provider.getClient();
  }
}

if (envConfig.MEILI_ADDR) {
  PluginManager.register({
    type: PluginType.Search,
    name: "MeiliSearch",
    provider: new LazyMeiliSearchProvider(),
  });
}
