import type { Cheerio, CheerioAPI } from "cheerio";
import type { Rules, RulesOptions } from "metascraper";
import { load } from "cheerio";
import { encode } from "html-entities";
import { z } from "zod";

import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import { fetchWithProxy } from "../../../../../network";

/**
 * PubMed and PubMed Central (PMC) articles, from NCBI's E-utilities API:
 * https://www.ncbi.nlm.nih.gov/books/NBK25499/
 *
 * A PubMed link maps to a PMID and is fetched with one EFetch request. A PMC
 * link maps to a PMCID, which an ESummary request first resolves to its PMID,
 * so both kinds of link render from the same PubMed record.
 */

const EUTILS_BASE_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
const EUTILS_TIMEOUT_MS = 10_000;
const DESCRIPTION_MAX_LENGTH = 300;
const MAX_AUTHORS_IN_BYLINE = 3;
const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

export interface PubmedRef {
  db: "pubmed" | "pmc";
  id: string;
}

export interface PubmedArticle {
  pmid: string;
  title: string;
  authors: string[];
  journal?: string;
  /** The issue date as PubMed displays it, e.g. "2021 Mar 4". */
  issueDate?: string;
  /** ISO date: the electronic publication date, else the issue date. */
  datePublished?: string;
  abstract: { label?: string; text: string }[];
  keywords: string[];
  doi?: string;
  pmcid?: string;
}

/**
 * The article a PubMed or PMC URL points to, or null for any other NCBI page:
 * - pubmed.ncbi.nlm.nih.gov/<PMID>/ (and the legacy www.ncbi.nlm.nih.gov/pubmed/<PMID>)
 * - pmc.ncbi.nlm.nih.gov/articles/PMC<id>/ (and the legacy www.ncbi.nlm.nih.gov/pmc/articles/PMC<id>/),
 *   including the article's /pdf/ links.
 */
export function parsePubmedUrl(url: string): PubmedRef | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const { hostname, pathname } = parsed;
  const pmc = /\/articles\/PMC(\d+)(?=\/|$)/i.exec(pathname);
  if (pmc) {
    return { db: "pmc", id: pmc[1] };
  }
  const pmidPattern = hostname.startsWith("pubmed.")
    ? /^\/(\d+)\/?$/
    : /^\/pubmed\/(\d+)\/?$/;
  const pmid = pmidPattern.exec(pathname);
  return pmid ? { db: "pubmed", id: pmid[1] } : null;
}

async function eutils(
  endpoint: "efetch" | "esummary",
  params: Record<string, string>,
): Promise<Awaited<ReturnType<typeof fetchWithProxy>> | null> {
  const url = new URL(`${endpoint}.fcgi`, EUTILS_BASE_URL);
  const { apiKey, email } = serverConfig.crawler.ncbi;
  const query = { ...params, tool: "karakeep", email, api_key: apiKey };
  for (const [key, value] of Object.entries(query)) {
    if (value) {
      url.searchParams.set(key, value);
    }
  }
  try {
    const response = await fetchWithProxy(url.toString(), {
      signal: AbortSignal.timeout(EUTILS_TIMEOUT_MS),
    });
    if (response.ok) {
      return response;
    }
    // The URL may carry the API key, so it stays out of the logs.
    logger.warn(
      `[PubMed] E-utilities ${endpoint} failed with status ${response.status}`,
    );
  } catch (error) {
    logger.warn(`[PubMed] E-utilities ${endpoint} failed: ${error}`);
  }
  return null;
}

const pmcSummarySchema = z.object({
  result: z.record(z.string(), z.unknown()),
});
const pmcDocumentSchema = z.object({
  articleids: z.array(z.object({ idtype: z.string(), value: z.string() })),
});

/** The PMID of a PMC article (without its "PMC" prefix), if it has one. */
async function pmcIdToPmid(pmcId: string): Promise<string | null> {
  const response = await eutils("esummary", {
    db: "pmc",
    id: pmcId,
    retmode: "json",
  });
  if (!response) {
    return null;
  }
  const summary = pmcSummarySchema.safeParse(await response.json());
  const document = pmcDocumentSchema.safeParse(summary.data?.result[pmcId]);
  const pmid = document.data?.articleids.find(
    ({ idtype }) => idtype === "pmid",
  )?.value;
  return pmid && /^[1-9]\d*$/.test(pmid) ? pmid : null;
}

