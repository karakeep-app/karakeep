interface KeyQueue<T> {
  // Settles once every sync queued for the key so far has finished.
  tail: Promise<void>;
  // A queued sync that hasn't started fetching yet.
  pending: Promise<T> | null;
}

/**
 * Creates a queue for syncs that fetch the state of a key (e.g. a customer)
 * from an external service and mirror it into the database.
 *
 * Syncs of the same key run one at a time, so a slow response can't overwrite
 * the state written by a newer one. Callers that arrive while a sync is waiting
 * to start share it, as it will fetch fresh data anyway. This only serializes
 * syncs within this process.
 */
export function createSyncQueue<T>() {
  const queues = new Map<string, KeyQueue<T>>();

  return (key: string, sync: () => Promise<T>): Promise<T> => {
    let queue = queues.get(key);
    if (!queue) {
      queue = { tail: Promise.resolve(), pending: null };
      queues.set(key, queue);
    }
    if (queue.pending) {
      return queue.pending;
    }
    const q = queue;
    const result = q.tail.then(() => {
      // From here on, the fetch might miss newer changes, so later callers
      // need a sync of their own.
      q.pending = null;
      return sync();
    });
    q.pending = result;
    // Drop the queue once nothing else got queued behind this sync.
    const cleanUp = () => {
      if (q.tail === tail) {
        queues.delete(key);
      }
    };
    const tail = result.then(cleanUp, cleanUp);
    q.tail = tail;
    return result;
  };
}
