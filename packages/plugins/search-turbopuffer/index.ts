// Auto-register the turbopuffer search provider when this package is imported.
// It's loaded after the Meilisearch one, so it wins when both are configured.
import { PluginManager, PluginType } from "@karakeep/shared/plugins";

import { warnIfTurbopufferMisconfigured } from "../lib/turbopuffer";
import { TurbopufferSearchProvider } from "./src";

warnIfTurbopufferMisconfigured("turbopuffer");
if (TurbopufferSearchProvider.isConfigured()) {
  PluginManager.register({
    type: PluginType.Search,
    name: "Turbopuffer",
    provider: new TurbopufferSearchProvider(),
  });
}
