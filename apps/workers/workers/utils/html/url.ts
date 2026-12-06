export function getHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/** Whether `url` is a site's bare root: `/`, with no query or fragment. */
export function isBareRootUrl(url: URL): boolean {
  return (
    (url.pathname === "/" || url.pathname === "") && !url.search && !url.hash
  );
}
