import { useCallback, useEffect, useRef, useState } from 'react';
import { clear, createStore, del, get, keys, set } from 'idb-keyval';
import {
  contentPath,
  type Bookmark,
  type Layout,
  type Library,
  type Progress,
} from '../shared/model.ts';

const shelf = createStore('videre', 'books');
const privateImages = 'videre-private-images';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

export async function api<T = void>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(method === 'GET' ? 15000 : 60000),
    });
  } catch {
    throw new ApiError(0, 'The library server is unreachable. Check your connection.');
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new ApiError(
      response.status,
      (data as { error?: string } | null)?.error || 'The server could not complete this request.',
    );
  return data as T;
}

export function saved<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('videre:' + key) || 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
export function save(key: string, value: unknown) {
  try {
    localStorage.setItem('videre:' + key, JSON.stringify(value));
  } catch {
    /* Private browsing can disable storage. The network stays usable. */
  }
}

// Editions are immutable, so a local copy of a version never needs reflowing or
// re-downloading. Cache embedded raster images even if the page is far ahead.
export async function loadLayout(id: string, version: number) {
  const url = contentPath(id, version);
  const copy = await get<Layout>(url, shelf).catch(() => undefined);
  if (!copy && !navigator.onLine)
    throw new ApiError(0, 'Open this edition once while connected to read it offline.');
  const layout = copy ?? (await api<Layout>(url));
  if (!copy) await set(url, layout, shelf).catch(storageWarning);
  if (navigator.onLine && 'caches' in window) void cacheImages(url, layout).catch(storageWarning);
  return layout;
}

function storageWarning() {
  window.dispatchEvent(
    new CustomEvent('videre-warning', {
      detail: 'Some offline files could not be saved. You can still read online.',
    }),
  );
}

async function cacheImages(url: string, layout: Layout) {
  const images = new Set(
    layout.pages.flatMap((page) =>
      page.flatMap((b) => (b.image ? [url + '/assets/' + b.image] : [])),
    ),
  );
  if (!images.size) return;
  const cache = await caches.open(privateImages);
  const sources = images.values();
  async function download() {
    for (const src of sources) if (!(await cache.match(src))) await cache.add(src);
  }
  await Promise.all(Array.from({ length: Math.min(images.size, 4) }, download));
}

async function prune(library: Library) {
  const valid = new Set(
    library.books.flatMap((b) => b.editions.map((e) => contentPath(b.id, e.version))),
  );
  for (const key of await keys(shelf)) {
    if (typeof key === 'string' && key.startsWith('/api/') && !valid.has(key))
      await del(key, shelf);
  }
  if ('caches' in window) {
    const images = await caches.open(privateImages);
    for (const request of await images.keys()) {
      if (!valid.has(new URL(request.url).pathname.split('/assets/')[0]))
        await images.delete(request);
    }
  }
}

type ReadingChange = { id: string; version: number } & (
  | { kind: 'progress'; value: Progress | null }
  | { kind: 'bookmark'; page: number; value: Bookmark | null }
);
function apply(library: Library, change: ReadingChange): Library {
  if (change.kind === 'bookmark') {
    const rest = library.bookmarks.filter(
      (b) => !(b.bookId === change.id && b.version === change.version && b.page === change.page),
    );
    return { ...library, bookmarks: change.value ? [change.value, ...rest] : rest };
  }
  return {
    ...library,
    books: library.books.map((book) =>
      book.id !== change.id
        ? book
        : {
            ...book,
            editions: book.editions.map((e) =>
              e.version !== change.version ? e : { ...e, progress: change.value },
            ),
          },
    ),
  };
}

// Coalesce page turns by edition and bookmark toggles by page. A change
// remains in storage until its exact value has been acknowledged.
const pending = new Map(saved<[string, ReadingChange][]>('pending', []));
let sending: Promise<void> | undefined;
function sync(): Promise<void> {
  if (sending) return sending;
  sending = (async () => {
    while (pending.size) {
      const [url, change] = pending.entries().next().value!;
      const p = change.kind === 'progress' ? change.value : null;
      try {
        await api(
          url,
          change.value ? 'PUT' : 'DELETE',
          p ? { page: p.page, part: p.part, finished: p.finished } : undefined,
        );
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
      }
      if (pending.get(url) === change) pending.delete(url);
      save('pending', [...pending]);
    }
  })().finally(() => {
    sending = undefined;
  });
  return sending;
}

async function clearData(keepQueue = false) {
  if (!keepQueue) {
    pending.clear();
    save('pending', []);
  }
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('videre:listening:')) localStorage.removeItem(key);
  } catch {
    /* Storage may be unavailable in private browsing. */
  }
  await clear(shelf).catch(() => {});
  if ('caches' in window) await caches.delete(privateImages).catch(() => {});
}

export function useShelf() {
  const [library, setLibrary] = useState<Library | null>(null);
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  const counter = useRef(0);
  const change = useCallback((value: ReadingChange) => {
    // A library request that started before this turn may still be in flight.
    // Even if the write finishes first, never replace it with an older snapshot.
    ++counter.current;
    const url =
      contentPath(value.id, value.version) +
      (value.kind === 'progress' ? '/progress' : '/bookmarks/' + value.page);
    pending.set(url, value);
    save('pending', [...pending]);
    setLibrary((current) => current && apply(current, value));
    if (navigator.onLine)
      void sync().catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          setLocked(true);
          setLibrary(null);
          void clearData(true);
        } else setOffline(true);
      });
  }, []);

  const refresh = useCallback(async () => {
    const sequence = ++counter.current;
    try {
      if (!navigator.onLine) throw new ApiError(0, 'You’re offline.');
      await sync();
      const fresh = await api<Library>('/api/library');
      if (sequence !== counter.current) return;
      setLibrary([...pending.values()].reduce(apply, fresh));
      setLocked(false);
      setError('');
      setOffline(false);
      void prune(fresh).catch(() => {});
    } catch (err) {
      if (sequence !== counter.current) return;
      if (err instanceof ApiError && err.status === 401) {
        setLocked(true);
        setLibrary(null);
        await clearData(true);
        return;
      }
      const cached = await get<Library>('library', shelf).catch(() => null);
      if (sequence !== counter.current) return;
      if (cached?.secured && (!cached.sessionExpires || cached.sessionExpires <= Date.now())) {
        setLibrary(null);
        setLocked(true);
        await clearData(true);
        return;
      }
      if (cached) setLibrary([...pending.values()].reduce(apply, cached));
      else setError(message(err));
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    if (library) void set('library', library, shelf).catch(() => {});
  }, [library]);

  useEffect(() => {
    const lost = () => setOffline(true);
    const visible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    void refresh();
    window.addEventListener('online', refresh);
    window.addEventListener('offline', lost);
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', lost);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);

  // Some browsers update navigator.onLine without dispatching an online
  // event after a cold offline launch. Retry while the app is visible.
  useEffect(() => {
    if (!offline || locked) return;
    let active = true;
    let delay = 1800;
    let timer: number;
    const retry = async () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        await refresh();
        delay = Math.min(60000, delay * 2);
      }
      if (active) timer = window.setTimeout(retry, delay);
    };
    timer = window.setTimeout(retry, delay);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [offline, locked, refresh]);

  async function logout() {
    await sync();
    await api('/api/session', 'DELETE');
    await clearData();
    location.replace('/');
  }

  return { library, offline, locked, error, change, refresh, logout };
}
