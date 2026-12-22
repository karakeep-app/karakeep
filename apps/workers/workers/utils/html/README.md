# HTML parsing

How the crawler turns a captured page into metadata and reader-view content.

## Pipeline

The parse runs in a subprocess with a bounded heap
(`scripts/parseHtmlSubprocess.ts`, spawned by `parseSubprocess.ts`):

1. **Preprocess** (`htmlPreprocess.ts`): drop embedded audio/video data URIs,
   `<style>` and non-data `<script>` elements, keeping the inline data that
   Defuddle's site extractors read.
2. **Metadata** (`extractMetadata.ts`, `htmlMetadata.ts`): for each field, the
   matching site adapters' rules and then the generic ones, until one returns a
   valid value, then generic cleanup. When no rule finds a publish date, the one
   Defuddle finds in step 3 is used, if the page reads as an article.
3. **Content** (`readableContent.ts`): a site adapter's provided content, or
   Defuddle with a Readability fallback, sanitized with DOMPurify.
4. **Reader view** (`readerViewAssessment.ts`): scores whether the extracted
   content reads as a standalone document.

The crawler worker then merges the render's metadata with the preflight
probe's (`metadataResolver.ts`) and uses `interstitials.ts` to recognize
bot challenges, block pages and login/consent walls.

## Site-specific logic

Everything specific to one site lives in its adapter under `sites/`, not in
the pipeline stages. A `SiteAdapter` (`sites/types.ts`) can:

- add metadata rules, tried ahead of the generic ones (`metadata`),
- provide the content itself, e.g. from the site's API (`provideContent`),
- fix up the DOM before extraction (`prepareDocument`),
- declare the site's human-only walls (`humanOnlyInterstitials`).

To support a new site, add `sites/<site>.ts` (or `sites/<site>/` when it has
heavy rules to load lazily) and register it in `sites/index.ts`. Keep adapter
modules cheap to import: the crawler worker loads them for the interstitial
lists, so anything heavy goes behind `import()`.

Rules that apply to every page stay generic, even when a site motivated them
(e.g. lazy-loaded image attributes, or rejecting numeric author names).
Vendor challenge pages (Cloudflare, DataDome, …) are not sites and are listed
in `interstitials.ts`.
