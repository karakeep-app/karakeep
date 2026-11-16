import "dotenv/config";

import {
  AdminMaintenanceQueue,
  AssetPreprocessingQueue,
  BackupQueue,
  EmbeddingsQueue,
  FeedQueue,
  initEventLogger,
  initTracing,
  LinkCrawlerQueue,
  loadAllPlugins,
  LowPriorityCrawlerQueue,
  OpenAIQueue,
  prepareQueue,
  RuleEngineQueue,
  SearchIndexingQueue,
  shutdownEventLogger,
  shutdownTracing,
  startQueue,
  TtsQueue,
  VideoWorkerQueue,
  WebhookQueue,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import { shutdownPromise } from "./exit";
import { buildServer } from "./server";

let backupSchedulingWorker:
  | typeof import("./workers/backupWorker").BackupSchedulingWorker
  | undefined;
let feedRefreshingWorker:
  | typeof import("./workers/feedWorker").FeedRefreshingWorker
  | undefined;
let referralRewardWorker:
  | typeof import("./workers/referralWorker").ReferralRewardWorker
  | undefined;

const workerBuilders = {
  crawler: async () => {
    const { CrawlerWorker } = await import("./workers/crawlerWorker");
    await LinkCrawlerQueue.ensureInit();
    return CrawlerWorker.build(LinkCrawlerQueue);
  },
  lowPriorityCrawler: async () => {
    const { CrawlerWorker } = await import("./workers/crawlerWorker");
    await LowPriorityCrawlerQueue.ensureInit();
    return CrawlerWorker.build(LowPriorityCrawlerQueue);
  },
  embeddings: async () => {
    const { EmbeddingsWorker } = await import("./workers/embeddingsWorker");
    await EmbeddingsQueue.ensureInit();
    return EmbeddingsWorker.build();
  },
  inference: async () => {
    const { OpenAiWorker } =
      await import("./workers/inference/inferenceWorker");
    await OpenAIQueue.ensureInit();
    return OpenAiWorker.build();
  },
  search: async () => {
    const { SearchIndexingWorker } = await import("./workers/searchWorker");
    await SearchIndexingQueue.ensureInit();
    return SearchIndexingWorker.build();
  },
  adminMaintenance: async () => {
    const { AdminMaintenanceWorker } =
      await import("./workers/adminMaintenanceWorker");
    await AdminMaintenanceQueue.ensureInit();
    return AdminMaintenanceWorker.build();
  },
  video: async () => {
    const { VideoWorker } = await import("./workers/videoWorker");
    await VideoWorkerQueue.ensureInit();
    return VideoWorker.build();
  },
  tts: async () => {
    const { TtsWorker } = await import("./workers/ttsWorker");
    await TtsQueue.ensureInit();
    return TtsWorker.build();
  },
  feed: async () => {
    const { FeedRefreshingWorker, FeedWorker } =
      await import("./workers/feedWorker");
    feedRefreshingWorker = FeedRefreshingWorker;
    await FeedQueue.ensureInit();
    return FeedWorker.build();
  },
  assetPreprocessing: async () => {
    const { AssetPreprocessingWorker } =
      await import("./workers/assetPreprocessingWorker");
    await AssetPreprocessingQueue.ensureInit();
    return AssetPreprocessingWorker.build();
  },
  webhook: async () => {
    const { WebhookWorker } = await import("./workers/webhookWorker");
    await WebhookQueue.ensureInit();
    return WebhookWorker.build();
  },
  ruleEngine: async () => {
    const { RuleEngineWorker } = await import("./workers/ruleEngineWorker");
    await RuleEngineQueue.ensureInit();
    return RuleEngineWorker.build();
  },
  backup: async () => {
    const { BackupSchedulingWorker, BackupWorker } =
      await import("./workers/backupWorker");
    backupSchedulingWorker = BackupSchedulingWorker;
    await BackupQueue.ensureInit();
    return BackupWorker.build();
  },
} as const;

async function buildImportWorker() {
  const { ImportWorker } = await import("./workers/importWorker");
  return new ImportWorker();
}

type WorkerName = keyof typeof workerBuilders | "import" | "referral";
const enabledWorkers = new Set(serverConfig.workers.enabledWorkers);
const disabledWorkers = new Set(serverConfig.workers.disabledWorkers);

function isWorkerEnabled(name: WorkerName) {
  if (enabledWorkers.size > 0 && !enabledWorkers.has(name)) {
    return false;
  }
  if (disabledWorkers.has(name)) {
    return false;
  }
  return true;
}

/**
 * Runs the worker as a stateless remote sandbox (SANDBOX_REMOTE_SERVER_ENABLED):
 * no queues, database or asset store, just the HTTP API that other workers
 * (configured with SANDBOX_REMOTE_URL) hand their untrusted work to: the
 * crawling, the video downloads, the asset preprocessing and the feed fetching.
 */
async function runAsSandbox(token: string) {
  const { localCrawler } = await import("./workers/crawler/localCrawler");
  const { buildSandboxRoutes } = await import("./workers/sandbox/server");
  const { SANDBOX_BASE_PATH } = await import("./workers/sandbox/protocol");

  await initTracing("workers");
  await initEventLogger("workers");
  logger.info(`Workers version: ${serverConfig.serverVersion ?? "not set"}`);
  logger.info("Starting as a stateless remote sandbox ...");
  await localCrawler.init();

  const httpServer = buildServer({
    [SANDBOX_BASE_PATH]: buildSandboxRoutes(token),
  });

  let exitCode = 0;
  await Promise.race([
    httpServer.serve().catch((err: unknown) => {
      exitCode = 1;
      logger.error(`The remote sandbox server failed, shutting down: ${err}`);
    }),
    shutdownPromise,
  ]);

  logger.info("Shutting down the remote sandbox ...");
  await httpServer.stop();
  await shutdownEventLogger();
  await shutdownTracing();
  process.exit(exitCode);
}

async function main() {
  const { serverEnabled, token } = serverConfig.sandbox;
  if (serverEnabled && token) {
    return runAsSandbox(token);
  }

  await loadAllPlugins();
  await initTracing("workers");
  await initEventLogger("workers");
  logger.info(`Workers version: ${serverConfig.serverVersion ?? "not set"}`);
  await prepareQueue();

  const httpServer = buildServer();

  const workers = await Promise.all(
    Object.entries(workerBuilders)
      .filter(([name]) => isWorkerEnabled(name as WorkerName))
      .map(async ([name, builder]) => ({
        name: name as WorkerName,
        worker: await builder(),
      })),
  );

  await startQueue();

  if (workers.some((w) => w.name === "feed")) {
    feedRefreshingWorker?.start();
  }

  if (workers.some((w) => w.name === "backup")) {
    backupSchedulingWorker?.start();
  }

  if (serverConfig.referrals.enabled && isWorkerEnabled("referral")) {
    const { ReferralRewardWorker } = await import("./workers/referralWorker");
    referralRewardWorker = ReferralRewardWorker;
    referralRewardWorker.start();
  }

  // Start import polling worker
  let importWorker = null;
  let importWorkerPromise: Promise<void> | null = null;
  if (isWorkerEnabled("import")) {
    importWorker = await buildImportWorker();
    importWorkerPromise = importWorker.start();
  }

  let exitCode = 0;
  await Promise.race([
    Promise.all([
      ...workers.map(({ worker }) => worker.run()),
      httpServer.serve(),
      ...(importWorkerPromise ? [importWorkerPromise] : []),
    ]).catch((err: unknown) => {
      exitCode = 1;
      logger.error(`One of the workers failed, shutting down: ${err}`);
    }),
    shutdownPromise,
  ]);

  logger.info(
    `Shutting down ${workers.map((w) => w.name).join(", ")} workers ...`,
  );

  if (workers.some((w) => w.name === "feed")) {
    feedRefreshingWorker?.stop();
  }
  if (workers.some((w) => w.name === "backup")) {
    backupSchedulingWorker?.stop();
  }
  referralRewardWorker?.stop();
  if (importWorker) {
    importWorker.stop();
  }
  for (const { worker } of workers) {
    worker.stop();
  }
  await httpServer.stop();
  await shutdownEventLogger();
  await shutdownTracing();
  process.exit(exitCode);
}

main();
