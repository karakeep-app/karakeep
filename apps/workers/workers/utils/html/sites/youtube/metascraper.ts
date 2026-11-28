import type { Rules } from "metascraper";

import serverConfig from "@karakeep/shared/config";

import { parseIsoDateValue } from "../../htmlMetadata";

/**
 * YouTube embeds comments with `dateCreated` inside VideoObject JSON-LD, which
 * otherwise beats `<meta itemprop="datePublished">` in `metascraper-date`'s
 * rule order. Run this rule before `metascraper-date` on YouTube hosts so the
 * video's own publish/upload date wins.
 */
export function createYoutubeDatePublishedRule(): Rules {
  return {
    datePublished: [
      ({ htmlDom: $ }) =>
        parseIsoDateValue($('[itemprop="datePublished" i]').attr("content")),
      ({ htmlDom: $ }) =>
        parseIsoDateValue($('[itemprop="uploadDate" i]').attr("content")),
    ],
  };
}

/**
 * metascraper-youtube, with its own HTTP requests sent through the crawler's
 * proxy when one is configured.
 */
export async function createYoutubeRules(): Promise<Rules> {
  const { default: metascraperYoutube } = await import("metascraper-youtube");
  let httpAgent;
  let httpsAgent;
  if (serverConfig.proxy.httpProxy || serverConfig.proxy.httpsProxy) {
    const [{ HttpProxyAgent }, { HttpsProxyAgent }, { getRandomProxy }] =
      await Promise.all([
        import("http-proxy-agent"),
        import("https-proxy-agent"),
        import("../../../../../network"),
      ]);
    httpAgent = serverConfig.proxy.httpProxy
      ? new HttpProxyAgent(getRandomProxy(serverConfig.proxy.httpProxy))
      : undefined;
    httpsAgent = serverConfig.proxy.httpsProxy
      ? new HttpsProxyAgent(getRandomProxy(serverConfig.proxy.httpsProxy))
      : undefined;
  }
  return metascraperYoutube({
    gotOpts: {
      agent: {
        http: httpAgent,
        https: httpsAgent,
      },
    },
  });
}
