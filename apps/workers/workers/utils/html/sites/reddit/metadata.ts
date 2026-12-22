import { decode as decodeHtmlEntities } from "html-entities";
import { z } from "zod";

import logger from "@karakeep/shared/logger";

import { fetchWithProxy } from "../../../../../network";
import type { MetadataPage, MetadataRules } from "../../extractMetadata";

/**
 * Metadata rules for Reddit posts, read from the post's JSON (its URL with
 * `.json` appended) and, when Reddit refuses that, from the page.
 *
 * Reddit posts often have no `og:image`, and the first image on the page is
 * typically the profile picture of the author, so these rules look for the
 * post's own images, hosted on redd.it.
 */

const redditPreviewImageSchema = z.object({
  source: z.object({ url: z.string().optional() }).optional(),
  resolutions: z.array(z.object({ url: z.string().optional() })).optional(),
});

const redditMediaMetadataItemSchema = z.object({
  s: z.object({ u: z.string().optional() }).optional(),
  p: z.array(z.object({ u: z.string().optional() })).optional(),
});

const redditPostSchema = z.object({
  title: z.string().optional(),
  preview: z
    .object({ images: z.array(redditPreviewImageSchema).optional() })
    .optional(),
  url_overridden_by_dest: z.string().optional(),
  url: z.string().optional(),
  thumbnail: z.string().optional(),
  media_metadata: z
    .record(z.string(), redditMediaMetadataItemSchema)
    .optional(),
  author: z.string().optional(),
  created_utc: z.number().optional(),
  selftext: z.string().nullish(),
  selftext_html: z.string().nullish(),
  subreddit_name_prefixed: z.string().optional(),
});

type RedditPostData = z.infer<typeof redditPostSchema>;

const redditResponseSchema = z.array(
  z.object({
    data: z.object({
      children: z.array(z.object({ data: redditPostSchema })).optional(),
    }),
  }),
);

interface RedditFetchResult {
  fetched: boolean;
  post?: RedditPostData;
}

const REDDIT_CACHE_TTL_MS = 60 * 1000; // 1 minute TTL to avoid stale data

interface RedditCacheEntry {
  expiresAt: number;
  promise: Promise<RedditFetchResult>;
}

const redditJsonCache = new Map<string, RedditCacheEntry>();

const purgeExpiredCacheEntries = (now: number) => {
  for (const [key, entry] of redditJsonCache.entries()) {
    if (entry.expiresAt <= now) {
      redditJsonCache.delete(key);
    }
  }
};

const decodeRedditUrl = (url?: string): string | undefined => {
  if (!url) {
    return undefined;
  }
  const decoded = decodeHtmlEntities(url);
  return decoded || undefined;
};

const buildJsonUrl = (url: string): string => {
  const urlObj = new URL(url);

  if (!urlObj.pathname.endsWith(".json")) {
    urlObj.pathname = urlObj.pathname.replace(/\/?$/, ".json");
  }

  return urlObj.toString();
};

const extractImageFromMediaMetadata = (
  media_metadata?: RedditPostData["media_metadata"],
): string | undefined => {
  if (!media_metadata) {
    return undefined;
  }
  const firstItem = Object.values(media_metadata)[0];
  if (!firstItem) {
    return undefined;
  }

  return (
    decodeRedditUrl(firstItem.s?.u) ??
    decodeRedditUrl(firstItem.p?.[0]?.u) ??
    undefined
  );
};

const isRedditImageHost = (urlCandidate: string): boolean => {
  try {
    const hostname = new URL(urlCandidate).hostname;
    return hostname.includes("redd.it");
  } catch {
    return false;
  }
};

const extractImageFromPost = (post: RedditPostData): string | undefined => {
  const previewImage = post.preview?.images?.[0];
  const previewUrl =
    decodeRedditUrl(previewImage?.source?.url) ??
    decodeRedditUrl(previewImage?.resolutions?.[0]?.url);
  if (previewUrl) {
    return previewUrl;
  }

  const mediaUrl = extractImageFromMediaMetadata(post.media_metadata);
  if (mediaUrl) {
    return mediaUrl;
  }

  const directUrl =
    decodeRedditUrl(post.url_overridden_by_dest) ??
    decodeRedditUrl(post.url) ??
    decodeRedditUrl(post.thumbnail);

  if (directUrl && isRedditImageHost(directUrl)) {
    return directUrl;
  }

  return undefined;
};

const extractTitleFromPost = (post: RedditPostData): string | undefined =>
  post.title?.trim() || undefined;

const extractAuthorFromPost = (post: RedditPostData): string | undefined =>
  post.author?.trim() || undefined;

