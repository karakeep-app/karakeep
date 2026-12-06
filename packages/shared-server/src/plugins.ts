import { PluginManager } from "@karakeep/shared/plugins";

const pluginLoaderStateKey = "__karakeep_plugins_loader_state__";

const globalPluginLoaderState = globalThis as typeof globalThis & {
  [pluginLoaderStateKey]?: {
    loaded: boolean;
    loading?: Promise<void>;
  };
};

const pluginLoaderState = (globalPluginLoaderState[pluginLoaderStateKey] ??= {
  loaded: false,
});

export async function loadAllPlugins() {
  if (pluginLoaderState.loaded) {
    return;
  }
  if (pluginLoaderState.loading) {
    await pluginLoaderState.loading;
    return;
  }
  pluginLoaderState.loading = (async () => {
    // Load plugins here. Order of plugin loading matter.
    // Asset store providers (order matters - last one wins)
    await import("@karakeep/plugins/assetstore-filesystem");
    await import("@karakeep/plugins/assetstore-s3");
    // Queue provider(s)
    await import("@karakeep/plugins/queue-liteque");
    await import("@karakeep/plugins/queue-restate");
    // Search and vector store providers (order matters - last one wins, so
    // turbopuffer takes precedence over Meilisearch when both are configured,
    // and both take precedence over the always-available database search)
    await import("@karakeep/plugins/search-database");
    await import("@karakeep/plugins/search-meilisearch");
    await import("@karakeep/plugins/search-turbopuffer");
    await import("@karakeep/plugins/vectorstore-meilisearch");
    await import("@karakeep/plugins/vectorstore-turbopuffer");
    // Rate limiters (order matters - last one wins)
    await import("@karakeep/plugins/ratelimit-memory");
    await import("@karakeep/plugins/ratelimit-redis");
    PluginManager.logAllPlugins();
    pluginLoaderState.loaded = true;
  })();

  try {
    await pluginLoaderState.loading;
  } finally {
    pluginLoaderState.loading = undefined;
  }
}
