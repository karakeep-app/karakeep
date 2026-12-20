// Auto-register the turbopuffer vector store provider when this package is
// imported. It's loaded after the Meilisearch one, so it wins when both are
// configured.
import { PluginManager, PluginType } from "@karakeep/shared/plugins";

import { TurbopufferVectorProvider } from "./src";

if (TurbopufferVectorProvider.isConfigured()) {
  PluginManager.register({
    type: PluginType.VectorStore,
    name: "TurbopufferVector",
    provider: new TurbopufferVectorProvider(),
  });
}
