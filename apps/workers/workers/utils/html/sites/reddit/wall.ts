// Reddit's login wall, kept apart from ./metadata so the adapter can use it
// without loading the heavy rules (the crawler worker imports the adapter).

const REDDIT_HOST = "www.reddit.com";

// Paths Reddit sends logged-out visitors to, e.g.
// /login/?reason=tacfl&dest=<the post they asked for>.
const WALL_PATH = /^\/(?:account\/)?(?:login|register)(?:\/|$)/i;

export const isRedditHost = (hostname: string): boolean =>
  hostname === "reddit.com" || hostname.endsWith(".reddit.com");

/** Whether `url` is a Reddit login/registration wall page, judged by its path. */
export const isRedditWallUrl = (url: string): boolean => {
  try {
    const urlObj = new URL(url);
    return isRedditHost(urlObj.hostname) && WALL_PATH.test(urlObj.pathname);
  } catch {
    return false;
  }
};

/**
 * The page a wall URL sends the visitor on to (its `dest` parameter), when that
 * is an https www.reddit.com URL. Anything else, including a missing `dest`, is
 * not trusted and gives undefined.
 */
export const getRedditWallDestination = (url: string): string | undefined => {
  if (!isRedditWallUrl(url)) {
    return undefined;
  }
  try {
    const dest = new URL(url).searchParams.get("dest");
    if (!dest) {
      return undefined;
    }
    const destUrl = new URL(dest, `https://${REDDIT_HOST}`);
    return destUrl.protocol === "https:" &&
      destUrl.hostname === REDDIT_HOST &&
      destUrl.port === "" &&
      !destUrl.username &&
      !destUrl.password
      ? destUrl.toString()
      : undefined;
  } catch {
    return undefined;
  }
};
