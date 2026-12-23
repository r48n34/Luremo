import { Image as ImageIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/tauri";
import type { ScreenshotHistoryItem } from "../../types";

const waiting = new Set<() => Promise<void>>();
let active = 0;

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

export function ScreenshotThumbnail({ item, size }: { item: ScreenshotHistoryItem; size: number }) {
  const placeholder = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!item.hasThumbnail || !placeholder.current || src) return;
    let cancelled = false;
    const load = async () => {
      const url = await api.getScreenshotThumbnail(item.id).catch(() => null);
      if (!cancelled) setSrc(url);
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (cancelled || !entry.isIntersecting) return;
        observer.disconnect();
        waiting.add(load);
        pumpQueue();
      },
      { rootMargin: "300px" },
    );
    observer.observe(placeholder.current);
    return () => {
      cancelled = true;
      observer.disconnect();
      waiting.delete(load);
    };
  }, [item, src]);

  return src && item.hasThumbnail ? (
    <img src={src} alt="" loading="lazy" />
  ) : (
    <span ref={placeholder} className="ss-card-placeholder">
      <ImageIcon size={size} strokeWidth={1.4} />
    </span>
  );
}
