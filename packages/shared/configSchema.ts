import { z } from "zod";

// Only specify deployment requirements and computed defaults that the
// individual Zod field cannot express.
interface DeploymentDocs {
  required?: string;
  defaultDescription?: string;
}

export const envDocs = z.registry<
  { hidden: true } | (DeploymentDocs & { section: string; description: string })
>();

function section(section: string) {
  return <T extends z.ZodType>(
    schema: T,
    description: string,
    deployment?: DeploymentDocs,
  ) => {
    envDocs.add(schema, { section, description, ...deployment });
    return schema;
  };
}

function hidden<T extends z.ZodType>(schema: T) {
  envDocs.add(schema, { hidden: true });
  return schema;
}

const stringBool = (defaultValue: string) =>
  z
    .string()
    .prefault(defaultValue)
    .refine((s) => s === "true" || s === "false")
    .transform((s) => s === "true");

const optionalStringBool = () =>
  z
    .string()
    .refine((s) => s === "true" || s === "false")
    .transform((s) => s === "true")
    .optional();

// Header values can be secrets, so the errors must never include them. That's
// also why the errors from JSON.parse and Headers, which quote their input, are
// dropped.
const openAIExtraHeadersSchema = z
  .string()
  .optional()
  .transform((raw, ctx): Record<string, string> | undefined => {
    if (raw === undefined || raw.trim() === "") {
      return undefined;
    }

    const fail = (message: string) => {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `OPENAI_EXTRA_HEADERS ${message}`,
        fatal: true,
      });
      return z.NEVER;
    };

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return fail("must be valid JSON");
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return fail("must be a JSON object");
    }

    const headers = parsed as Record<string, unknown>;
    for (const [name, value] of Object.entries(headers)) {
      try {
        new Headers({ [name]: "" });
      } catch {
        return fail("contains an invalid header name");
      }
      if (typeof value !== "string") {
        return fail(`must have a string value for header "${name}"`);
      }
      try {
        new Headers({ [name]: value });
      } catch {
        return fail(`has an invalid value for header "${name}"`);
      }
    }
    return headers as Record<string, string>;
  });

/**
 * The headers are pasted from a browser's devtools, so a Cookie among them is
 * the norm — which is why a malformed value is reported as a zod issue with a
 * fixed message. Throwing (or letting JSON.parse throw) would put the value
 * itself, session cookie and all, into the crash log.
 */
export const instagramHeadersSchema = z
  .string()
  .optional()
  .transform((s, ctx) => {
    const invalid = () => {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "CRAWLER_INSTAGRAM_HEADERS_JSON must be a JSON object of string values",
      });
      return z.NEVER;
    };
    if (!s) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(s);
    } catch {
      return invalid();
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      Object.values(parsed).some((v) => typeof v !== "string")
    ) {
      return invalid();
    }
    return parsed as Record<string, string>;
  });

export const DEFAULT_TEXT_MODEL = "gpt-6-luna";
export const DEFAULT_IMAGE_MODEL = "gpt-6-luna";

const general = section("general");
const storage = section("storage");
const auth = section("auth");
const mcp = section("mcp");
const inference = section("inference");
const crawler = section("crawler");
const ocr = section("ocr");
const webhook = section("webhook");
const smtp = section("smtp");
const proxy = section("proxy");
const monitoring = section("monitoring");

