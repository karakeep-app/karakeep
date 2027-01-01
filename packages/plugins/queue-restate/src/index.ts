import { format } from "node:util";

import * as restate from "@restatedev/restate-sdk";
import * as restateClient from "@restatedev/restate-sdk-clients";

import type {
  EnqueueOptions,
  Queue,
  QueueClient,
  QueueOptions,
  Runner,
  RunnerFuncs,
  RunnerOptions,
} from "@karakeep/shared/queueing";
import logger from "@karakeep/shared/logger";
import { queueOptionsEqual } from "@karakeep/shared/queueing";

import { envConfig } from "./env";
import { idProvider } from "./idProvider";
import { semaphore } from "./semaphore";
import { buildRestateServices } from "./service";

class RestateQueueWrapper<T> implements Queue<T> {
  constructor(
    private readonly _name: string,
    private readonly client: restateClient.Ingress,
    public readonly opts: QueueOptions,
  ) {}

  ensureInit(): Promise<void> {
    return Promise.resolve();
  }

  name(): string {
    return this._name;
  }

  async enqueue(
    payload: T,
    options?: EnqueueOptions,
  ): Promise<string | undefined> {
    interface MyService {
      run: (
        ctx: restate.Context,
        data: {
          payload: T;
          priority: number;
          groupId?: string;
          queuedIdempotencyKey?: string;
        },
      ) => Promise<void>;
    }
    const cl = this.client.serviceSendClient<MyService>({ name: this.name() });
    const res = await cl.run(
      {
        payload,
        priority: options?.priority ?? 0,
        groupId: options?.groupId,
        queuedIdempotencyKey: options?.idempotencyKey,
      },
      restateClient.rpc.sendOpts({
        // The semaphore only dedupes the jobs waiting in it. Restate dedupes
        // from the submission until a day after the job completes.
        idempotencyKey: options?.retainIdempotencyKey
          ? options.idempotencyKey
          : undefined,
        delay: options?.delayMs
          ? {
              milliseconds: options.delayMs,
            }
          : undefined,
      }),
    );
    return res.invocationId;
  }

  async stats(): Promise<{
    pending: number;
    pending_retry: number;
    running: number;
    failed: number;
  }> {
    const semaphoreId = `queue:${this.name()}`;
    const client = this.client.objectClient<typeof semaphore>(
      { name: "Semaphore" },
      semaphoreId,
    );
    const res = await client.queueSize();
    return {
      pending: res.pending,
      pending_retry: 0,
      running: res.running,
      failed: 0,
    };
  }

  async cancelAllNonRunning(): Promise<number> {
    throw new Error("Method not implemented.");
  }
}

class RestateRunnerWrapper<T> implements Runner<T> {
  constructor(
    private readonly dispatcherDef: restate.ServiceDefinition<
      string,
      {
        run: (ctx: restate.Context, data: T) => Promise<void>;
      }
    >,
    private readonly runnerDef: restate.ServiceDefinition<string, unknown>,
  ) {}

  async run(): Promise<void> {
    // No-op for restate
  }

  async stop(): Promise<void> {
    // No-op for restate
  }

  async runUntilEmpty(): Promise<void> {
    throw new Error("Method not implemented.");
  }

  get dispatcherService(): restate.ServiceDefinition<string, unknown> {
    return this.dispatcherDef;
  }

  get runnerService(): restate.ServiceDefinition<string, unknown> {
    return this.runnerDef;
  }
}

export class RestateQueueClient implements QueueClient {
  private client: restateClient.Ingress;
  private queues = new Map<string, RestateQueueWrapper<unknown>>();
  private services = new Map<string, RestateRunnerWrapper<unknown>>();

  constructor() {
    this.client = restateClient.connect({
      url: envConfig.RESTATE_INGRESS_ADDR,
    });
  }

  async prepare(): Promise<void> {
    // No-op for restate
  }

  async start(): Promise<void> {
    const servicesToExpose: restate.ServiceDefinition<string, unknown>[] = [];

    for (const svc of this.services.values()) {
      if (envConfig.RESTATE_ENABLE_DISPATCHERS) {
        servicesToExpose.push(svc.dispatcherService);
      }
      if (envConfig.RESTATE_ENABLE_RUNNERS) {
        servicesToExpose.push(svc.runnerService);
      }
    }

    if (envConfig.RESTATE_EXPOSE_CORE_SERVICES) {
      servicesToExpose.push(semaphore, idProvider);
    }

    const port = await restate.serve({
      port: envConfig.RESTATE_LISTEN_PORT ?? 0,
      services: servicesToExpose,
      identityKeys: envConfig.RESTATE_PUB_KEY
        ? [envConfig.RESTATE_PUB_KEY]
        : undefined,
      logger: (meta, message, ...optionalParams) => {
        if (meta.replaying) {
          return;
        }

        const invocationContext = meta.context
          ? `[${meta.context.invocationTarget}][${meta.context.invocationId}]`
          : "";
        const level = meta.level === "trace" ? "debug" : meta.level;
        logger.log(
          level,
          `[restate]${invocationContext} ${format(message, ...optionalParams)}`,
        );
      },
    });
    logger.info(`Restate listening on port ${port}`);
  }

  createQueue<T>(name: string, opts: QueueOptions): Queue<T> {
    const existing = this.queues.get(name);
    if (existing) {
      if (!queueOptionsEqual(existing.opts, opts)) {
        throw new Error(`Queue ${name} already exists with different options`);
      }
      return existing as RestateQueueWrapper<T>;
    }
    const wrapper = new RestateQueueWrapper<T>(name, this.client, opts);
    this.queues.set(name, wrapper);
    return wrapper;
  }

  createRunner<T, R = void>(
    queue: Queue<T>,
    funcs: RunnerFuncs<T, R>,
    opts: RunnerOptions<T>,
  ): Runner<T> {
    const name = queue.name();
    let wrapper = this.services.get(name);
    if (wrapper) {
      throw new Error(`Queue ${name} already exists`);
    }
    const services = buildRestateServices(queue, funcs, opts, queue.opts);
    const svc = new RestateRunnerWrapper<T>(
      services.dispatcher,
      services.runner,
    );
    this.services.set(name, svc);
    return svc;
  }

  async shutdown(): Promise<void> {
    // No-op for sqlite
  }
}
