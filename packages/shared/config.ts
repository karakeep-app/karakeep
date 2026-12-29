import crypto from "node:crypto";
import path from "path";
import { z } from "zod";

import {
  allEnv,
  DEFAULT_TEXT_MODEL,
  DEFAULT_IMAGE_MODEL,
} from "./configSchema";

const serverConfigSchema = allEnv.transform((val, ctx) => {
  const obj = {
    port: val.PORT,
    workers: {
      host: val.WORKERS_HOST,
      port: val.WORKERS_PORT,
      enabledWorkers: val.WORKERS_ENABLED_WORKERS,
      disabledWorkers: val.WORKERS_DISABLED_WORKERS,
    },
    apiUrl: val.API_URL,
    publicUrl: val.NEXTAUTH_URL,
    publicApiUrl: `${val.NEXTAUTH_URL}/api`,
    signingSecret: () => {
      if (!val.NEXTAUTH_SECRET) {
        throw new Error("NEXTAUTH_SECRET is not set");
      }
      return val.NEXTAUTH_SECRET;
    },
    auth: {
      disableSignups: val.DISABLE_SIGNUPS,
      disablePasswordAuth: val.DISABLE_PASSWORD_AUTH,
      emailVerificationRequired: val.EMAIL_VERIFICATION_REQUIRED,
      trustedOrigins: val.AUTH_TRUSTED_ORIGINS,
      oauth: {
        autoRedirect: val.OAUTH_AUTO_REDIRECT,
        allowDangerousEmailAccountLinking:
          val.OAUTH_ALLOW_DANGEROUS_EMAIL_ACCOUNT_LINKING,
        wellKnownUrl: val.OAUTH_WELLKNOWN_URL,
        clientSecret: val.OAUTH_CLIENT_SECRET,
        clientId: val.OAUTH_CLIENT_ID,
        scope: val.OAUTH_SCOPE,
        tokenEndpointAuthMethod: val.OAUTH_TOKEN_ENDPOINT_AUTH_METHOD,
        name: val.OAUTH_PROVIDER_NAME,
      },
      mcp: {
        enabled: val.MCP_SERVER_ENABLED,
      },
      turnstile: {
        enabled: val.TURNSTILE_SITE_KEY !== undefined,
        siteKey: val.TURNSTILE_SITE_KEY,
        secretKey: val.TURNSTILE_SECRET_KEY,
      },
    },
    email: {
      smtp: val.SMTP_HOST
        ? {
            host: val.SMTP_HOST,
            port: val.SMTP_PORT,
            secure: val.SMTP_SECURE,
            user: val.SMTP_USER,
            password: val.SMTP_PASSWORD,
            from: val.SMTP_FROM,
          }
        : undefined,
    },
    problemReports: {
      enabled: !!val.PROBLEM_REPORTS_EMAIL,
      email: val.PROBLEM_REPORTS_EMAIL,
    },
    inference: {
      isConfigured: !!val.OPENAI_API_KEY || !!val.OLLAMA_BASE_URL,
      numWorkers: val.INFERENCE_NUM_WORKERS,
      jobTimeoutSec: val.INFERENCE_JOB_TIMEOUT_SEC,
      fetchTimeoutSec: val.INFERENCE_FETCH_TIMEOUT_SEC,
      openAIApiKey: val.OPENAI_API_KEY,
      openAIBaseUrl: val.OPENAI_BASE_URL,
      openAIProxyUrl: val.OPENAI_PROXY_URL,
      openAITimeoutSec: val.OPENAI_TIMEOUT_SEC,
      openAIServiceTier: val.OPENAI_SERVICE_TIER,
      // Default to low effort only for our default models on OpenAI itself, as
      // non-reasoning models and other providers may reject the parameter.
      openAIReasoningEffort:
        val.OPENAI_REASONING_EFFORT ??
        (!val.OPENAI_BASE_URL && val.INFERENCE_TEXT_MODEL === DEFAULT_TEXT_MODEL
          ? ("low" as const)
          : undefined),
      openAIImageReasoningEffort:
        val.OPENAI_IMAGE_REASONING_EFFORT ??
        (!val.OPENAI_BASE_URL &&
        val.INFERENCE_IMAGE_MODEL === DEFAULT_IMAGE_MODEL
          ? ("low" as const)
          : undefined),
      openAIExtraHeaders: val.OPENAI_EXTRA_HEADERS,
      ollamaBaseUrl: val.OLLAMA_BASE_URL,
      ollamaKeepAlive: val.OLLAMA_KEEP_ALIVE,
      chatModel: val.CHAT_MODEL ?? val.INFERENCE_TEXT_MODEL,
      textModel: val.INFERENCE_TEXT_MODEL,
      imageModel: val.INFERENCE_IMAGE_MODEL,
      audioModel: val.INFERENCE_AUDIO_MODEL,
      inferredTagLang: val.INFERENCE_LANG,
      contextLength: val.INFERENCE_CONTEXT_LENGTH,
      maxOutputTokens: val.INFERENCE_MAX_OUTPUT_TOKENS,
      // The new default model (5.6 series) requires this being set to true.
      // So if someone explicitly sets it to false, we'll respect that. If
      // someone using the default openai based configuration, we'll default
      // to true.
      useMaxCompletionTokens:
        val.INFERENCE_USE_MAX_COMPLETION_TOKENS !== undefined
          ? val.INFERENCE_USE_MAX_COMPLETION_TOKENS
          : !val.OLLAMA_BASE_URL && !val.OPENAI_BASE_URL && !!val.OPENAI_API_KEY
            ? true
            : false,
      outputSchema:
        val.INFERENCE_SUPPORTS_STRUCTURED_OUTPUT !== undefined
          ? val.INFERENCE_SUPPORTS_STRUCTURED_OUTPUT
            ? ("structured" as const)
            : ("plain" as const)
          : val.INFERENCE_OUTPUT_SCHEMA,
      enableAutoTagging: val.INFERENCE_ENABLE_AUTO_TAGGING,
      enableAutoSummarization: val.INFERENCE_ENABLE_AUTO_SUMMARIZATION,
    },
    chat: {
      enabled: val.CHAT_ENABLED,
    },
    experimentalFeatures: {
      semanticSearch: val.SEMANTIC_SEARCH_ENABLED,
    },
    embedding: {
      isConfigured:
        !!val.OPENAI_API_KEY ||
        !!val.OLLAMA_BASE_URL ||
        !!val.EMBEDDING_OPENAI_BASE_URL,
      enableAutoIndexing:
        val.EMBEDDING_ENABLE_AUTO_INDEXING === undefined
          ? // Enabled by default if using the default inference configuration (based on OpenAI models)
            !val.OLLAMA_BASE_URL && !val.OPENAI_BASE_URL && !!val.OPENAI_API_KEY
          : val.EMBEDDING_ENABLE_AUTO_INDEXING,
      openAIApiKey: val.EMBEDDING_OPENAI_API_KEY,
      openAIBaseUrl: val.EMBEDDING_OPENAI_BASE_URL,
      textModel: val.EMBEDDING_TEXT_MODEL,
      textModelDimensionOverride: val.EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE,
      dimensions: val.EMBEDDING_DIMENSIONS,
      contextLength: val.EMBEDDING_CONTEXT_LENGTH,
      numWorkers: val.EMBEDDING_NUM_WORKERS,
      jobTimeoutSec: val.EMBEDDING_JOB_TIMEOUT_SEC,
    },
    crawler: {
      numWorkers: val.CRAWLER_NUM_WORKERS,
      headlessBrowser: val.CRAWLER_HEADLESS_BROWSER,
      browserWebUrl: val.BROWSER_WEB_URL,
      browserWebSocketUrl: val.BROWSER_WEBSOCKET_URL,
      browserConnectOnDemand: val.BROWSER_CONNECT_ONDEMAND,
      browserCookiePath: val.BROWSER_COOKIE_PATH,
      jobTimeoutSec: val.CRAWLER_JOB_TIMEOUT_SEC,
      navigateTimeoutSec: val.CRAWLER_NAVIGATE_TIMEOUT_SEC,
      challengeWaitSec: val.CRAWLER_CHALLENGE_WAIT_SEC,
      browserTimezone: val.CRAWLER_BROWSER_TIMEZONE,
      downloadBannerImage: val.CRAWLER_DOWNLOAD_BANNER_IMAGE,
      storeScreenshot: val.CRAWLER_STORE_SCREENSHOT,
      fullPageScreenshot: val.CRAWLER_FULL_PAGE_SCREENSHOT,
      storePdf: val.CRAWLER_STORE_PDF,
      fullPageArchive: val.CRAWLER_FULL_PAGE_ARCHIVE,
      fullPageArchiveMaxSizeMb: val.CRAWLER_FULL_PAGE_ARCHIVE_MAX_SIZE_MB,
      downloadVideo: val.CRAWLER_VIDEO_DOWNLOAD,
      instagramEnabled: val.CRAWLER_INSTAGRAM_ENABLED,
      instagramTranscribe: val.CRAWLER_INSTAGRAM_TRANSCRIBE,
      instagramTranscribeMaxDurationSec:
        val.CRAWLER_INSTAGRAM_TRANSCRIBE_MAX_DURATION_SEC,
      instagramDescribeImages: val.CRAWLER_INSTAGRAM_DESCRIBE_IMAGES,
      instagramMaxImages: val.CRAWLER_INSTAGRAM_MAX_IMAGES,
      instagramOcrDetail: val.CRAWLER_INSTAGRAM_OCR_DETAIL,
      instagramHeaders: val.CRAWLER_INSTAGRAM_HEADERS_JSON,
      maxVideoDownloadSize: val.CRAWLER_VIDEO_DOWNLOAD_MAX_SIZE,
      downloadVideoTimeout: val.CRAWLER_VIDEO_DOWNLOAD_TIMEOUT_SEC,
      downloadVideoOnDemand:
        val.CRAWLER_VIDEO_DOWNLOAD_ON_DEMAND ?? val.CRAWLER_VIDEO_DOWNLOAD,
      enableAdblocker: val.CRAWLER_ENABLE_ADBLOCKER,
      enableAutoconsent: val.CRAWLER_ENABLE_AUTOCONSENT,
      ytDlpArguments: val.CRAWLER_YTDLP_ARGS,
      monolithTimeoutSec: val.CRAWLER_MONOLITH_TIMEOUT_SEC,
      monolithArguments: val.CRAWLER_MONOLITH_ARGS,
      parserMemLimitMb: val.CRAWLER_PARSER_MEM_LIMIT_MB,
      parseTimeoutSec: val.CRAWLER_PARSE_TIMEOUT_SEC,
      screenshotTimeoutSec: val.CRAWLER_SCREENSHOT_TIMEOUT_SEC,
      htmlContentSizeThreshold: val.HTML_CONTENT_SIZE_INLINE_THRESHOLD_BYTES,
      ipValidation: {
        dnsResolverTimeoutSec:
          val.CRAWLER_IP_VALIDATION_DNS_RESOLVER_TIMEOUT_SEC,
      },
      domainRatelimiting:
        val.CRAWLER_DOMAIN_RATE_LIMIT_WINDOW_MS !== undefined &&
        val.CRAWLER_DOMAIN_RATE_LIMIT_MAX_REQUESTS !== undefined
          ? {
              windowMs: val.CRAWLER_DOMAIN_RATE_LIMIT_WINDOW_MS,
              maxRequests: val.CRAWLER_DOMAIN_RATE_LIMIT_MAX_REQUESTS,
            }
          : null,
      preflightUserAgent: val.CRAWLER_PREFLIGHT_USER_AGENT,
    },
    sandbox: {
      serverEnabled: val.SANDBOX_REMOTE_SERVER_ENABLED,
      url: val.SANDBOX_REMOTE_URL,
      token: val.SANDBOX_REMOTE_TOKEN,
    },
    ocr: {
      langs: val.OCR_LANGS,
      cacheDir: val.OCR_CACHE_DIR,
      confidenceThreshold: val.OCR_CONFIDENCE_THRESHOLD,
      useLLM: val.OCR_USE_LLM,
    },
    search: {
      numWorkers: val.SEARCH_NUM_WORKERS,
      jobTimeoutSec: val.SEARCH_JOB_TIMEOUT_SEC,
      warmOnFocus: val.SEARCH_WARM_ON_FOCUS,
    },
    logLevel: val.LOG_LEVEL,
    logNoColor: val.NO_COLOR,
    demoMode: val.DEMO_MODE
      ? {
          email: val.DEMO_MODE_EMAIL,
          password: val.DEMO_MODE_PASSWORD,
        }
      : undefined,
    degradedMode: val.DEGRADED_MODE,
    dataDir: val.DATA_DIR,
    assetsDir: val.ASSETS_DIR ?? path.join(val.DATA_DIR, "assets"),
    maxAssetSizeMb: val.MAX_ASSET_SIZE_MB,
    legal: {
      termsOfServiceUrl: val.TERMS_OF_SERVICE_URL,
      privacyPolicyUrl: val.PRIVACY_POLICY_URL,
    },
    allowSigninPageIndexing: val.ALLOW_SIGNIN_PAGE_INDEXING,
    serverVersion: val.SERVER_VERSION,
    changelogVersion: val.CHANGELOG_VERSION,
    disableNewReleaseCheck: val.DISABLE_NEW_RELEASE_CHECK,
    usingLegacySeparateContainers: val.USING_LEGACY_SEPARATE_CONTAINERS,
    webhook: {
      timeoutSec: val.WEBHOOK_TIMEOUT_SEC,
      retryTimes: val.WEBHOOK_RETRY_TIMES,
      numWorkers: val.WEBHOOK_NUM_WORKERS,
      maxWebhooksPerUser: val.MAX_WEBHOOKS_PER_USER,
    },
    feeds: {
      maxRssFeedsPerUser: val.MAX_RSS_FEEDS_PER_USER,
    },
    proxy: {
      httpProxy: val.CRAWLER_HTTP_PROXY,
      httpsProxy: val.CRAWLER_HTTPS_PROXY,
      noProxy: val.CRAWLER_NO_PROXY,
    },
    allowedInternalHostnames: val.CRAWLER_ALLOWED_INTERNAL_HOSTNAMES,
    assetPreprocessing: {
      numWorkers: val.ASSET_PREPROCESSING_NUM_WORKERS,
      jobTimeoutSec: val.ASSET_PREPROCESSING_JOB_TIMEOUT_SEC,
      pdfParserMemLimitMb: val.ASSET_PREPROCESSING_PDF_PARSER_MEM_LIMIT_MB,
    },
    ruleEngine: {
      numWorkers: val.RULE_ENGINE_NUM_WORKERS,
    },
    assetStore: {
      type: val.ASSET_STORE_S3_ENDPOINT
        ? ("s3" as const)
        : ("filesystem" as const),
      s3: {
        endpoint: val.ASSET_STORE_S3_ENDPOINT,
        region: val.ASSET_STORE_S3_REGION,
        bucket: val.ASSET_STORE_S3_BUCKET,
        accessKeyId: val.ASSET_STORE_S3_ACCESS_KEY_ID,
        secretAccessKey: val.ASSET_STORE_S3_SECRET_ACCESS_KEY,
        forcePathStyle: val.ASSET_STORE_S3_FORCE_PATH_STYLE,
        presignedUrls: val.ASSET_STORE_S3_PRESIGNED_URLS,
      },
    },
    prometheus: {
      enabled: val.PROMETHEUS_AUTH_TOKEN !== undefined,
      metricsToken:
        val.PROMETHEUS_AUTH_TOKEN ?? crypto.randomBytes(64).toString("hex"),
    },
    rateLimiting: {
      enabled: val.RATE_LIMITING_ENABLED,
    },
    trustedProxies: val.TRUSTED_PROXIES,
    redis: {
      url: val.REDIS_URL,
    },
    stripe: {
      secretKey: val.STRIPE_SECRET_KEY,
      publishableKey: val.STRIPE_PUBLISHABLE_KEY,
      webhookSecret: val.STRIPE_WEBHOOK_SECRET,
      priceId: val.STRIPE_PRICE_ID,
      yearlyPriceId: val.STRIPE_YEARLY_PRICE_ID,
      apiBaseUrl: val.STRIPE_API_BASE_URL,
      isConfigured: !!val.STRIPE_SECRET_KEY && !!val.STRIPE_PUBLISHABLE_KEY,
    },
    referrals: {
      enabled: val.REFERRALS_ENABLED,
      rewardCheckIntervalSec: val.REFERRALS_REWARD_CHECK_INTERVAL_SEC,
    },
    revenueCat: {
      projectId: val.REVENUECAT_PROJECT_ID,
      secretApiKey: val.REVENUECAT_SECRET_API_KEY,
      webhookAuthToken: val.REVENUECAT_WEBHOOK_AUTH_TOKEN,
      entitlementId: val.REVENUECAT_ENTITLEMENT_ID,
      allowSandboxPurchases: val.REVENUECAT_ALLOW_SANDBOX_PURCHASES,
      purchasePlatforms: val.REVENUECAT_PURCHASE_PLATFORMS,
      isConfigured:
        !!val.REVENUECAT_PROJECT_ID &&
        !!val.REVENUECAT_SECRET_API_KEY &&
        !!val.REVENUECAT_WEBHOOK_AUTH_TOKEN,
    },
    quotas: {
      free: {
        bookmarkLimit: val.FREE_QUOTA_BOOKMARK_LIMIT ?? null,
        assetSizeBytes: val.FREE_QUOTA_ASSET_SIZE_BYTES ?? null,
        browserCrawlingEnabled: val.FREE_BROWSER_CRAWLING_ENABLED ?? null,
      },
      paid: {
        bookmarkLimit: val.PAID_QUOTA_BOOKMARK_LIMIT ?? null,
        assetSizeBytes: val.PAID_QUOTA_ASSET_SIZE_BYTES ?? null,
        browserCrawlingEnabled: val.PAID_BROWSER_CRAWLING_ENABLED ?? null,
      },
    },
    database: {
      walMode: val.DB_WAL_MODE,
      cacheSizeMb: val.DB_CACHE_SIZE_MB,
    },
    tracing: {
      enabled: val.OTEL_TRACING_ENABLED,
      otlpTracesEndpoint: val.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
      serviceName: val.OTEL_SERVICE_NAME,
      sampleRate: val.OTEL_SAMPLE_RATE,
    },
    eventLogs: {
      enabled: val.EVENT_LOGS_ENABLED,
      otlpExport: {
        enabled: val.OTEL_EVENT_LOGS_EXPORT_ENABLED,
        endpoint: val.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT,
      },
    },
  };
  if (obj.auth.emailVerificationRequired && !obj.email.smtp) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "To enable email verification, SMTP settings must be configured",
      fatal: true,
    });
    return z.NEVER;
  }
  if (obj.problemReports.enabled && !obj.email.smtp) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "To enable problem reports (PROBLEM_REPORTS_EMAIL), SMTP settings must be configured",
      fatal: true,
    });
    return z.NEVER;
  }
  if (obj.auth.turnstile.enabled && !obj.auth.turnstile.secretKey) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "TURNSTILE_SECRET_KEY is required when TURNSTILE_SITE_KEY is set",
      fatal: true,
    });
    return z.NEVER;
  }
  if (obj.eventLogs.otlpExport.enabled && !obj.eventLogs.otlpExport.endpoint) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT is required when OTEL_EVENT_LOGS_EXPORT_ENABLED is true",
      fatal: true,
    });
    return z.NEVER;
  }
  if ((obj.sandbox.serverEnabled || obj.sandbox.url) && !obj.sandbox.token) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "SANDBOX_REMOTE_TOKEN is required when SANDBOX_REMOTE_SERVER_ENABLED or SANDBOX_REMOTE_URL is set",
      fatal: true,
    });
    return z.NEVER;
  }
  if (
    obj.embedding.textModelDimensionOverride !== undefined &&
    obj.embedding.textModelDimensionOverride !== obj.embedding.dimensions
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE must match EMBEDDING_DIMENSIONS",
      path: ["EMBEDDING_TEXT_MODEL_DIMENSION_OVERRIDE"],
      fatal: true,
    });
    return z.NEVER;
  }
  if (obj.referrals.enabled && !obj.stripe.isConfigured) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "To enable referrals (REFERRALS_ENABLED), Stripe must be configured",
      fatal: true,
    });
    return z.NEVER;
  }
  return obj;
});

