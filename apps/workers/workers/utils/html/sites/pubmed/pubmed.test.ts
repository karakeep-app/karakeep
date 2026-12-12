import { beforeEach, describe, expect, it, vi } from "vitest";

import serverConfig from "@karakeep/shared/config";

import { fetchWithProxy } from "../../../../../network";
import { buildMetascraperParser } from "../../metascraperParser";
import { pubmed } from "./index";
import {
  fetchPubmedArticle,
  formatAuthors,
  formatDescription,
  getPubmedContent,
  parsePubmedUrl,
  parsePubmedXml,
  renderPubmedContent,
} from "./pubmed";

vi.mock("../../../../../network", () => ({ fetchWithProxy: vi.fn() }));

// A hand-written record in the shape of an EFetch (db=pubmed, retmode=xml)
// response; the article itself is made up.
const EFETCH_XML = `<?xml version="1.0" ?>
<!DOCTYPE PubmedArticleSet PUBLIC "-//NLM//DTD PubMedArticle, 1st January 2025//EN" "https://dtd.nlm.nih.gov/ncbi/pubmed/out/pubmed_250101.dtd">
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation Status="MEDLINE" Owner="NLM">
      <PMID Version="1">31234567</PMID>
      <Article PubModel="Print-Electronic">
        <Journal>
          <JournalIssue CitedMedium="Internet">
            <Volume>12</Volume>
            <Issue>3</Issue>
            <PubDate><Year>2021</Year><Month>Mar</Month></PubDate>
          </JournalIssue>
          <Title>Journal of Example Studies</Title>
          <ISOAbbreviation>J Ex Stud</ISOAbbreviation>
        </Journal>
        <ArticleTitle>Effects of <i>Example</i> on outcomes &amp; recovery.</ArticleTitle>
        <ELocationID EIdType="doi" ValidYN="Y">10.1000/elocation.1</ELocationID>
        <Abstract>
          <AbstractText Label="BACKGROUND" NlmCategory="BACKGROUND">Background text with x<sup>2</sup>.</AbstractText>
          <AbstractText Label="RESULTS" NlmCategory="RESULTS">Results text &lt;p&lt;0.05.</AbstractText>
        </Abstract>
        <AuthorList CompleteYN="Y">
          <Author ValidYN="Y"><LastName>Doe</LastName><ForeName>Jane A</ForeName><Initials>JA</Initials></Author>
          <Author ValidYN="Y"><LastName>Roe</LastName><Initials>R</Initials></Author>
          <Author ValidYN="N"><LastName>Wrong</LastName><ForeName>Entry</ForeName></Author>
          <Author ValidYN="Y"><CollectiveName>Example Study Group</CollectiveName></Author>
          <Author ValidYN="Y"><LastName>Poe</LastName><ForeName>Sam</ForeName></Author>
        </AuthorList>
        <ArticleDate DateType="Electronic"><Year>2021</Year><Month>01</Month><Day>15</Day></ArticleDate>
      </Article>
      <MeshHeadingList>
        <MeshHeading><DescriptorName UI="D000001" MajorTopicYN="N">Humans</DescriptorName></MeshHeading>
        <MeshHeading><DescriptorName UI="D000002" MajorTopicYN="Y">Recovery</DescriptorName></MeshHeading>
      </MeshHeadingList>
      <KeywordList Owner="NOTNLM">
        <Keyword MajorTopicYN="N">recovery</Keyword>
        <Keyword MajorTopicYN="N">Humans</Keyword>
      </KeywordList>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="pubmed">31234567</ArticleId>
        <ArticleId IdType="doi">10.1000/example.2021.1</ArticleId>
        <ArticleId IdType="pmc">PMC7654321</ArticleId>
      </ArticleIdList>
    </PubmedData>
  </PubmedArticle>
</PubmedArticleSet>`;

const ESUMMARY_PMC_JSON = {
  header: { type: "esummary", version: "0.3" },
  result: {
    uids: ["7654321"],
    "7654321": {
      uid: "7654321",
      articleids: [
        { idtype: "pmid", idtypen: 1, value: "31234567" },
        { idtype: "doi", idtypen: 3, value: "10.1000/example.2021.1" },
        { idtype: "pmcid", idtypen: 5, value: "PMC7654321" },
      ],
    },
  },
};

// What NCBI served headless browsers in 2026: nothing worth parsing.
const CHALLENGE_HTML = `<html><head><title>Checking your browser - reCAPTCHA</title></head>
<body><p>Checking your browser before accessing pubmed.ncbi.nlm.nih.gov ...</p></body></html>`;

