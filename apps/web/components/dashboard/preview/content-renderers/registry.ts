import { ZBookmark } from "@karakeep/shared/types/bookmarks";

import { ContentRenderer } from "./types";

class ContentRendererRegistryImpl {
  private renderers: Map<string, ContentRenderer> = new Map<
    string,
    ContentRenderer
  >();

  register(renderer: ContentRenderer): void {
    this.renderers.set(renderer.id, renderer);
  }

  getRenderers(bookmark: ZBookmark): ContentRenderer[] {
    return [...this.renderers.values()].filter((renderer) =>
      renderer.canRender(bookmark),
    );
  }

  getAllRenderers(): ContentRenderer[] {
    return [...this.renderers.values()];
  }
}

export const contentRendererRegistry = new ContentRendererRegistryImpl();
