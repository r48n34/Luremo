import { useCallback, useEffect, useRef } from "react";
import { api } from "./tauri";
import { useLocal } from "./workbench";

export const DEFAULT_ZOOM = 1.0;
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2.0;
export const ZOOM_STEP = 0.1;

export type ZoomAction = "in" | "out" | "reset";

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_ZOOM;
  const rounded = Math.round(value * 100) / 100;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, rounded));
}

export function normalizeZoom(raw: unknown): number {
  return typeof raw === "number" ? clampZoom(raw) : DEFAULT_ZOOM;
}

export function stepZoom(current: number, delta: -1 | 1): number {
  const base = clampZoom(current);
  return clampZoom(base + delta * ZOOM_STEP);
}

export function formatZoomPercent(zoom: number): string {
  return `${Math.round(clampZoom(zoom) * 100)}%`;
}

export function resolveZoomAction(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "key" | "code" | "isComposing">,
): ZoomAction | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing) return null;
  if (e.key === "+" || e.key === "=" || e.code === "Equal" || e.code === "NumpadAdd") {
    return "in";
  }
  if (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract") {
    return "out";
  }
  if (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0") {
    return "reset";
  }
  return null;
}

export function useAppZoom() {
  const [rawZoom, setRawZoom] = useLocal<number>("appZoom", DEFAULT_ZOOM);
  const zoom = normalizeZoom(rawZoom);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  useEffect(() => {
    void api.setWindowZoom(zoom).catch(() => undefined);
  }, [zoom]);

  const setZoom = useCallback(
    (next: number) => {
      const clamped = clampZoom(next);
      zoomRef.current = clamped;
      setRawZoom(clamped);
      return clamped;
    },
    [setRawZoom],
  );

  const zoomIn = useCallback(() => {
    const next = stepZoom(zoomRef.current, 1);
    zoomRef.current = next;
    setRawZoom(next);
    return next;
  }, [setRawZoom]);

  const zoomOut = useCallback(() => {
    const next = stepZoom(zoomRef.current, -1);
    zoomRef.current = next;
    setRawZoom(next);
    return next;
  }, [setRawZoom]);

  const resetZoom = useCallback(() => {
    zoomRef.current = DEFAULT_ZOOM;
    setRawZoom(DEFAULT_ZOOM);
    return DEFAULT_ZOOM;
  }, [setRawZoom]);

  const applyAction = useCallback(
    (action: ZoomAction): number => {
      if (action === "in") return zoomIn();
      if (action === "out") return zoomOut();
      return resetZoom();
    },
    [resetZoom, zoomIn, zoomOut],
  );

  return { zoom, setZoom, zoomIn, zoomOut, resetZoom, applyAction };
}
