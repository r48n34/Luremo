import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

const BATCH_SIZE = 24;

// Cache key is lowercased path; value is PNG data URL or null if extraction returned no icon.
const iconCache = new Map<string, string | null>();
const inflight = new Set<string>();

function iconKey(path: string): string {
  return path.toLowerCase();
}

export function getCachedAppIcon(path: string): string | null | undefined {
  return iconCache.get(iconKey(path));
}

export async function clearAppIconCache(): Promise<void> {
  iconCache.clear();
  inflight.clear();
  try {
    await invoke("clear_app_icon_cache");
  } catch {
    // Ignore cache clear failures so app scanning still completes.
  }
}

export function useAppIcons(paths: readonly string[], refreshVersion = 0): Record<string, string> {
  const [, setTick] = useState(0);

  const pathSignature = paths.join("\0");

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

    let cancelled = false;
    for (const p of missing) inflight.add(iconKey(p));

    const runBatches = async () => {
      for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        if (cancelled) break;
        const batch = missing.slice(i, i + BATCH_SIZE);
        try {
          const result = await invoke<Record<string, string>>("app_icons", { paths: batch });
          if (cancelled) break;
          let changed = false;
          for (const p of batch) {
            const key = iconKey(p);
            inflight.delete(key);
            const url = result[p] ?? null;
            if (iconCache.get(key) !== url) {
              iconCache.set(key, url);
              changed = true;
            }
          }
          if (changed) {
            setTick((t) => t + 1);
          }
        } catch {
          if (cancelled) break;
          for (const p of batch) {
            const key = iconKey(p);
            inflight.delete(key);
            iconCache.set(key, null);
          }
        }
      }
    };

    void runBatches();

    return () => {
      cancelled = true;
      for (const p of missing) {
        inflight.delete(iconKey(p));
      }
    };
  }, [pathSignature, refreshVersion]);

  const resolved: Record<string, string> = {};
  for (const p of paths) {
    const url = iconCache.get(iconKey(p));
    if (url) resolved[p] = url;
  }
  return resolved;
}