// An element selection of any node type. cheerio doesn't re-export
// domhandler's `AnyNode`, so it's taken from a signature that uses it.
type Selection = Cheerio<Parameters<CheerioAPI["contains"]>[1]>;

const textOf = (element: Selection): string | undefined =>
  element.first().text().replace(/\s+/g, " ").trim() || undefined;

function parseMonth(month: string | undefined): number {
  if (!month) {
    return 1;
  }
  return Number(month) || MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1;
}

/** An ISO date from a PubMed date element (Year/Month/Day or MedlineDate). */
function parseDate(element: Selection): string | undefined {
  const year = Number(
    textOf(element.children("Year")) ??
      textOf(element.children("MedlineDate"))?.slice(0, 4),
  );
  if (!year) {
    return undefined;
  }
  const month = parseMonth(textOf(element.children("Month")));
  const day = Number(textOf(element.children("Day"))) || 1;
  return new Date(Date.UTC(year, Math.max(month, 1) - 1, day)).toISOString();
}

/** The first article in an EFetch (db=pubmed, retmode=xml) response. */
export function parsePubmedXml(xml: string): PubmedArticle | null {
  const $ = load(xml, { xml: true });
  const citation = $("PubmedArticle > MedlineCitation").first();
  const article = citation.children("Article");
  const pmid = textOf(citation.children("PMID"));
  const title = textOf(article.children("ArticleTitle"));
  if (!pmid || !title) {
    return null;
  }

  const authors = article
    .find("AuthorList > Author")
    .toArray()
    .filter((author) => $(author).attr("ValidYN") !== "N")
    .map((author) => {
      const $author = $(author);
      return (
        textOf($author.children("CollectiveName")) ??
        [
          textOf($author.children("ForeName")) ??
            textOf($author.children("Initials")),
          textOf($author.children("LastName")),
        ]
          .filter(Boolean)
          .join(" ")
      );
    })
    .filter(Boolean);

  const pubDate = article.find("Journal > JournalIssue > PubDate").first();
  const issueDate =
    textOf(pubDate.children("MedlineDate")) ??
    (["Year", "Month", "Day"]
      .map((part) => textOf(pubDate.children(part)))
      .filter(Boolean)
      .join(" ") ||
      undefined);

  const abstract = article
    .find("Abstract > AbstractText")
    .toArray()
    .flatMap((section) => {
      const text = textOf($(section));
      const label = $(section).attr("Label")?.trim() || undefined;
      return text ? [{ label, text }] : [];
    });

  const keywords = [
    ...new Set(
      citation
        .find(
          "KeywordList > Keyword, MeshHeadingList > MeshHeading > DescriptorName",
        )
        .toArray()
        .map((keyword) => textOf($(keyword)))
        .filter((keyword): keyword is string => !!keyword),
    ),
  ];

  const articleId = (type: string) =>
    textOf(
      $(
        `PubmedArticle > PubmedData > ArticleIdList > ArticleId[IdType="${type}"]`,
      ),
    );

  return {
    pmid,
    title,
    authors,
    journal:
      textOf(article.find("Journal > Title")) ??
      textOf(article.find("Journal > ISOAbbreviation")),
    issueDate,
    datePublished:
      parseDate(article.children('ArticleDate[DateType="Electronic"]')) ??
      parseDate(pubDate),
    abstract,
    keywords,
    doi:
      articleId("doi") ??
      textOf(article.children('ELocationID[EIdType="doi"]')),
    pmcid: articleId("pmc"),
  };
}

