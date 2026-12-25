import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { normalizeAppPathKey } from "./apps";

const BATCH_SIZE = 24;
const MAX_CACHE_ENTRIES = 512;

// Cache key is normalized path; value is PNG data URL or null if extraction returned no icon.
const iconCache = new Map<string, string | null>();
const inflight = new Set<string>();
const listeners = new Set<() => void>();
let cacheEpoch = 0;

function iconKey(path: string): string {
  return normalizeAppPathKey(path);
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function setCacheEntry(key: string, value: string | null): void {
  if (!key) return;
  if (iconCache.has(key)) {
    iconCache.delete(key);
  }
  iconCache.set(key, value);
  while (iconCache.size > MAX_CACHE_ENTRIES) {
    const oldest = iconCache.keys().next().value;
    if (oldest === undefined) break;
    iconCache.delete(oldest);
  }
}

export function getCachedAppIcon(path: string): string | null | undefined {
  const key = iconKey(path);
  const value = iconCache.get(key);
  if (value !== undefined) {
    iconCache.delete(key);
    iconCache.set(key, value);
  }
  return value;
}

export async function clearAppIconCache(): Promise<void> {
  cacheEpoch += 1;
  iconCache.clear();
  inflight.clear();
  notifyListeners();
  try {
    await invoke("clear_app_icon_cache");
  } catch {
    // Ignore cache clear failures so app scanning still completes.
  }
}

export function useAppIcons(paths: readonly string[], refreshVersion = 0): Record<string, string> {
  const [tick, setTick] = useState(0);

  const pathSignature = paths.join("\0");

  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    const missing: string[] = [];
    const seen = new Set<string>();

    for (const raw of paths) {
      const key = iconKey(raw);
      if (!key || seen.has(key) || iconCache.has(key) || inflight.has(key)) {
        continue;
      }
      seen.add(key);
      missing.push(raw);
    }

    if (missing.length === 0) return;

    const epoch = cacheEpoch;
    for (const p of missing) inflight.add(iconKey(p));

    const runBatches = async () => {
      for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        if (epoch !== cacheEpoch) break;
        const batch = missing.slice(i, i + BATCH_SIZE);
        try {
          const result = await invoke<Record<string, string>>("app_icons", { paths: batch });
          if (epoch !== cacheEpoch) break;
          let changed = false;
          for (const p of batch) {
            const key = iconKey(p);
            const url = result[p] ?? null;
            if (iconCache.get(key) !== url) {
              setCacheEntry(key, url);
              changed = true;
            }
          }
          if (changed) {
            notifyListeners();
          }
        } catch {
          if (epoch !== cacheEpoch) break;
          for (const p of batch) {
            const key = iconKey(p);
            setCacheEntry(key, null);
          }
        } finally {
          if (epoch === cacheEpoch) {
            for (const p of batch) {
              inflight.delete(iconKey(p));
            }
          }
        }
      }
    };

    void runBatches();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathSignature, refreshVersion]);

  return useMemo(() => {
    const resolved: Record<string, string> = {};
    for (const p of paths) {
      const url = iconCache.get(iconKey(p));
      if (url) resolved[p] = url;
    }
    return resolved;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathSignature, tick, refreshVersion]);
}
