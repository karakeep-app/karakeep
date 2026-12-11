// Merging of the metadata parsed from the browser render with the metadata of
// the preflight HTTP probe.
import type { ParseSubprocessOutput } from "./parseHtmlSubprocessIpc";
import { isBareRootUrl } from "./url";

function normalizeHostForRedirectCheck(hostname: string): string {
  return hostname.toLowerCase().replace(/^(?:www|m)\./, "");
}

/**
 * Whether a deep bookmark URL was redirected by the browser to the bare root
 * homepage of the same site (for example, an unauthenticated share link that
 * bounced to `/`). In that case the preflight probe often still holds the
 * specific page's metadata while the render only reflects the generic homepage.
 */
export function isDeepPathRedirectedToRoot(
  requestedUrl: string,
  finalUrl: string,
): boolean {
  if (!requestedUrl || !finalUrl || requestedUrl === finalUrl) {
    return false;
  }
  try {
    const requested = new URL(requestedUrl);
    const final = new URL(finalUrl);
    if (
      normalizeHostForRedirectCheck(requested.hostname) !==
      normalizeHostForRedirectCheck(final.hostname)
    ) {
      return false;
    }
    const requestedIsDeep =
      requested.pathname !== "/" && requested.pathname !== "";
    return requestedIsDeep && isBareRootUrl(final);
  } catch {
    return false;
  }
}

export interface ResolveMetadataOptions {
  /**
   * When true, the rendered page was blocked (e.g. a 403/429/5xx error page or
   * a bot/login/consent wall), so its metadata is discarded rather than
   * leaking challenge copy ("Just a moment...", "Are you a robot?") into
   * fields the preflight probe didn't supply.
   */
  discardRender?: boolean;
}

/**
 * Merges the browser render's metadata with the preflight probe's, per field.
 * The render normally wins (it sees the post-JS DOM), with the probe filling
 * gaps. When `preferProbe` is true (e.g. a deep-path URL that bounced to the
 * site's bare root homepage), the probe's values take precedence instead and
 * the render only fills gaps. When `options.discardRender` is true (a blocked
 * or challenge render), only probe metadata is kept and render fields are
 * cleared so challenge copy never lands in the bookmark.
 */
export function resolveMetadata(
  renderMeta: ParseSubprocessOutput["metadata"],
  probeMeta: ParseSubprocessOutput["metadata"] | null,
  preferProbe: boolean,
  options?: ResolveMetadataOptions,
): ParseSubprocessOutput["metadata"] {
  if (options?.discardRender) {
    const fromProbe = (value: string | null | undefined): string | null =>
      value || null;
    return {
      title: fromProbe(probeMeta?.title),
      description: fromProbe(probeMeta?.description),
      image: fromProbe(probeMeta?.image),
      logo: fromProbe(probeMeta?.logo),
      author: fromProbe(probeMeta?.author),
      publisher: fromProbe(probeMeta?.publisher),
      datePublished: fromProbe(probeMeta?.datePublished),
      dateModified: fromProbe(probeMeta?.dateModified),
    };
  }
  if (!probeMeta) {
    return renderMeta;
  }
  const pick = (
    render: string | null | undefined,
    probe: string | null | undefined,
  ): string | null => (preferProbe ? probe || render : render || probe) || null;
  return {
    ...renderMeta,
    title: pick(renderMeta.title, probeMeta.title),
    description: pick(renderMeta.description, probeMeta.description),
    image: pick(renderMeta.image, probeMeta.image),
    logo: pick(renderMeta.logo, probeMeta.logo),
    author: pick(renderMeta.author, probeMeta.author),
    publisher: pick(renderMeta.publisher, probeMeta.publisher),
    datePublished: pick(renderMeta.datePublished, probeMeta.datePublished),
    dateModified: pick(renderMeta.dateModified, probeMeta.dateModified),
  };
}
