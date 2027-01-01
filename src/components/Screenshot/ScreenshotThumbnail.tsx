import { Image as ImageIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/tauri";
import type { ScreenshotHistoryItem } from "../../types";

const MAX_CACHE_ENTRIES = 200;
const thumbCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string | null>>();
const waiting = new Set<() => Promise<void>>();
let active = 0;

function readCache(id: string): string | null {
  const hit = thumbCache.get(id);
  if (!hit) return null;
  // Refresh recency order for LRU eviction.
  thumbCache.delete(id);
  thumbCache.set(id, hit);
  return hit;
}

function writeCache(id: string, url: string) {
  if (thumbCache.has(id)) {
    thumbCache.delete(id);
  } else if (thumbCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = thumbCache.keys().next().value;
    if (oldest !== undefined) thumbCache.delete(oldest);
  }
  thumbCache.set(id, url);
}

export function primeScreenshotThumbnail(id: string, dataUrl: string) {
  if (!id || !dataUrl) return;
  writeCache(id, dataUrl);
}

export function invalidateScreenshotThumbnails(ids?: readonly string[]) {
  if (!ids) {
    thumbCache.clear();
    return;
  }
  for (const id of ids) {
    thumbCache.delete(id);
  }
}

function fetchThumbnailDeduped(id: string): Promise<string | null> {
  const existing = inFlight.get(id);
  if (existing) return existing;
  const req = api
    .getScreenshotThumbnail(id)
    .then((url) => {
      if (url) writeCache(id, url);
      return url;
    })
    .catch(() => null)
    .finally(() => {
      inFlight.delete(id);
    });
  inFlight.set(id, req);
  return req;
}

function pumpQueue() {
  for (const job of waiting) {
    if (active >= 6) break;
    waiting.delete(job);
    active++;
    void job().finally(() => {
      active--;
      pumpQueue();
    });
  }
}

const sharedObserverCallbacks = new WeakMap<Element, () => void>();
let sharedObserver: IntersectionObserver | null = null;

function getSharedObserver(): IntersectionObserver {
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const cb = sharedObserverCallbacks.get(entry.target);
          sharedObserver?.unobserve(entry.target);
          sharedObserverCallbacks.delete(entry.target);
          cb?.();
        }
      },
      { rootMargin: "300px" },
    );
  }
  return sharedObserver;
}

export function ScreenshotThumbnail({ item, size }: { item: ScreenshotHistoryItem; size: number }) {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState<string | null>(() =>
    item.hasThumbnail ? readCache(item.id) : null,
  );

  useEffect(() => {
    if (!item.hasThumbnail) {
      setSrc(null);
      return;
    }
    const cached = readCache(item.id);
    if (cached) {
      setSrc(cached);
      return;
    }
    setSrc(null);
    const el = wrapRef.current;
    if (!el) return;
    let cancelled = false;
    const load = async () => {
      const url = await fetchThumbnailDeduped(item.id);
      if (!cancelled) setSrc(url);
    };
    const observer = getSharedObserver();
    sharedObserverCallbacks.set(el, () => {
      if (cancelled) return;
      waiting.add(load);
      pumpQueue();
    });
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.unobserve(el);
      sharedObserverCallbacks.delete(el);
      waiting.delete(load);
    };
  }, [item.hasThumbnail, item.id]);

  return (
    <span ref={wrapRef} className="ss-thumb-wrap">
      {src && item.hasThumbnail ? (
        <img src={src} alt="" loading="lazy" />
      ) : (
        <span className="ss-card-placeholder">
          <ImageIcon size={size} strokeWidth={1.4} />
        </span>
      )}
    </span>
  );
}
