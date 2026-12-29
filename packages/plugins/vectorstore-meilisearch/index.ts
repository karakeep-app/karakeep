// Auto-register the MeiliSearch Vector provider when this package is imported
import type { PluginProvider } from "@karakeep/shared/plugins";
import { PluginManager, PluginType } from "@karakeep/shared/plugins";
import type { VectorStoreClient } from "@karakeep/shared/vectorStore";

import { envConfig } from "./src/env";

class LazyMeiliSearchVectorProvider implements PluginProvider<VectorStoreClient> {
  private provider: PluginProvider<VectorStoreClient> | null = null;

  async getClient(): Promise<VectorStoreClient | null> {
    if (!this.provider) {
      const { MeiliSearchVectorProvider } = await import("./src");
      this.provider ??= new MeiliSearchVectorProvider();
    }
    return this.provider.getClient();
  }
}

if (envConfig.MEILI_ADDR) {
  PluginManager.register({
    type: PluginType.VectorStore,
    name: "MeiliSearchVector",
    provider: new LazyMeiliSearchVectorProvider(),
  });
}
