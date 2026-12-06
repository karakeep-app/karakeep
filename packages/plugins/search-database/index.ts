// Auto-register the database search provider when this package is imported.
// It's loaded before the other search providers, so any configured search
// engine takes precedence over it.
import { PluginManager, PluginType } from "@karakeep/shared/plugins";

import { DatabaseSearchProvider } from "./src";

PluginManager.register({
  type: PluginType.Search,
  name: "Database",
  provider: new DatabaseSearchProvider(),
});
