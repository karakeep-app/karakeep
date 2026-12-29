// Auto-register the turbopuffer search provider when this package is imported.
// It's loaded after the Meilisearch one, so it wins when both are configured.
import type { PluginProvider } from "@karakeep/shared/plugins";
import { PluginManager, PluginType } from "@karakeep/shared/plugins";
import type { SearchIndexClient } from "@karakeep/shared/search";

import {
  isTurbopufferConfigured,
  warnIfTurbopufferMisconfigured,
} from "../lib/turbopufferEnv";

class LazyTurbopufferSearchProvider implements PluginProvider<SearchIndexClient> {
  private provider: PluginProvider<SearchIndexClient> | null = null;

  async getClient(): Promise<SearchIndexClient | null> {
    if (!this.provider) {
      const { TurbopufferSearchProvider } = await import("./src");
      this.provider ??= new TurbopufferSearchProvider();
    }
    return this.provider.getClient();
  }
}

warnIfTurbopufferMisconfigured("turbopuffer");
if (isTurbopufferConfigured()) {
  PluginManager.register({
    type: PluginType.Search,
    name: "Turbopuffer",
    provider: new LazyTurbopufferSearchProvider(),
  });
}