// Keep this independent of process.env so pnpm docs:config can read the
// input schema without loading credentials or running the server transform.
export const allEnv = z.object({
  // General
  PORT: general(
    z.coerce.number().default(3000),
    "The port the web server listens on. In Docker, change the published host port and leave this setting unchanged.",
  ),
  WORKERS_PORT: general(
    z.coerce.number().default(0),
    "Port for worker Prometheus metrics at `/metrics`. A value of `0` selects an unused port. Set a fixed port to collect metrics and publish it if using Docker.",
  ),
  WORKERS_HOST: general(
    z.string().default("127.0.0.1"),
    "Address to listen on for `WORKERS_PORT`. Set a reachable address if you need to connect from outside the container.",
  ),
  WORKERS_ENABLED_WORKERS: general(
    z
      .string()
      .prefault("")
      .transform((val) =>
        val
          .split(",")
          .map((w) => w.trim())
          .filter((w) => w),
      ),
    "Comma-separated list of worker names to enable. If set, only these workers will run. The [available workers](https://github.com/karakeep-app/karakeep/blob/main/apps/workers/index.ts) are `crawler`, `lowPriorityCrawler`, `embeddings`, `inference`, `search`, `adminMaintenance`, `video`, `feed`, `assetPreprocessing`, `webhook`, `ruleEngine`, `backup` and `import`.",
  ),
  WORKERS_DISABLED_WORKERS: general(
    z
      .string()
      .prefault("")
      .transform((val) =>
        val
          .split(",")
          .map((w) => w.trim())
          .filter((w) => w),
      ),
    "Comma separated list of worker names to disable. Takes precedence over `WORKERS_ENABLED_WORKERS`.",
  ),
  LOG_LEVEL: general(
    z.string().default("debug"),
    'The application log level; one of "debug", "info", "warn" (good choice for a production environment), or "error".',
  ),
  DATA_DIR: general(
    z.string().default(""),
    "Directory for the database and, unless `ASSETS_DIR` is set, the assets. The Docker Compose file sets this to `/data`.",
    { required: "Yes" },
  ),
  ASSETS_DIR: general(
    z.string().optional(),
    "The path where crawled assets will be stored.",
    { defaultDescription: "`${DATA_DIR}/assets`" },
  ),
  NEXTAUTH_URL: general(
    z
      .string()
      .url()
      .prefault("http://localhost:3000")
      .transform((s) => s.replace(/\/+$/, "")),
    "The address of your server (e.g. `https://karakeep.example.com`). It's used to build the links in emails and the OAuth callback URL, and an `https` address makes authentication cookies secure-only. Sign-ins from other addresses are controlled by `AUTH_TRUSTED_ORIGINS`.",
    { required: "Yes" },
  ),
  NEXTAUTH_SECRET: general(
    z.string().optional(),
    "Random string used to secure authentication cookies and tokens. Generate one with `openssl rand -base64 36`.",
    { required: "Yes" },
  ),
  AUTH_TRUSTED_ORIGINS: general(
    z
      .string()
      .default("*")
      .transform((val) =>
        val
          .split(",")
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
    "Comma-separated list of origins (e.g. `https://karakeep.example.com`) allowed to sign in and to be redirected to after authentication, on top of `NEXTAUTH_URL`. `*` stands for whatever address the request was sent to, so that Karakeep keeps working when it's reached at an address other than `NEXTAUTH_URL` (e.g. a LAN IP). It doesn't allow other sites. Set it to an empty string to only allow `NEXTAUTH_URL`.",
  ),
  MAX_ASSET_SIZE_MB: general(
    z.coerce.number().default(50),
    "Sets the maximum allowed asset size (in MB) to be uploaded",
  ),
  DISABLE_NEW_RELEASE_CHECK: general(
    stringBool("false"),
    "If set to true, latest release check will be disabled in the admin panel.",
  ),
  ALLOW_SIGNIN_PAGE_INDEXING: general(
    stringBool("false"),
    "By default, robots.txt only lets search engines crawl public lists. If set to true, they can also crawl the home, sign-in and sign-up pages, so that the instance shows up in search results with its title and description. Only useful for instances meant to be found by the public.",
  ),
  RATE_LIMITING_ENABLED: general(
    stringBool("false"),
    "If set to true, API rate limiting will be enabled. Signed-in requests are limited per user; sign-in, sign-up and similar anonymous requests are limited per client IP (see `TRUSTED_PROXIES`), and sign-in and password reset requests also per email.",
  ),
  TRUSTED_PROXIES: general(
    z
      .string()
      .default("none")
      .transform((val) =>
        val
          .split(",")
          .map((p) => p.trim())
          .filter((p) => p),
      )
      .pipe(
        z.array(
          z.union([
            z.literal("private"),
            z.literal("none"),
            z.ipv4(),
            z.ipv6(),
            z.cidrv4(),
            z.cidrv6(),
          ]),
          {
            error:
              'TRUSTED_PROXIES must be a comma-separated list of IPs, CIDR ranges, "private" or "none"',
          },
        ),
      ),
    "Comma-separated IPs or CIDR ranges (e.g. `172.18.0.5`, `173.245.48.0/20`) of the reverse proxies whose `X-Forwarded-For` entries to skip when working out the client IP for rate limiting: the client IP is the right-most entry that isn't one of these. With a single reverse proxy you don't need to set this, since the proxy connecting to Karakeep never appears in the header. Set it when proxies are chained (e.g. Cloudflare Tunnel in front of nginx) to the addresses of the proxies in front of the last one. `private` stands for the loopback and private-network ranges; only use it if clients can't reach your proxies from a private address, since a client on a trusted address can pick the IP it's limited by. `none` trusts no proxies. Only `X-Forwarded-For` is read; other client-IP headers are ignored.",
  ),
  CRAWLER_DOMAIN_RATE_LIMIT_WINDOW_MS: general(
    z.coerce.number().min(1).optional(),
    "Time window in milliseconds for per-domain crawler rate limiting. Set both per-domain limits to enable rate limiting.",
  ),
  CRAWLER_DOMAIN_RATE_LIMIT_MAX_REQUESTS: general(
    z.coerce.number().min(1).optional(),
    "Maximum crawler requests allowed per domain inside the configured window.",
  ),
  DB_WAL_MODE: general(
    stringBool("false"),
    "Enables WAL mode for the sqlite database. This should improve the performance of the database. There's no reason why you shouldn't set this to true unless you're running the db on a network attached drive. This will become the default at some time in the future.",
  ),
  DB_CACHE_SIZE_MB: general(
    z.coerce.number().int().positive().default(16),
    "Size of the SQLite page cache in MB per process. The operating system also caches the database file, so a larger cache mostly helps on slow or network storage.",
  ),
  SEARCH_NUM_WORKERS: general(
    z.coerce.number().default(50),
    "Number of concurrent workers for search indexing tasks. Increase this if you have a high volume of content being indexed for search.",
  ),
  SEARCH_JOB_TIMEOUT_SEC: general(
    z.coerce.number().default(30),
    "How long to wait for a search indexing job to finish before timing out. Increase this if you have large bookmarks with extensive content that takes longer to index.",
  ),
  WEBHOOK_NUM_WORKERS: general(
    z.coerce.number().default(1),
    "Number of concurrent workers for webhook delivery. Increase this if you have multiple webhook endpoints or high webhook traffic.",
  ),
  ASSET_PREPROCESSING_NUM_WORKERS: general(
    z.coerce.number().default(1),
    "Number of concurrent workers for asset preprocessing tasks (image processing, OCR, etc.). Increase this if you have many images or documents that need processing.",
  ),
  ASSET_PREPROCESSING_JOB_TIMEOUT_SEC: general(
    z.coerce.number().default(60),
    "How long to wait for an asset preprocessing job to finish before timing out. Increase this if you have large images or PDFs that take longer to process.",
  ),
  ASSET_PREPROCESSING_PDF_PARSER_MEM_LIMIT_MB: general(
    z.coerce.number().default(1024),
    "Maximum heap size in MB for the subprocess that extracts text from PDFs. If very large PDFs fail with an out-of-memory error, increase this value. The subprocess is isolated so an OOM won't crash the main worker.",
  ),
  RULE_ENGINE_NUM_WORKERS: general(
    z.coerce.number().default(1),
    "Number of concurrent workers for rule engine processing. Increase this if you have complex automation rules that need to be processed quickly.",
  ),
  MAX_RSS_FEEDS_PER_USER: general(
    z.coerce.number().default(1000),
    "The maximum number of RSS feeds a user can create.",
  ),
  MAX_WEBHOOKS_PER_USER: general(
    z.coerce.number().default(100),
    "The maximum number of webhooks a user can create.",
  ),
  NO_COLOR: general(
    z.string().optional().transform(Boolean),
    "Set to any nonempty value to disable colors in log output.",
  ),
  SEARCH_WARM_ON_FOCUS: general(
    stringBool("false"),
    "Send an empty search when the search box receives focus to warm up the search backend before the user starts typing.",
  ),

  // Storage
  ASSET_STORE_S3_ENDPOINT: storage(
    z.string().optional(),
    "The S3 endpoint URL. Required for S3-compatible services like MinIO. **Setting this enables S3 storage**.",
  ),
  ASSET_STORE_S3_REGION: storage(
    z.string().optional(),
    "The S3 region to use.",
    { required: "When using S3" },
  ),
  ASSET_STORE_S3_BUCKET: storage(
    z.string().optional(),
    "The S3 bucket name where assets will be stored.",
    { required: "When using S3" },
  ),
  ASSET_STORE_S3_ACCESS_KEY_ID: storage(
    z.string().optional(),
    "The S3 access key ID. Leave both key variables unset to use the AWS SDK default credential chain.",
  ),
  ASSET_STORE_S3_SECRET_ACCESS_KEY: storage(
    z.string().optional(),
    "The S3 secret access key. Set both key variables or neither.",
  ),
  ASSET_STORE_S3_FORCE_PATH_STYLE: storage(
    stringBool("false"),
    "Whether to force path-style URLs for S3 requests. Set to true for MinIO and other S3-compatible services.",
  ),
  ASSET_STORE_S3_PRESIGNED_URLS: storage(
    stringBool("false"),
    "Let clients download assets directly from S3 using temporary signed URLs.",
  ),

  // Auth
  DISABLE_SIGNUPS: auth(
    stringBool("false"),
    "Disable new signups and hide the signup button. This also blocks the first signup, so create your admin account before enabling it.",
  ),
  DISABLE_PASSWORD_AUTH: auth(
    stringBool("false"),
    "If enabled, only signups and logins using OAuth are allowed and the signup button and login form for local accounts will be disabled in the UI",
  ),
  EMAIL_VERIFICATION_REQUIRED: auth(
    stringBool("false"),
    "Whether email verification is required during user signup. If enabled, users must verify their email address before they can use their account. If you enable this, you must configure SMTP settings.",
  ),
  OAUTH_AUTO_REDIRECT: auth(
    stringBool("false"),
    "If enabled and password authentication is disabled, automatically redirect to the OAuth provider instead of showing the login page. Useful when OAuth is the only authentication method available.",
  ),
  OAUTH_WELLKNOWN_URL: auth(
    z.string().url().optional(),
    'The "wellknown Url" for openid-configuration as provided by the OAuth provider',
  ),
  OAUTH_CLIENT_SECRET: auth(
    z.string().optional(),
    'The "Client Secret" as provided by the OAuth provider. Leave it unset for a public client, which authenticates with PKCE only.',
  ),
  OAUTH_CLIENT_ID: auth(
    z.string().optional(),
    'The "Client ID" as provided by the OAuth provider',
  ),
  OAUTH_SCOPE: auth(
    z.string().default("openid email profile"),
    "Space-separated list of scopes to request.",
  ),
  OAUTH_TOKEN_ENDPOINT_AUTH_METHOD: auth(
    z
      .enum(["client_secret_basic", "client_secret_post"])
      .default("client_secret_basic"),
    "How Karakeep authenticates to the provider's token endpoint. Set it to `client_secret_post` if your provider doesn't support `client_secret_basic`. Ignored when `OAUTH_CLIENT_SECRET` isn't set.",
  ),
  OAUTH_PROVIDER_NAME: auth(
    z.string().default("Custom Provider"),
    'The name of your provider. Will be shown on the signup page as "Sign in with `<name>`"',
  ),
  OAUTH_ALLOW_DANGEROUS_EMAIL_ACCOUNT_LINKING: auth(
    stringBool("false"),
    "Whether existing accounts in karakeep stored in the database should automatically be linked with your OAuth account. Only enable it if you trust the OAuth provider!",
  ),

  // MCP
  MCP_SERVER_ENABLED: mcp(
    stringBool("false"),
    "Serve the [remote MCP server](../integrations/mcp#remote-mcp-server) at `/mcp`. Users connect their MCP clients by signing in with their Karakeep account. `NEXTAUTH_URL` must use HTTPS except on localhost.",
  ),

  // Inference
  OPENAI_API_KEY: inference(
    z.string().optional(),
    "The OpenAI key used for automatic tagging. More on that in [here](../06-administration/03-openai.md).",
  ),
  OPENAI_BASE_URL: inference(
    z.string().url().optional(),
    "If you just want to use OpenAI you don't need to pass this variable. If, however, you want to use some other openai compatible API (e.g. azure openai service), set this to the url of the API.",
  ),
  OPENAI_PROXY_URL: inference(
    z.string().url().optional(),
    "HTTP proxy server URL for OpenAI API requests (e.g., `http://proxy.example.com:8080`).",
  ),
  OPENAI_TIMEOUT_SEC: inference(
    z.coerce.number().positive().optional(),
    "Timeout for OpenAI API requests in seconds. If unset, the OpenAI SDK default of 10 minutes is used. The HTTP headers/body timeouts are set to the same value. Note that the OpenAI SDK retries timed-out requests up to 2 times by default. Increase this alongside `INFERENCE_JOB_TIMEOUT_SEC` when slow inference providers need more time.",
  ),
  OPENAI_SERVICE_TIER: inference(
    z.enum(["auto", "default", "flex"]).optional(),
    "Flex processing provides lower costs in exchange for slower response times and occasional resource unavailability. See [OpenAI Flex Processing](https://platform.openai.com/docs/guides/flex-processing) and [Chat Service Tier](https://platform.openai.com/docs/api-reference/chat/object#chat-object-service_tier) for more details.",
  ),
  OPENAI_REASONING_EFFORT: inference(
    z.enum(["none", "minimal", "low", "medium", "high", "xhigh"]).optional(),
    "Controls the reasoning effort in reasoning models for text inference (image inference uses `OPENAI_IMAGE_REASONING_EFFORT`). See [OpenAI: How Reasoning Works](https://developers.openai.com/api/docs/guides/reasoning#how-reasoning-works). Defaults to `low` with the default `INFERENCE_TEXT_MODEL` and no `OPENAI_BASE_URL` override. Otherwise, the setting is omitted.",
    { defaultDescription: "`low` for the default model" },
  ),
  OPENAI_IMAGE_REASONING_EFFORT: inference(
    z.enum(["none", "minimal", "low", "medium", "high", "xhigh"]).optional(),
    "Controls the reasoning effort for image inference (image tagging and `OCR_USE_LLM`). Separate from `OPENAI_REASONING_EFFORT` because the image model is often a non-reasoning model that rejects the parameter. Defaults to `low` with the default `INFERENCE_IMAGE_MODEL` and no `OPENAI_BASE_URL` override. Otherwise, the setting is omitted.",
    { defaultDescription: "`low` for the default model" },
  ),
  OPENAI_EXTRA_HEADERS: inference(
    openAIExtraHeadersSchema,
    'JSON object of extra HTTP headers to send with text, image and embedding requests to `OPENAI_BASE_URL`, e.g., `\'{"X-Session-Id":"my-session"}\'`. Values must be strings, and they override the headers Karakeep sends by default. If `EMBEDDING_OPENAI_BASE_URL` is set to a different URL, the headers are not sent with embedding requests. Not used with `OLLAMA_BASE_URL`.',
  ),
  OLLAMA_BASE_URL: inference(
    z.string().url().optional(),
    "If you want to use ollama for local inference, set the address of ollama API here.",
  ),
  OLLAMA_KEEP_ALIVE: inference(
    z.string().optional(),
    'Controls how long the model will stay loaded into memory following the request (examples: "5m" for 5 minutes, "-1m" to keep the model loaded indefinitely, "0" to unload the model instantly after processing is complete).',
  ),
  SEMANTIC_SEARCH_ENABLED: inference(
    stringBool("true"),
    "Enables the hybrid and semantic bookmark search modes. `EMBEDDING_ENABLE_AUTO_INDEXING` must also be enabled.",
  ),
  INFERENCE_TEXT_MODEL: inference(
    z.string().default(DEFAULT_TEXT_MODEL),
    "The model to use for text inference. You'll need to change this to some other model if you're using ollama.",
  ),
  INFERENCE_IMAGE_MODEL: inference(
    z.string().default(DEFAULT_IMAGE_MODEL),
    "The model to use for image inference. You'll need to change this to some other model if you're using ollama and that model needs to support vision APIs (e.g. llava).",
  ),
  INFERENCE_AUDIO_MODEL: inference(
    z.string().default("whisper-1"),
    "The speech-to-text model used to transcribe audio (currently only Instagram videos, see `CRAWLER_INSTAGRAM_TRANSCRIBE`). OpenAI-compatible providers only; Ollama has no transcription endpoint, so transcription is skipped there.",
  ),
  EMBEDDING_ENABLE_AUTO_INDEXING: inference(
    optionalStringBool(),
    "Whether bookmark embedding generation and vector indexing are enabled. This is enabled by default if you're using the default OpenAI settings (i.e. no Ollama, no OpenAI base URL override). Otherwise, you need to manually enable it after configuring the embedding model and its dimensions.",
    { defaultDescription: "Enabled with default OpenAI settings" },
  ),
  EMBEDDING_OPENAI_API_KEY: inference(
    z.string().optional(),
    "The API key used for OpenAI-compatible embedding requests. If unset, embedding requests use `OPENAI_API_KEY`.",
    { defaultDescription: "`OPENAI_API_KEY`" },
  ),
  EMBEDDING_OPENAI_BASE_URL: inference(
    z.string().url().optional(),
    "The OpenAI-compatible API base URL used for embedding requests. If unset, embedding requests use `OPENAI_BASE_URL`.",
    { defaultDescription: "`OPENAI_BASE_URL`" },
  ),
  EMBEDDING_TEXT_MODEL: inference(
    z.string().default("text-embedding-3-small"),
    "The model to be used for generating embeddings for the text.",
  ),
  EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE: inference(
    z.coerce.number().int().positive().optional(),
    "Requests this output dimension from embedding models that support configurable dimensions. When set, it must match `EMBEDDING_DIMENSIONS`, or Karakeep will fail to start.",
  ),
  EMBEDDING_CONTEXT_LENGTH: inference(
    z.coerce.number().int().positive().default(8000),
    "The max number of characters that will be passed to the embedding model. If the bookmark content is larger than this size, it will be truncated before embedding generation.",
  ),
  EMBEDDING_DIMENSIONS: inference(
    z.coerce.number().default(1536),
    "The embedding vector dimensions expected by the vector store. This must match the embedding model or provider configuration.",
  ),
  EMBEDDING_NUM_WORKERS: inference(
    z.coerce.number().default(1),
    "Number of concurrent workers for embedding generation and vector indexing tasks. Increase this if you have multiple embedding requests and want to process them in parallel.",
  ),
  EMBEDDING_JOB_TIMEOUT_SEC: inference(
    z.coerce.number().default(60),
    "How long to wait for an embedding generation and vector indexing job to finish before timing out. Increase this if your embedding provider or vector store is slow.",
  ),
  INFERENCE_CONTEXT_LENGTH: inference(
    z.coerce.number().default(2048),
    "The max number of tokens that we'll pass to the inference model. If your content is larger than this size, it'll be truncated to fit. The larger this value, the more of the content will be used in tag inference, but the more expensive the inference will be (money-wise on openAI and resource-wise on ollama). Check the model you're using for its max supported content size.",
  ),
  INFERENCE_MAX_OUTPUT_TOKENS: inference(
    z.coerce.number().default(2048),
    "The maximum number of tokens that the inference model is allowed to generate in its response. This controls the length of AI-generated content like tags and summaries. Increase this if you need longer responses, but be aware that higher values will increase costs (for OpenAI) and processing time.",
  ),
  INFERENCE_USE_MAX_COMPLETION_TOKENS: inference(
    optionalStringBool(),
    "Use `max_completion_tokens` instead of `max_tokens` for OpenAI requests. Enabled by default when `OPENAI_API_KEY` is set without `OPENAI_BASE_URL` or `OLLAMA_BASE_URL`.",
    { defaultDescription: "Enabled with default OpenAI settings" },
  ),
  INFERENCE_LANG: inference(
    z.string().default("english"),
    "The language in which the tags will be generated.",
  ),
  INFERENCE_NUM_WORKERS: inference(
    z.coerce.number().default(1),
    "Number of concurrent workers for AI inference tasks (tagging and summarization). Increase this if you have multiple AI inference requests and want to process them in parallel.",
  ),
  INFERENCE_ENABLE_AUTO_TAGGING: inference(
    stringBool("true"),
    "Whether automatic AI tagging is enabled or disabled.",
  ),
  INFERENCE_ENABLE_AUTO_SUMMARIZATION: inference(
    stringBool("false"),
    "Whether automatic AI summarization is enabled or disabled.",
  ),
  INFERENCE_JOB_TIMEOUT_SEC: inference(
    z.coerce.number().default(30),
    "How long to wait for the inference job to finish before timing out. If you're running ollama without powerful GPUs, you might want to increase the timeout a bit.",
  ),
  INFERENCE_FETCH_TIMEOUT_SEC: inference(
    z.coerce.number().default(300),
    "\\[Ollama Only\\] How long to wait for the ollama server to start responding, and between streamed response chunks. If your ollama server takes longer than the default 5mins to start responding, you might want to increase this timeout.",
  ),
  INFERENCE_SUPPORTS_STRUCTURED_OUTPUT: inference(
    optionalStringBool(),
    "\\[DEPRECATED\\] Whether the inference model supports structured output or not. Use INFERENCE_OUTPUT_SCHEMA instead. Setting this to true translates to INFERENCE_OUTPUT_SCHEMA=structured, and to false translates to INFERENCE_OUTPUT_SCHEMA=plain.",
  ),
  INFERENCE_OUTPUT_SCHEMA: inference(
    z.enum(["structured", "json", "plain"]).default("structured"),
    'Structured is the preferred option, but if your model doesn\'t support it, you can use "json" if your model supports JSON mode, otherwise "plain" which should be supported by all the models but the model might not output the data in the correct format.',
  ),

  // Crawler
  CRAWLER_NUM_WORKERS: crawler(
    z.coerce.number().default(1),
    "Number of allowed concurrent crawling jobs. By default, we're only doing one crawling request at a time to avoid consuming a lot of resources.",
  ),
  BROWSER_WEB_URL: crawler(
    z.string().optional(),
    "The browser's http debugging address. The worker will talk to this endpoint to resolve the debugging console's websocket address. If you already have the websocket address, use `BROWSER_WEBSOCKET_URL` instead. If neither `BROWSER_WEB_URL` nor `BROWSER_WEBSOCKET_URL` are set, the worker will use plain http requests skipping screenshotting and javascript execution.",
  ),
  BROWSER_WEBSOCKET_URL: crawler(
    z.string().optional(),
    "The websocket address of browser's debugging console. If you want to use [browserless](https://browserless.io), use their websocket address here. If neither `BROWSER_WEB_URL` nor `BROWSER_WEBSOCKET_URL` are set, the worker will use plain http requests skipping screenshotting and javascript execution.",
  ),
  BROWSER_CONNECT_ONDEMAND: crawler(
    stringBool("false"),
    "If set to false, the crawler will proactively connect to the browser instance and always maintain an active connection. If set to true, the browser will be launched on demand only whenever a crawling is requested. Set to true if you're using a service that provides you with browser instances on demand.",
  ),
  CRAWLER_DOWNLOAD_BANNER_IMAGE: crawler(
    stringBool("true"),
    "Whether to cache the banner image used in the cards locally or fetch it each time directly from the website. Caching it consumes more storage space, but is more resilient against link rot and rate limits from websites.",
  ),
  CRAWLER_STORE_SCREENSHOT: crawler(
    stringBool("true"),
    "Whether to store a screenshot from the crawled website or not. Screenshots act as a fallback for when we fail to extract an image from a website. You can also view the stored screenshots for any link.",
  ),
  CRAWLER_FULL_PAGE_SCREENSHOT: crawler(
    stringBool("false"),
    "Whether to store a screenshot of the full page or not. Disabled by default, as it can lead to much higher disk usage. If disabled, the screenshot will only include the visible part of the page",
  ),
  CRAWLER_SCREENSHOT_TIMEOUT_SEC: crawler(
    z.coerce.number().default(5),
    "How long to wait for the screenshot finish before timing out. If you are capturing full-page screenshots of long webpages, consider increasing this value.",
  ),
  CRAWLER_STORE_PDF: crawler(
    stringBool("false"),
    "Whether to store a PDF snapshot of the crawled page. Disabled by default, as it can lead to much higher disk usage. When enabled, a PDF version of each crawled page will be captured and stored as an asset, which can be viewed in the bookmark preview.",
  ),
  CRAWLER_FULL_PAGE_ARCHIVE: crawler(
    stringBool("false"),
    "Whether to store a full local copy of the page or not. Disabled by default, as it can lead to much higher disk usage. If disabled, only the readable text of the page is archived.",
  ),
  CRAWLER_FULL_PAGE_ARCHIVE_MAX_SIZE_MB: crawler(
    z.coerce.number().default(0),
    "Maximum size in MB for a stored full-page archive. Archives larger than this are discarded instead of saved, since media-rich pages can produce 1GB+ files that never render. 0 disables the limit.",
  ),
  CRAWLER_JOB_TIMEOUT_SEC: crawler(
    z.coerce.number().default(60),
    "How long to wait for the crawler job to finish before timing out. If you have a slow internet connection or a low powered device, you might want to bump this up a bit",
  ),
  CRAWLER_NAVIGATE_TIMEOUT_SEC: crawler(
    z.coerce.number().default(30),
    "How long to spend navigating to the page (along with its redirects). Increase this if you have a slow internet connection",
  ),
  CRAWLER_CHALLENGE_WAIT_SEC: crawler(
    z.coerce.number().default(15),
    'When a page turns out to be a bot-protection challenge that clears by itself (e.g. Cloudflare\'s "Just a moment..." page), how long to wait for it to clear before capturing the page. Set to `0` to disable.',
  ),
  CRAWLER_BROWSER_TIMEZONE: crawler(
    z
      .string()
      .refine(
        (tz) => {
          try {
            new Intl.DateTimeFormat("en-US", { timeZone: tz });
            return true;
          } catch {
            return false;
          }
        },
        { message: "must be a valid IANA timezone (e.g. America/New_York)" },
      )
      .optional(),
    "IANA timezone (e.g. `America/New_York`) that the crawler's browser reports to websites. Bot-protection services flag browsers whose timezone doesn't match their IP's location, so if you crawl through a proxy, set this to the proxy's location. When not set, the browser uses its own timezone (usually UTC in containers).",
  ),
  CRAWLER_PREFLIGHT_USER_AGENT: crawler(
    z.string().optional(),
    "The `User-Agent` header to send on the crawler's preflight request (the plain HTTP request that determines a link's content type and extracts early preview metadata before the full crawl). If not set, no `User-Agent` header is sent.",
  ),
  CRAWLER_PARSE_TIMEOUT_SEC: crawler(
    z.coerce.number().default(60),
    "How long to wait for the HTML parsing subprocess (metadata extraction + readable-content extraction) to finish before timing out.",
  ),
  CRAWLER_PARSER_MEM_LIMIT_MB: crawler(
    z.coerce.number().default(512),
    "Maximum heap size in MB for the HTML parsing subprocess. If the parser OOMs on large pages, increase this value. The subprocess is isolated so an OOM won't crash the main worker.",
  ),
  CRAWLER_VIDEO_DOWNLOAD: crawler(
    stringBool("false"),
    "Whether to download videos from the page or not (using yt-dlp)",
  ),
  CRAWLER_INSTAGRAM_ENABLED: crawler(
    stringBool("false"),
    "When enabled, Instagram post/reel URLs are read from Instagram's own page instead of the normal browser crawl: the caption, author, date and every image and video in the post become the bookmark's searchable content. Public posts need no cookies. yt-dlp (with any cookies in `CRAWLER_YTDLP_ARGS`) is only used as a fallback when the page carries no post data.",
  ),
  CRAWLER_INSTAGRAM_TRANSCRIBE: crawler(
    stringBool("false"),
    "Transcribe the videos of an Instagram post (reels, and videos inside carousels) with the inference provider's speech-to-text (`INFERENCE_AUDIO_MODEL`). Requires ffmpeg. Costs one transcription call per video.",
  ),
  CRAWLER_INSTAGRAM_TRANSCRIBE_MAX_DURATION_SEC: crawler(
    z.coerce
      .number()
      .positive()
      .default(15 * 60),
    "Only the first N seconds of each video are transcribed, which bounds the cost of a long video.",
  ),
  CRAWLER_INSTAGRAM_DESCRIBE_IMAGES: crawler(
    stringBool("false"),
    "Run each image of an Instagram post through the LLM OCR prompt (`INFERENCE_IMAGE_MODEL`) so the text on slide-style posts becomes searchable. Instagram's own alt text is always stored, with or without this flag. Costs one image inference call per image.",
  ),
  CRAWLER_INSTAGRAM_MAX_IMAGES: crawler(
    z.coerce.number().int().positive().default(10),
    "Cap on the number of images per post sent to the model when `CRAWLER_INSTAGRAM_DESCRIBE_IMAGES` is on. Alt text is kept for the rest.",
  ),
  CRAWLER_INSTAGRAM_OCR_DETAIL: crawler(
    z.enum(["low", "high", "auto"]).default("low"),
    "Vision detail for Instagram image OCR: `low`, `high` or `auto`. `low` is ~85 tokens per image and misses small text on dense slides; `high` reads them but costs roughly 10× per image. Applies to OpenAI-compatible vision APIs only; Ollama ignores it.",
  ),
  CRAWLER_INSTAGRAM_HEADERS_JSON: crawler(
    instagramHeadersSchema,
    "JSON object of request headers merged over the built-in browser-like set used to read Instagram pages. Lets you refresh the User-Agent / client hints without a rebuild when Instagram stops serving post data.",
  ),
  CRAWLER_VIDEO_DOWNLOAD_MAX_SIZE: crawler(
    z.coerce.number().default(50),
    "The maximum file size for the downloaded video. The quality will be chosen accordingly. Use -1 to disable the limit.",
  ),
  CRAWLER_VIDEO_DOWNLOAD_TIMEOUT_SEC: crawler(
    z.coerce.number().default(10 * 60),
    "How long to wait for the video download to finish",
  ),
  CRAWLER_VIDEO_DOWNLOAD_ON_DEMAND: crawler(
    optionalStringBool(),
    'Whether users can explicitly download the video of a single link bookmark (using yt-dlp) through the "Preserve Video" action. Defaults to the value of `CRAWLER_VIDEO_DOWNLOAD`, but can be set independently (e.g. enable on-demand downloads while keeping automatic downloads off). The size and timeout limits above still apply.',
    { defaultDescription: "`CRAWLER_VIDEO_DOWNLOAD`" },
  ),
  CRAWLER_ENABLE_ADBLOCKER: crawler(
    stringBool("true"),
    "Whether to enable an adblocker in the crawler or not. If you're facing troubles downloading the adblocking lists on worker startup, you can disable this.",
  ),
  CRAWLER_ENABLE_AUTOCONSENT: crawler(
    stringBool("true"),
    "Whether to automatically opt out of supported consent dialogs during browser-based crawls. When a consent management platform is detected, the crawler waits up to 3 seconds for the opt-out to finish before extracting content and capturing page assets. Set to `false` to disable this behavior.",
  ),
  CRAWLER_YTDLP_ARGS: crawler(
    z
      .string()
      .prefault("")
      .transform((t) => t.split("%%").filter((a) => a)),
    "Include additional yt-dlp arguments to be passed at crawl time separated by %%: https://github.com/yt-dlp/yt-dlp?tab=readme-ov-file#general-options",
  ),
  CRAWLER_MONOLITH_TIMEOUT_SEC: crawler(
    z.coerce.number().default(5),
    "How long to let monolith run when archiving the full page before timing out (in seconds). Increase this if bookmarks from slow servers frequently fail to archive. Monolith's own default is 120 seconds.",
  ),
  CRAWLER_MONOLITH_ARGS: crawler(
    z
      .string()
      .prefault("")
      .transform((t) => t.split("%%").filter((a) => a)),
    "Include additional monolith arguments to be passed when archiving a full page, separated by `%%`. For example, `--no-fonts%%--no-audio%%--no-video` to exclude web fonts, audio, and video from archives. Do not re-specify `-t`, `-b`, or `-o` as these are managed internally. See [monolith options](https://github.com/Y2Z/monolith#command-line-options).",
  ),
  BROWSER_COOKIE_PATH: crawler(
    z.string().optional(),
    'Path to a JSON file containing cookies to be loaded into the browser context. The file should be an array of cookie objects, each with name and value (required), and optional fields like domain, path, expires, httpOnly, secure, and sameSite (e.g., `[{"name": "session", "value": "xxx", "domain": ".example.com"}`]).',
  ),
  HTML_CONTENT_SIZE_INLINE_THRESHOLD_BYTES: crawler(
    z.coerce.number().default(5 * 1024),
    "The thresholds in bytes after which larger assets will be stored in the assetdb (folder/s3) instead of inline in the database.",
  ),

  // OCR
  OCR_CACHE_DIR: ocr(
    z.string().optional(),
    "The dir where tesseract will download its models. By default, those models are not persisted and stored in the OS' temp dir.",
    { defaultDescription: "OS temp directory" },
  ),
  OCR_LANGS: ocr(
    z
      .string()
      .prefault("eng")
      .transform((val) => val.split(",")),
    "Comma separated list of the language codes that you want tesseract to support. You can find the language codes [here](https://tesseract-ocr.github.io/tessdoc/Data-Files-in-different-versions.html). Set to empty string to disable OCR.",
  ),
  OCR_CONFIDENCE_THRESHOLD: ocr(
    z.coerce.number().default(50),
    "A number between 0 and 100 indicating the minimum acceptable confidence from tessaract. If tessaract's confidence is lower than this value, extracted text won't be stored.",
  ),
  OCR_USE_LLM: ocr(
    stringBool("false"),
    "If set to true, uses the configured inference model (OpenAI or Ollama) for OCR instead of Tesseract. This can provide better results for complex images but requires a configured inference provider (`OPENAI_API_KEY` or `OLLAMA_BASE_URL`). Falls back to Tesseract if no inference provider is configured.",
  ),

  // Webhook
  WEBHOOK_TIMEOUT_SEC: webhook(
    z.coerce.number().default(5),
    "The timeout for the webhook request in seconds.",
  ),
  WEBHOOK_RETRY_TIMES: webhook(
    z.coerce.number().int().min(0).default(3),
    "The number of times to retry the webhook request.",
  ),

  // SMTP
  SMTP_HOST: smtp(
    z.string().optional(),
    "The SMTP server hostname or IP address. Required if you want to enable email functionality.",
    { required: "For email verification" },
  ),
  SMTP_PORT: smtp(
    z.coerce.number().optional().default(587),
    "The SMTP server port. Common values are 587 (STARTTLS), 465 (SSL/TLS), or 25 (unencrypted).",
  ),
  SMTP_SECURE: smtp(
    stringBool("false"),
    "Whether to use SSL/TLS encryption. Set to true for port 465, false for port 587 with STARTTLS.",
  ),
  SMTP_USER: smtp(
    z.string().optional(),
    "The username for SMTP authentication. Usually your email address.",
  ),
  SMTP_PASSWORD: smtp(
    z.string().optional(),
    "The password for SMTP authentication. For services like Gmail, use an app-specific password.",
  ),
  SMTP_FROM: smtp(
    z.string().optional(),
    'The "from" email address that will appear in sent emails. This should be a valid email address.',
  ),

  // Proxy
  CRAWLER_HTTP_PROXY: proxy(
    z
      .string()
      .transform((val) =>
        val
          .split(",")
          .map((p) => p.trim())
          .filter((p) => p),
      )
      .optional(),
    "HTTP proxy server URL for outgoing HTTP requests (e.g., `http://proxy.example.com:8080`). You can pass multiple comma separated proxies and the used one will be chosen at random. The proxy is used for crawling, RSS feed fetches and webhooks.",
  ),
  CRAWLER_HTTPS_PROXY: proxy(
    z
      .string()
      .transform((val) =>
        val
          .split(",")
          .map((p) => p.trim())
          .filter((p) => p),
      )
      .optional(),
    "HTTPS proxy server URL for outgoing HTTPS requests (e.g., `http://proxy.example.com:8080`). You can pass multiple comma separated proxies and the used one will be chosen at random. The proxy is used for crawling, RSS feed fetches and webhooks.",
  ),
  CRAWLER_NO_PROXY: proxy(
    z
      .string()
      .transform((val) =>
        val
          .split(",")
          .map((p) => p.trim())
          .filter((p) => p),
      )
      .optional(),
    "Comma-separated list of hostnames/IPs that should bypass the proxy (e.g., `localhost,127.0.0.1,.local`)",
  ),
  CRAWLER_ALLOWED_INTERNAL_HOSTNAMES: proxy(
    z
      .string()
      .transform((val) =>
        val
          .split(",")
          .map((p) => p.trim())
          .filter((p) => p),
      )
      .optional(),
    "By default, Karakeep blocks worker-initiated requests whose DNS resolves to private, loopback, link-local, or Tailscale CGNAT IP addresses. Use this to allowlist specific hostnames for internal access (e.g., `internal.company.com`, `app-name.local`). Supports domain wildcards by prefixing with a dot (e.g., `.internal.company.com`, `.<tailnet-name>.ts.net`). Passing `.` allowlists all domains. Note: Internal IP validation is bypassed when a proxy is configured for the URL as the local DNS resolver won't necessarily be the same as the one used by the proxy.",
  ),
  CRAWLER_IP_VALIDATION_DNS_RESOLVER_TIMEOUT_SEC: proxy(
    z.coerce.number().default(1),
    "Timeout (in seconds) for the DNS lookups Karakeep performs to check whether a crawled hostname resolves to an internal IP address. Increase this if your DNS resolver is slow and valid URLs fail to crawl.",
  ),

  // Monitoring
  OTEL_TRACING_ENABLED: monitoring(
    stringBool("false"),
    "Set to `true` to enable OpenTelemetry tracing. When disabled, all tracing operations are no-ops.",
  ),
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: monitoring(
    z.string().url().optional(),
    "The OTLP HTTP endpoint to send traces to (e.g., `http://jaeger:4318/v1/traces` or `http://otel-collector:4318/v1/traces`). If not set, traces are logged to the console.",
  ),
  OTEL_SERVICE_NAME: monitoring(
    z.string().default("karakeep"),
    "The service name that will appear in your tracing backend. The actual service name will include a suffix (e.g., `karakeep-api`, `karakeep-workers`).",
  ),
  OTEL_SAMPLE_RATE: monitoring(
    z.coerce.number().min(0).max(1).default(1.0),
    "The sampling rate for traces, between 0.0 and 1.0. A value of 1.0 means all traces are sampled, while 0.1 means only 10% of traces are sampled. Lower values reduce overhead and storage costs in production.",
  ),
  EVENT_LOGS_ENABLED: monitoring(
    stringBool("false"),
    "Set to `true` to enable structured event logging. Event logs log various interesting events that happens through the system (e.g. login, bookmark creation, etc). Those can be very chatty. When enabled, they'll get logged to the console unless OTEL logs exporter is enabled.",
  ),
  OTEL_EVENT_LOGS_EXPORT_ENABLED: monitoring(
    stringBool("false"),
    "Set to `true` to export event logs via OpenTelemetry OTLP. Requires `EVENT_LOGS_ENABLED=true` and `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` to be set.",
  ),
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: monitoring(
    z.string().url().optional(),
    "The OTLP HTTP endpoint to send event logs to (e.g., `http://otel-collector:4318/v1/logs`).",
    { required: "With OTLP event log export" },
  ),
  PROMETHEUS_AUTH_TOKEN: monitoring(
    z.string().optional(),
    "Set a bearer token for `/api/metrics` to enable Prometheus metrics collection. If unset, Karakeep generates a random token at startup. Use only characters allowed in bearer tokens.",
    { defaultDescription: "Random" },
  ),

  // Internal, legacy and hosted-service settings.
  API_URL: hidden(z.string().url().default("http://localhost:3000")),
  CHAT_ENABLED: hidden(stringBool("false")),
  CHAT_MODEL: hidden(z.string().optional()),
  CRAWLER_HEADLESS_BROWSER: hidden(stringBool("true")),
  DEMO_MODE: hidden(stringBool("false")),
  DEMO_MODE_EMAIL: hidden(z.string().optional()),
  DEMO_MODE_PASSWORD: hidden(z.string().optional()),
  DEGRADED_MODE: hidden(stringBool("false")),
  REDIS_URL: hidden(z.string().url().optional()),
  TURNSTILE_SITE_KEY: hidden(z.string().optional()),
  TURNSTILE_SECRET_KEY: hidden(z.string().optional()),
  TERMS_OF_SERVICE_URL: hidden(z.string().url().optional()),
  PRIVACY_POLICY_URL: hidden(z.string().url().optional()),
  PROBLEM_REPORTS_EMAIL: hidden(z.string().email().optional()),
  SANDBOX_REMOTE_SERVER_ENABLED: hidden(stringBool("false")),
  SANDBOX_REMOTE_URL: hidden(z.string().url().optional()),
  SANDBOX_REMOTE_TOKEN: hidden(
    z
      .string()
      // It's sent as a bearer token, so it must use the bearer token alphabet.
      .regex(
        /^[A-Za-z0-9._~+/-]+=*$/,
        "SANDBOX_REMOTE_TOKEN can only contain letters, digits and . _ ~ + / - (optionally followed by =)",
      )
      .optional(),
  ),
  SERVER_VERSION: hidden(z.string().optional()),
  CHANGELOG_VERSION: hidden(z.string().optional()),
  USING_LEGACY_SEPARATE_CONTAINERS: hidden(stringBool("false")),
  STRIPE_SECRET_KEY: hidden(z.string().optional()),
  STRIPE_PUBLISHABLE_KEY: hidden(z.string().optional()),
  STRIPE_WEBHOOK_SECRET: hidden(z.string().optional()),
  STRIPE_PRICE_ID: hidden(z.string().optional()),
  STRIPE_YEARLY_PRICE_ID: hidden(z.string().optional()),
  STRIPE_API_BASE_URL: hidden(
    z
      .string()
      .url()
      .refine(
        (s) => {
          const url = new URL(s);
          return (
            (url.protocol === "http:" || url.protocol === "https:") &&
            url.pathname === "/" &&
            !url.search &&
            !url.hash
          );
        },
        {
          message:
            "STRIPE_API_BASE_URL must be an http(s) origin without a path, query, or hash",
        },
      )
      .optional(),
  ),
  REFERRALS_ENABLED: hidden(stringBool("false")),
  REFERRALS_REWARD_CHECK_INTERVAL_SEC: hidden(
    z.coerce.number().int().positive().optional(),
  ),
  REVENUECAT_PROJECT_ID: hidden(z.string().optional()),
  REVENUECAT_SECRET_API_KEY: hidden(z.string().optional()),
  REVENUECAT_WEBHOOK_AUTH_TOKEN: hidden(z.string().optional()),
  REVENUECAT_ENTITLEMENT_ID: hidden(z.string().default("pro")),
  // App Store review and TestFlight purchase in the sandbox against the
  // production server, so sandbox purchases need to grant the paid tier
  // unless explicitly disabled.
  REVENUECAT_ALLOW_SANDBOX_PURCHASES: hidden(stringBool("true")),
  // The platforms whose mobile apps offer purchases (e.g. "ios,android").
  // None by default, so app builds can ship before billing gets enabled.
  REVENUECAT_PURCHASE_PLATFORMS: hidden(
    z
      .string()
      .prefault("")
      .transform((val) =>
        val
          .split(",")
          .map((p) => p.trim())
          .filter((p) => p),
      )
      .pipe(z.array(z.enum(["ios", "android"]))),
  ),
  FREE_QUOTA_BOOKMARK_LIMIT: hidden(z.coerce.number().optional()),
  FREE_QUOTA_ASSET_SIZE_BYTES: hidden(z.coerce.number().optional()),
  FREE_BROWSER_CRAWLING_ENABLED: hidden(optionalStringBool()),
  PAID_QUOTA_BOOKMARK_LIMIT: hidden(z.coerce.number().optional()),
  PAID_QUOTA_ASSET_SIZE_BYTES: hidden(z.coerce.number().optional()),
  PAID_BROWSER_CRAWLING_ENABLED: hidden(optionalStringBool()),
});
