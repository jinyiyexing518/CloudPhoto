import {
  getPrivatePhotoCacheGeneration,
  getPrivatePhotoCacheOwner,
  registerPrivatePhotoCacheReset,
  registerPrivatePhotoCacheWrite,
  waitForPrivatePhotoCacheCleanup,
} from "./privatePhotoCacheLifecycle";
import {
  PHOTO_LIST_CACHE_NAME,
  registerPrivatePhotoListCacheWrite,
  waitForPrivatePhotoListCacheCleanup,
} from "./privatePhotoListCacheLifecycle";

export {
  clearPrivatePhotoCaches,
  getPrivatePhotoCacheGeneration,
  preparePrivatePhotoCachesForScope,
} from "./privatePhotoCacheLifecycle";
export { invalidatePhotoListCaches } from "./privatePhotoListCacheLifecycle";

export const PHOTO_LIST_CACHE_SCHEMA_VERSION = 2;
const CACHE_PATH =
  `/__cloudphoto-cache__/photo-lists/v${PHOTO_LIST_CACHE_SCHEMA_VERSION}/`;
const CACHE_MAX_AGE_MS = 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 24;
const CACHED_AT_HEADER = "x-cloudphoto-cached-at";
const CATALOG_TAG_HEADER = "x-cloudphoto-catalog-tag";
const REVISION_HEADER = "x-cloudphoto-catalog-revision";

export interface PhotoListVersion {
  tag: string;
  revision: number;
}

export interface PhotoListEntry<T> {
  cachedAt: number;
  value: T[];
  version?: PhotoListVersion;
}

const memoryPhotoLists = new Map<string, PhotoListEntry<unknown>>();
const persistentWriteChains = new Map<string, Promise<void>>();
registerPrivatePhotoCacheReset(() => memoryPhotoLists.clear());

function cacheUrl(key: string): string | null {
  if (!getPrivatePhotoCacheOwner() || typeof window === "undefined" || !("caches" in window)) return null;
  return new URL(`${CACHE_PATH}${encodeURIComponent(key)}`, window.location.origin).toString();
}

function isFresh(cachedAt: number): boolean {
  const age = Date.now() - cachedAt;
  return Number.isFinite(age) && age >= 0 && age <= CACHE_MAX_AGE_MS;
}

function trimMemoryCache(): void {
  for (const [key, entry] of memoryPhotoLists) {
    if (!isFresh(entry.cachedAt)) memoryPhotoLists.delete(key);
  }
  while (memoryPhotoLists.size > CACHE_MAX_ENTRIES) {
    const oldest = memoryPhotoLists.keys().next().value as string | undefined;
    if (!oldest) break;
    memoryPhotoLists.delete(oldest);
  }
}

export function readMemoryPhotoListCache<T>(key: string): PhotoListEntry<T> | null {
  trimMemoryCache();
  const entry = memoryPhotoLists.get(key);
  if (!entry) return null;
  memoryPhotoLists.delete(key);
  memoryPhotoLists.set(key, entry);
  return entry as PhotoListEntry<T>;
}

export function writeMemoryPhotoListCache<T>(key: string, entry: PhotoListEntry<T>): void {
  memoryPhotoLists.delete(key);
  if (entry.value.length > 0) memoryPhotoLists.set(key, entry);
  trimMemoryCache();
}

async function prunePersistentCache(cache: Cache): Promise<void> {
  const fresh: Array<{ request: Request; cachedAt: number }> = [];
  for (const request of await cache.keys()) {
    const response = await cache.match(request);
    const cachedAt = Number(response?.headers.get(CACHED_AT_HEADER));
    if (!response || !isFresh(cachedAt)) {
      await cache.delete(request);
    } else {
      fresh.push({ request, cachedAt });
    }
  }
  fresh.sort((a, b) => b.cachedAt - a.cachedAt);
  await Promise.all(
    fresh.slice(CACHE_MAX_ENTRIES).map(({ request }) => cache.delete(request)),
  );
}

export async function readPhotoListCache<T>(
  key: string,
  expectedGeneration = getPrivatePhotoCacheGeneration(),
): Promise<PhotoListEntry<T> | null> {
  const url = cacheUrl(key);
  if (!url) return null;

  try {
    await Promise.all([
      waitForPrivatePhotoCacheCleanup(),
      waitForPrivatePhotoListCacheCleanup(),
    ]);
    if (expectedGeneration !== getPrivatePhotoCacheGeneration()) return null;
    const cache = await window.caches.open(PHOTO_LIST_CACHE_NAME);
    if (expectedGeneration !== getPrivatePhotoCacheGeneration()) return null;
    const response = await cache.match(url);
    if (!response) return null;
    const cachedAt = Number(response.headers.get(CACHED_AT_HEADER));
    if (!isFresh(cachedAt)) {
      await cache.delete(url);
      return null;
    }

    const value: unknown = await response.json();
    if (expectedGeneration !== getPrivatePhotoCacheGeneration()) return null;
    if (!Array.isArray(value) || value.length === 0) {
      await cache.delete(url);
      return null;
    }
    // Older v2 entries still provide a first paint, but cannot validate a catalog.
    const tag = response.headers.get(CATALOG_TAG_HEADER);
    const revision = Number(response.headers.get(REVISION_HEADER) ?? NaN);
    const version = tag && /^[\w-]{43}$/.test(tag) && Number.isSafeInteger(revision) && revision >= 0
      ? { tag, revision }
      : undefined;
    return { value, cachedAt, version };
  } catch (error) {
    console.warn("读取照片列表缓存失败:", error);
    return null;
  }
}

export async function writePhotoListCache<T>(
  key: string,
  entry: PhotoListEntry<T>,
  expectedGeneration = getPrivatePhotoCacheGeneration(),
): Promise<void> {
  const url = cacheUrl(key);
  if (!url) return;

  try {
    await Promise.all([
      waitForPrivatePhotoCacheCleanup(),
      waitForPrivatePhotoListCacheCleanup(),
    ]);
    if (expectedGeneration !== getPrivatePhotoCacheGeneration()) return;
    const previousWrite = persistentWriteChains.get(key) ?? Promise.resolve();
    const operation = previousWrite.catch(() => undefined).then(async () => {
      if (expectedGeneration !== getPrivatePhotoCacheGeneration()) return;
      const cache = await window.caches.open(PHOTO_LIST_CACHE_NAME);
      if (expectedGeneration !== getPrivatePhotoCacheGeneration()) return;
      const { value, version, cachedAt } = entry;
      if (value.length === 0) {
        await cache.delete(url);
        return;
      }
      await cache.put(
        url,
        new Response(JSON.stringify(value), {
          headers: {
            "Content-Type": "application/json",
            [CACHED_AT_HEADER]: String(cachedAt),
            ...(version && {
              [CATALOG_TAG_HEADER]: version.tag,
              [REVISION_HEADER]: String(version.revision),
            }),
          },
        }),
      );
      await prunePersistentCache(cache);
    });
    persistentWriteChains.set(key, operation);
    const unregisterWrite = registerPrivatePhotoCacheWrite(operation);
    const unregisterListWrite = registerPrivatePhotoListCacheWrite(operation);
    try {
      await operation;
    } finally {
      unregisterWrite();
      unregisterListWrite();
      if (persistentWriteChains.get(key) === operation) persistentWriteChains.delete(key);
    }
  } catch (error) {
    console.warn("写入照片列表缓存失败:", error);
  }
}
