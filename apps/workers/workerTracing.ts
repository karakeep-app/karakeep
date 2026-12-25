import type { DequeuedJob } from "@karakeep/shared/queueing";
import {
  addLogFields,
  getTracer,
  withEventLog,
  withSpan,
  EventLogType,
} from "@karakeep/shared-server";

const tracer = getTracer("@karakeep/workers");

type WorkerRunFn<TData, TResult = void> = (
  job: DequeuedJob<TData>,
) => Promise<TResult>;

export function withWorkerTracing<TData, TResult = void>(
  name: string,
  fn: WorkerRunFn<TData, TResult>,
): WorkerRunFn<TData, TResult> {
  return async (job: DequeuedJob<TData>): Promise<TResult> => {
    return await withSpan(
      tracer,
      name,
      {
        attributes: {
          "job.id": job.id,
          "job.priority": job.priority,
          "job.runNumber": job.runNumber,
        },
      },
      () => fn(job),
    );
  };
}

export function withWorkerEventLog<TData, TResult = void>(
  name: EventLogType,
  fn: WorkerRunFn<TData, TResult>,
): WorkerRunFn<TData, TResult> {
  return async (job: DequeuedJob<TData>): Promise<TResult> => {
    return await withEventLog(name, async () => {
      addLogFields({
        "job.id": job.id,
        "job.priority": job.priority,
        "job.run_number": job.runNumber,
      });
      return fn(job);
    });
  };
}