const fetchMock = vi.mocked(fetchWithProxy);
type FetchResponse = Awaited<ReturnType<typeof fetchWithProxy>>;

function eutilsResponder(
  responses: Partial<Record<"efetch" | "esummary", unknown>>,
) {
  fetchMock.mockImplementation(async (url) => {
    const endpoint = new URL(url).pathname.match(/(\w+)\.fcgi$/)?.[1];
    const body = responses[endpoint as "efetch" | "esummary"];
    if (body === undefined) {
      return { ok: false, status: 429 } as FetchResponse;
    }
    return {
      ok: true,
      status: 200,
      text: async () => String(body),
      json: async () => body,
    } as unknown as FetchResponse;
  });
}

const requestedUrls = () =>
  fetchMock.mock.calls.map(([url]) => new URL(url as string));

// Each test uses its own URL: articles are cached per URL.
let nextPmid = 1;
const freshPubmedUrl = () =>
  `https://pubmed.ncbi.nlm.nih.gov/${40000000 + nextPmid++}/`;

beforeEach(() => {
  fetchMock.mockReset();
  serverConfig.crawler.ncbi = { apiKey: undefined, email: undefined };
});

describe("parsePubmedUrl", () => {
  it.each([
    [
      "https://pubmed.ncbi.nlm.nih.gov/31234567/",
      { db: "pubmed", id: "31234567" },
    ],
    [
      "https://pubmed.ncbi.nlm.nih.gov/31234567?utm=x",
      { db: "pubmed", id: "31234567" },
    ],
    [
      "https://www.ncbi.nlm.nih.gov/pubmed/31234567",
      { db: "pubmed", id: "31234567" },
    ],
    [
      "https://pmc.ncbi.nlm.nih.gov/articles/PMC7654321/",
      { db: "pmc", id: "7654321" },
    ],
    [
      "https://pmc.ncbi.nlm.nih.gov/articles/PMC7654321/pdf/file.pdf",
      { db: "pmc", id: "7654321" },
    ],
    [
      "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7654321",
      { db: "pmc", id: "7654321" },
    ],
  ])("recognizes %s", (url, ref) => {
    expect(parsePubmedUrl(url)).toEqual(ref);
  });

  it.each([
    "https://pubmed.ncbi.nlm.nih.gov/?term=fatigue",
    "https://pubmed.ncbi.nlm.nih.gov/trending/",
    "https://www.ncbi.nlm.nih.gov/31234567",
    "https://www.ncbi.nlm.nih.gov/books/NBK25497/",
    "https://pmc.ncbi.nlm.nih.gov/articles/PMC7654321x/",
    "not a url",
  ])("ignores %s", (url) => {
    expect(parsePubmedUrl(url)).toBeNull();
  });
});

describe("parsePubmedXml", () => {
  it("reads the article's metadata", () => {
    expect(parsePubmedXml(EFETCH_XML)).toEqual({
      pmid: "31234567",
      title: "Effects of Example on outcomes & recovery.",
      authors: ["Jane A Doe", "R Roe", "Example Study Group", "Sam Poe"],
      journal: "Journal of Example Studies",
      issueDate: "2021 Mar",
      datePublished: "2021-01-15T00:00:00.000Z",
      abstract: [
        { label: "BACKGROUND", text: "Background text with x2." },
        { label: "RESULTS", text: "Results text <p<0.05." },
      ],
      keywords: ["Humans", "Recovery", "recovery"],
      doi: "10.1000/example.2021.1",
      pmcid: "PMC7654321",
    });
  });

  it("falls back to the issue date and journal abbreviation", () => {
    const xml = EFETCH_XML.replace(/<ArticleDate[\s\S]*?<\/ArticleDate>/, "")
      .replace(/<Title>[^<]*<\/Title>/, "")
      .replace(
        /<PubDate>[\s\S]*?<\/PubDate>/,
        "<PubDate><MedlineDate>2019 Nov-Dec</MedlineDate></PubDate>",
      );
    expect(parsePubmedXml(xml)).toMatchObject({
      journal: "J Ex Stud",
      issueDate: "2019 Nov-Dec",
      datePublished: "2019-01-01T00:00:00.000Z",
    });
  });

  it("returns null for an empty result", () => {
    expect(parsePubmedXml("<PubmedArticleSet></PubmedArticleSet>")).toBeNull();
  });
});