const serverConfig: Readonly<z.infer<typeof serverConfigSchema>> =
  serverConfigSchema.parse(process.env);

// Always explicitly pick up stuff from server config to avoid accidentally leaking stuff
export const clientConfig = {
  publicUrl: serverConfig.publicUrl,
  publicApiUrl: serverConfig.publicApiUrl,
  demoMode: serverConfig.demoMode,
  auth: {
    disableSignups: serverConfig.auth.disableSignups,
    disablePasswordAuth: serverConfig.auth.disablePasswordAuth,
    oauthAutoRedirect: serverConfig.auth.oauth.autoRedirect,
  },
  turnstile:
    serverConfig.auth.turnstile.enabled && serverConfig.auth.turnstile.siteKey
      ? {
          siteKey: serverConfig.auth.turnstile.siteKey,
        }
      : null,
  inference: {
    isConfigured: serverConfig.inference.isConfigured,
    inferredTagLang: serverConfig.inference.inferredTagLang,
    enableAutoTagging: serverConfig.inference.enableAutoTagging,
    enableAutoSummarization: serverConfig.inference.enableAutoSummarization,
  },
  chat: {
    enabled: serverConfig.chat.enabled,
  },
  search: {
    semanticSearchEnabled:
      serverConfig.experimentalFeatures.semanticSearch &&
      serverConfig.embedding.enableAutoIndexing &&
      serverConfig.embedding.isConfigured,
    warmOnFocus: serverConfig.search.warmOnFocus,
  },
  stripe: {
    isConfigured: serverConfig.stripe.isConfigured,
  },
  crawler: {
    videoDownloadOnDemand: serverConfig.crawler.downloadVideoOnDemand,
  },
  revenueCat: {
    isConfigured: serverConfig.revenueCat.isConfigured,
    purchasePlatforms: serverConfig.revenueCat.purchasePlatforms,
  },
  legal: {
    termsOfServiceUrl: serverConfig.legal.termsOfServiceUrl,
    privacyPolicyUrl: serverConfig.legal.privacyPolicyUrl,
  },
  problemReports: {
    enabled: serverConfig.problemReports.enabled,
  },
  referrals: {
    enabled: serverConfig.referrals.enabled,
  },
  serverVersion: serverConfig.serverVersion,
  disableNewReleaseCheck: serverConfig.disableNewReleaseCheck,
};
export type ClientConfig = typeof clientConfig;

export default serverConfig;
