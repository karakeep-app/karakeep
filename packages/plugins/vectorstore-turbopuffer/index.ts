// Auto-register the turbopuffer vector store provider when this package is
// imported. It's loaded after the Meilisearch one, so it wins when both are
// configured.
import type { PluginProvider } from "@karakeep/shared/plugins";
import { PluginManager, PluginType } from "@karakeep/shared/plugins";
import type { VectorStoreClient } from "@karakeep/shared/vectorStore";

import { isTurbopufferConfigured } from "../lib/turbopufferEnv";

class LazyTurbopufferVectorProvider implements PluginProvider<VectorStoreClient> {
  private provider: PluginProvider<VectorStoreClient> | null = null;

  async getClient(): Promise<VectorStoreClient | null> {
    if (!this.provider) {
      const { TurbopufferVectorProvider } = await import("./src");
      this.provider ??= new TurbopufferVectorProvider();
    }
    return this.provider.getClient();
  }
}

if (isTurbopufferConfigured()) {
  PluginManager.register({
    type: PluginType.VectorStore,
    name: "TurbopufferVector",
    provider: new LazyTurbopufferVectorProvider(),
  });
}