describe("formatting", () => {
  const article = parsePubmedXml(EFETCH_XML)!;

  it("lists up to three authors", () => {
    expect(formatAuthors(article.authors)).toBe(
      "Jane A Doe, R Roe, Example Study Group, et al.",
    );
    expect(formatAuthors(["A B"])).toBe("A B");
    expect(formatAuthors([])).toBeUndefined();
  });

  it("shortens the abstract to a description at a word boundary", () => {
    const long = { ...article, abstract: [{ text: "word ".repeat(100) }] };
    const description = formatDescription(long)!;
    expect(description.length).toBeLessThanOrEqual(301);
    expect(description).toMatch(/word…$/);
    expect(formatDescription(article)).toBe(
      "BACKGROUND: Background text with x2. RESULTS: Results text <p<0.05.",
    );
  });

  it("renders escaped reader-view content", () => {
    const html = renderPubmedContent(article);
    expect(html).toContain(
      "<p><em>Journal of Example Studies</em>. 2021 Mar</p>",
    );
    expect(html).toContain(
      "<h3>RESULTS</h3><p>Results text &lt;p&lt;0.05.</p>",
    );
    expect(html).toContain(
      "<strong>Keywords:</strong> Humans; Recovery; recovery",
    );
    expect(html).toContain('href="https://pubmed.ncbi.nlm.nih.gov/31234567/"');
    expect(html).toContain(
      'href="https://pmc.ncbi.nlm.nih.gov/articles/PMC7654321/"',
    );
    expect(html).toContain('href="https://doi.org/10.1000/example.2021.1"');
  });
});

describe("E-utilities requests", () => {
  it("fetches a PubMed article once per URL, as tool=karakeep", async () => {
    eutilsResponder({ efetch: EFETCH_XML });
    const url = freshPubmedUrl();
    await Promise.all([fetchPubmedArticle(url), getPubmedContent(url)]);

    const [request] = requestedUrls();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(request.origin + request.pathname).toBe(
      "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi",
    );
    expect(Object.fromEntries(request.searchParams)).toEqual({
      db: "pubmed",
      id: new URL(url).pathname.replaceAll("/", ""),
      retmode: "xml",
      tool: "karakeep",
    });
  });

  it("sends the configured email and API key", async () => {
    serverConfig.crawler.ncbi = { apiKey: "key123", email: "ops@example.org" };
    eutilsResponder({ efetch: EFETCH_XML });
    await fetchPubmedArticle(freshPubmedUrl());

    const [request] = requestedUrls();
    expect(request.searchParams.get("api_key")).toBe("key123");
    expect(request.searchParams.get("email")).toBe("ops@example.org");
  });

  it("resolves a PMC article to its PubMed record", async () => {
    eutilsResponder({ esummary: ESUMMARY_PMC_JSON, efetch: EFETCH_XML });
    const article = await fetchPubmedArticle(
      "https://pmc.ncbi.nlm.nih.gov/articles/PMC7654321/",
    );

    expect(article?.title).toBe("Effects of Example on outcomes & recovery.");
    const [summary, fetch] = requestedUrls();
    expect(summary.pathname).toMatch(/esummary\.fcgi$/);
    expect(summary.searchParams.get("db")).toBe("pmc");
    expect(summary.searchParams.get("id")).toBe("7654321");
    expect(fetch.searchParams.get("id")).toBe("31234567");
  });

  it("gives up quietly when E-utilities fails", async () => {
    eutilsResponder({});
    expect(await getPubmedContent(freshPubmedUrl())).toBeNull();
  });
});

describe("pubmed site adapter", () => {
  const parse = async (url: string) =>
    (await buildMetascraperParser([pubmed]))({
      url,
      html: CHALLENGE_HTML,
      validateUrl: false,
    });

  it("matches NCBI hosts only", () => {
    expect(pubmed.matches?.("pubmed.ncbi.nlm.nih.gov")).toBe(true);
    expect(pubmed.matches?.("pmc.ncbi.nlm.nih.gov")).toBe(true);
    expect(pubmed.matches?.("pubmed.example.com")).toBe(false);
  });

  it("takes the metadata from E-utilities, not the bot check", async () => {
    eutilsResponder({ efetch: EFETCH_XML });
    const meta = await parse(freshPubmedUrl());

    expect(meta).toMatchObject({
      title: "Effects of Example on outcomes & recovery.",
      author: "Jane A Doe, R Roe, Example Study Group, et al.",
      publisher: "Journal of Example Studies",
      description: expect.stringMatching(/^BACKGROUND: Background text/),
    });
    expect(meta.datePublished).toBe("2021-01-15T00:00:00.000Z");
  });

  it("leaves the generic rules in charge when E-utilities fails", async () => {
    eutilsResponder({});
    const meta = await parse(freshPubmedUrl());
    expect(meta.title).toBe("Checking your browser - reCAPTCHA");
  });
});
