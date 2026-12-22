export const PHOTO_PAGE_SIZE = 24;
export const PHOTO_CONTINUATION_SIZE = 100;

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  done: boolean;
  revision: number;
  total: number;
  catalogTag?: string;
}

export interface PagedCollectionProgress<T> {
  read: (limit: number) => T[];
  forEach: (visit: (item: T) => void) => void;
  complete: boolean;
  loaded: number;
  total: number | null;
  revision: number;
}

// Keep one accumulator per fetch. A render copies only the requested window,
// never exposing rows beyond the page that was validated when it was published.
export function collectionProgress<T>(
  items: T[], total: number | null, revision: number, complete: boolean,
): PagedCollectionProgress<T> {
  const loaded = items.length;
  return {
    read: limit => items.slice(0, Math.min(loaded, Math.max(0, limit))),
    forEach: visit => {
      for (let i = 0; i < loaded; i++) visit(items[i]);
    },
    complete, loaded, total, revision,
  };
}

export class PhotoPaginationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoPaginationError";
  }
}

// A server may ignore `limit` and send a single JSON array. Only stream those
// arrays; a page envelope must be validated as a whole before publication.
export async function readPhotoListing(
  stream: ReadableStream<Uint8Array>,
  accept: (batch: unknown[]) => void,
): Promise<object | undefined> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let depth = 0;
  let quoted = false;
  let escaped = false;
  let started = false;
  let envelope = false;
  let finished = false;
  let rows = 0;
  let batchSize = PHOTO_PAGE_SIZE;
  try {
    while (true) {
      const { value, done } = await reader.read();
      const text = decoder.decode(value, { stream: !done });
      let start = 0;
      for (let i = 0; !envelope && i < text.length; i++) {
        const ch = text[i];
        if (!started || finished) {
          if (!started && ch === "{") {
            envelope = true;
            break;
          }
          if (!started && ch === "[") started = true;
          else if (!/[ \t\r\n]/.test(ch)) throw new PhotoPaginationError("Invalid photo array");
          start = i + 1;
        } else if (quoted) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === '"') quoted = false;
        } else if (ch === '"') quoted = true;
        else if (ch === "{" || ch === "[") depth++;
        else if (depth === 0 && (ch === "]" || ch === ",")) {
          if (ch === "," && ++rows < batchSize) continue;
          const batch: unknown[] = JSON.parse(`[${buffer}${text.slice(start, i)}]`);
          if (batch.length === 0 && (batchSize !== PHOTO_PAGE_SIZE || ch !== "]")) {
            throw new PhotoPaginationError("Missing photo array element");
          }
          if (batch.length) accept(batch);
          finished = ch === "]";
          buffer = "";
          rows = 0;
          batchSize = PHOTO_CONTINUATION_SIZE;
          start = i + 1;
        } else if (ch === "}" || ch === "]") depth--;
      }
      buffer += text.slice(start);
      if (done) break;
    }
    if (envelope) return JSON.parse(buffer);
    if (!finished) throw new PhotoPaginationError("Incomplete photo array");
  } catch (error) {
    void reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function validatePage<T>(page: CursorPage<T>): void {
  if (
    !page
    || !Array.isArray(page.items)
    || typeof page.done !== "boolean"
    || !Number.isSafeInteger(page.revision)
    || page.revision < 0
    || !Number.isSafeInteger(page.total)
    || page.total < 0
    || (page.nextCursor !== null && typeof page.nextCursor !== "string")
  ) {
    throw new PhotoPaginationError("Invalid photo page response");
  }
}

export async function loadPagedCollection<T>(input: {
  fetchPage: (cursor: string | null) => Promise<CursorPage<T>>;
  keyOf: (item: T) => string;
  assertCurrent?: () => void;
  onProgress?: (progress: PagedCollectionProgress<T>) => void;
  maxPages?: number;
}): Promise<T[]> {
  const items: T[] = [];
  const indexByKey = new Map<string, number>();
  const maxPages = input.maxPages ?? 10_000;
  let cursor: string | null = null;
  let revision: number | null = null;
  let total: number | null = null;

  for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
    input.assertCurrent?.();
    const page = await input.fetchPage(cursor);
    input.assertCurrent?.();
    validatePage(page);

    if (revision === null) {
      revision = page.revision;
      total = page.total;
    } else if (page.revision !== revision) {
      throw new PhotoPaginationError(
        `Photo catalog revision changed from ${revision} to ${page.revision}`,
      );
    } else if (page.total !== total) {
      throw new PhotoPaginationError(
        `Photo catalog total changed from ${total} to ${page.total}`,
      );
    }

    for (const item of page.items) {
      const key = input.keyOf(item);
      if (!key) throw new PhotoPaginationError("Photo page item is missing a stable key");
      const existingIndex = indexByKey.get(key);
      if (existingIndex === undefined) {
        indexByKey.set(key, items.length);
        items.push(item);
      } else {
        items[existingIndex] = item;
      }
    }

    if (items.length > page.total) {
      throw new PhotoPaginationError("Photo pagination exceeded the declared total");
    }
    if (page.done) {
      if (page.nextCursor !== null) {
        throw new PhotoPaginationError("Completed photo page must not return a cursor");
      }
      if (items.length !== total) {
        throw new PhotoPaginationError(
          `Photo pagination expected ${total} items but received ${items.length}`,
        );
      }
    } else if (
      !page.nextCursor
      || page.nextCursor === cursor
      || page.items.length === 0
    ) {
      throw new PhotoPaginationError("Photo pagination cursor must advance");
    }

    input.onProgress?.(collectionProgress(items, page.total, revision, page.done));

    if (page.done) return items;
    cursor = page.nextCursor;
  }

  throw new PhotoPaginationError(`Photo pagination exceeded ${maxPages} pages`);
}