async function loadArticle(url: string): Promise<PubmedArticle | null> {
  const ref = parsePubmedUrl(url);
  if (!ref) {
    return null;
  }
  try {
    const pmid = ref.db === "pmc" ? await pmcIdToPmid(ref.id) : ref.id;
    if (!pmid) {
      return null;
    }
    const response = await eutils("efetch", {
      db: "pubmed",
      id: pmid,
      retmode: "xml",
    });
    const article = response && parsePubmedXml(await response.text());
    if (!article) {
      return null;
    }
    if (ref.db === "pmc") {
      article.pmcid ??= `PMC${ref.id}`;
    }
    return article;
  } catch (error) {
    logger.warn(`[PubMed] Failed to load the article for ${url}: ${error}`);
    return null;
  }
}

// Every metadata rule and the content provider ask for the same article; the
// parse subprocess is short-lived, so the cache needs no expiry.
const articleCache = new Map<string, Promise<PubmedArticle | null>>();

export function fetchPubmedArticle(url: string): Promise<PubmedArticle | null> {
  let article = articleCache.get(url);
  if (!article) {
    article = loadArticle(url);
    articleCache.set(url, article);
  }
  return article;
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  const cut = text.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export function formatAuthors(authors: string[]): string | undefined {
  if (authors.length === 0) {
    return undefined;
  }
  const listed = authors.slice(0, MAX_AUTHORS_IN_BYLINE).join(", ");
  return authors.length > MAX_AUTHORS_IN_BYLINE ? `${listed}, et al.` : listed;
}

export function formatDescription(article: PubmedArticle): string | undefined {
  const text = article.abstract
    .map(({ label, text }) => (label ? `${label}: ${text}` : text))
    .join(" ");
  return text ? truncate(text, DESCRIPTION_MAX_LENGTH) : undefined;
}

/** Reader-view HTML: citation, authors, abstract, keywords and links. */
export function renderPubmedContent(article: PubmedArticle): string {
  const link = (href: string, label: string) =>
    `<a href="${encode(href)}">${encode(label)}</a>`;
  const citation = [
    article.journal && `<em>${encode(article.journal)}</em>`,
    article.issueDate && encode(article.issueDate),
  ]
    .filter(Boolean)
    .join(". ");
  const links = [
    link(
      `https://pubmed.ncbi.nlm.nih.gov/${article.pmid}/`,
      `PMID ${article.pmid}`,
    ),
    article.pmcid &&
      link(
        `https://pmc.ncbi.nlm.nih.gov/articles/${article.pmcid}/`,
        article.pmcid,
      ),
    article.doi &&
      link(`https://doi.org/${encodeURI(article.doi)}`, `doi:${article.doi}`),
  ]
    .filter(Boolean)
    .join(" · ");

  return [
    citation && `<p>${citation}</p>`,
    article.authors.length > 0 &&
      `<p>${encode(article.authors.join(", "))}</p>`,
    ...article.abstract.map(({ label, text }) =>
      label
        ? `<h3>${encode(label)}</h3><p>${encode(text)}</p>`
        : `<p>${encode(text)}</p>`,
    ),
    article.keywords.length > 0 &&
      `<p><strong>Keywords:</strong> ${encode(article.keywords.join("; "))}</p>`,
    `<p>${links}</p>`,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function getPubmedContent(url: string): Promise<string | null> {
  const article = await fetchPubmedArticle(url);
  return article ? renderPubmedContent(article) : null;
}

const fromArticle = (
  pick: (article: PubmedArticle) => string | undefined,
): RulesOptions =>
  (async ({ url }: { url: string }) => {
    const article = await fetchPubmedArticle(url);
    return article ? pick(article) : undefined;
  }) as unknown as RulesOptions;

/**
 * The article's metadata, ahead of every generic rule: when NCBI serves the
 * crawler its bot check, the page itself holds nothing worth keeping.
 */
const metascraperPubmed = (): Rules => ({
  // No `test`: the pubmed site adapter only loads these rules for NCBI hosts.
  pkgName: "metascraper-pubmed",
  title: fromArticle((article) => article.title),
  author: fromArticle((article) => formatAuthors(article.authors)),
  publisher: fromArticle((article) => article.journal),
  description: fromArticle(formatDescription),
  datePublished: fromArticle((article) => article.datePublished),
});

export default metascraperPubmed;
