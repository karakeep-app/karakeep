import { useCallback, useSyncExternalStore } from "react";

interface SharedMediaQuery {
  media: MediaQueryList;
  listeners: Set<() => void>;
  onChange: () => void;
}

const sharedQueries = new Map<string, SharedMediaQuery>();

function getSharedQuery(query: string): SharedMediaQuery {
  let entry = sharedQueries.get(query);
  if (!entry) {
    const media = window.matchMedia(query);
    const listeners = new Set<() => void>();
    const onChange = () => {
      listeners.forEach((listener) => listener());
    };
    media.addEventListener("change", onChange);
    entry = { media, listeners, onChange };
    sharedQueries.set(query, entry);
  }
  return entry;
}

/**
 * Tracks a CSS media query. It's false on the server and during hydration, so
 * only use it for details that can settle after the first paint; use CSS
 * variants for anything that would shift the layout.
 */
export function useMediaQuery(query: string) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const entry = getSharedQuery(query);
      entry.listeners.add(onChange);
      return () => {
        entry.listeners.delete(onChange);
        if (entry.listeners.size === 0) {
          entry.media.removeEventListener("change", entry.onChange);
          sharedQueries.delete(query);
        }
      };
    },
    [query],
  );
  const getSnapshot = useCallback(
    () => (sharedQueries.get(query)?.media ?? window.matchMedia(query)).matches,
    [query],
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