const extractDateFromPost = (post: RedditPostData): string | undefined => {
  if (!post.created_utc) {
    return undefined;
  }
  const date = new Date(post.created_utc * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

const extractPublisherFromPost = (post: RedditPostData): string | undefined =>
  post.subreddit_name_prefixed?.trim() || "Reddit";

const REDDIT_LOGO_URL =
  "https://www.redditstatic.com/desktop2x/img/favicon/android-icon-192x192.png";

const fallbackDomImage = ({ $ }: MetadataPage) => {
  // 'preview' subdomain images are more likely to be what we're after
  // but it could be in the 'i' subdomain.
  // returns undefined if neither exists
  const previewImages = $('img[src*="preview.redd.it"]')
    .map((_, el) => $(el).attr("src"))
    .get();
  const iImages = $('img[src*="i.redd.it"]')
    .map((_, el) => $(el).attr("src"))
    .get();
  return previewImages[0] || iImages[0];
};

const fallbackDomTitle = ({ $ }: MetadataPage) => {
  const title: string | undefined = $("shreddit-title[title]")
    .first()
    .attr("title");
  const postTitle: string | undefined =
    title ?? $("shreddit-post[post-title]").first().attr("post-title");
  return postTitle ? postTitle.trim() : undefined;
};

const isRedditPostUrl = (url: string): boolean => {
  try {
    const { pathname } = new URL(url);
    return (
      /\/comments\/[^/]+/i.test(pathname) ||
      /\/r\/[^/]+\/s\/[^/]+/i.test(pathname) ||
      /\/gallery\/[^/]+/i.test(pathname)
    );
  } catch {
    return false;
  }
};

const fetchRedditPostData = async (url: string): Promise<RedditFetchResult> => {
  if (!isRedditPostUrl(url)) {
    return { fetched: false };
  }

  const cached = redditJsonCache.get(url);
  const now = Date.now();

  purgeExpiredCacheEntries(now);

  if (cached && cached.expiresAt > now) {
    return cached.promise;
  }

  const promise = (async () => {
    let jsonUrl: string;
    try {
      jsonUrl = buildJsonUrl(url);
    } catch (error) {
      logger.warn("[Reddit] Failed to construct Reddit JSON URL", error);
      return { fetched: false };
    }

    let response;
    try {
      response = await fetchWithProxy(jsonUrl, {
        headers: { accept: "application/json" },
      });
    } catch (error) {
      logger.warn(`[Reddit] Failed to fetch Reddit JSON for ${jsonUrl}`, error);
      return { fetched: false };
    }

    if (response.status === 403) {
      // API forbidden; fall back to DOM scraping.
      return { fetched: false };
    }

    if (!response.ok) {
      logger.warn(
        `[Reddit] Reddit JSON request failed for ${jsonUrl} with status ${response.status}`,
      );
      return { fetched: false };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      logger.warn(`[Reddit] Failed to parse Reddit JSON for ${jsonUrl}`, error);
      return { fetched: false };
    }

    const parsed = redditResponseSchema.safeParse(payload);
    if (!parsed.success) {
      logger.warn(
        "[Reddit] Reddit JSON schema validation failed",
        parsed.error,
      );
      return { fetched: false };
    }

    const firstListingWithChildren = parsed.data.find(
      (listing) => (listing.data.children?.length ?? 0) > 0,
    );

    return {
      fetched: true,
      post: firstListingWithChildren?.data.children?.[0]?.data,
    };
  })();

  redditJsonCache.set(url, {
    promise,
    expiresAt: now + REDDIT_CACHE_TTL_MS,
  });

  return promise;
};

const fromPost =
  (read: (post: RedditPostData) => string | undefined) =>
  async ({ url }: MetadataPage) => {
    const { post } = await fetchRedditPostData(url);
    return post && read(post);
  };

export const redditMetadataRules: MetadataRules = {
  title: [fromPost(extractTitleFromPost), fallbackDomTitle],
  author: [fromPost(extractAuthorFromPost)],
  publisher: [fromPost(extractPublisherFromPost)],
  image: [
    fromPost(extractImageFromPost),
    // When the JSON was available and had no image, the page's images belong
    // to something else (e.g. comments).
    async (page) => {
      const { fetched } = await fetchRedditPostData(page.url);
      return fetched ? undefined : fallbackDomImage(page);
    },
  ],
  logo: [fromPost(() => REDDIT_LOGO_URL)],
  datePublished: [fromPost(extractDateFromPost)],
};

/**
 * The post's own content (its selftext HTML, or its title when it has none),
 * from the same cached JSON API response the metadata rules use. Null when the
 * URL isn't a post or the API didn't return it.
 */
export async function getRedditPostContent(
  url: string,
): Promise<string | null> {
  const result = await fetchRedditPostData(url);
  if (!result.post) {
    return null;
  }
  const decoded = decodeHtmlEntities(result.post.selftext_html ?? "");
  return decoded || result.post.title || null;
}
