/**
 * A serialized error that crosses the RPC boundary.
 */
export interface SerializedError {
  name: string;
  message: string;
  stack?: string;
}

/**
 * Job data passed from dispatcher to runner.
 */
export interface RunnerJobData<T> {
  id: string;
  data: T;
  priority: number;
  runNumber: number;
  numRetriesLeft: number;
  timeoutSecs: number;
}

export type RunnerResult<R> =
  | { type: "success"; value: R }
  | { type: "rate_limit"; delayMs: number }
  | { type: "error"; error: SerializedError };
