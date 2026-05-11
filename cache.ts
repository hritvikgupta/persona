type CacheEntry<T> = {
  data: T;
  ts: number;
};

const inFlight = new Map<string, Promise<unknown>>();
const completed = new Map<string, CacheEntry<unknown>>();

/** Default cache TTL in milliseconds (30 seconds). */
export const DEFAULT_CACHE_TTL = 30_000;

/**
 * Deduplicates in-flight requests and caches completed responses
 * for a short TTL. Identical calls across multiple component
 * instances share the same promise.
 */
export function dedupedFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttl = DEFAULT_CACHE_TTL
): Promise<T> {
  const cached = completed.get(key);
  if (cached && Date.now() - cached.ts < ttl) {
    return Promise.resolve(cached.data as T);
  }

  const existing = inFlight.get(key);
  if (existing) {
    return existing as Promise<T>;
  }

  const promise = fetcher()
    .then((data) => {
      completed.set(key, { data, ts: Date.now() });
      inFlight.delete(key);
      return data;
    })
    .catch((err) => {
      inFlight.delete(key);
      throw err;
    });

  inFlight.set(key, promise);
  return promise;
}

/**
 * Clear the personalization cache.
 * @param key Optional specific cache key. If omitted, clears everything.
 */
export function clearPersonalizationCache(key?: string): void {
  if (key) {
    completed.delete(key);
    inFlight.delete(key);
  } else {
    completed.clear();
    inFlight.clear();
  }
}
