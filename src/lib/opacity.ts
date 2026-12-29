import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { readStoredBorderRadius } from "./appearance";
import { api } from "./tauri";

export const DEFAULT_OPACITY = 1;
export const MIN_OPACITY = 0.45;
export const MAX_OPACITY = 1;
export const OPACITY_STEP = 0.01;
export const OPACITY_PRESETS = [1, 0.92, 0.85, 0.75] as const;

const STORAGE_KEY = "rbox.appOpacity";
const PERSIST_DELAY_MS = 180;

export function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_OPACITY;
  const rounded = Math.round(value * 100) / 100;
  return Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, rounded));
}

export function normalizeOpacity(raw: unknown): number {
  return typeof raw === "number" ? clampOpacity(raw) : DEFAULT_OPACITY;
}

export function formatOpacityPercent(opacity: number): string {
  return `${Math.round(clampOpacity(opacity) * 100)}%`;
}

function readStoredOpacity(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_OPACITY;
    return normalizeOpacity(JSON.parse(raw));
  } catch {
    return DEFAULT_OPACITY;
  }
}

function writeStoredOpacity(value: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // ignore storage quota/availability errors
  }
}

export function useAppOpacity() {
  const [opacity, setOpacityState] = useState<number>(readStoredOpacity);
  const opacityRef = useRef(opacity);
  opacityRef.current = opacity;

  const persistTimerRef = useRef<number | null>(null);
  const dirtyPersistRef = useRef(false);

  const flushPersist = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    if (!dirtyPersistRef.current) return;
    dirtyPersistRef.current = false;
    writeStoredOpacity(opacityRef.current);
  }, []);

  const schedulePersist = useCallback(() => {
    dirtyPersistRef.current = true;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      dirtyPersistRef.current = false;
      writeStoredOpacity(opacityRef.current);
    }, PERSIST_DELAY_MS);
  }, []);

  useEffect(() => {
    const onBeforeUnload = () => flushPersist();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      flushPersist();
    };
  }, [flushPersist]);

  const glass = opacity < DEFAULT_OPACITY;
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-glass", glass);
    root.style.setProperty("--app-opacity", String(opacity));
    return () => {
      root.removeAttribute("data-glass");
      root.style.removeProperty("--app-opacity");
    };
  }, [glass, opacity]);

  // Only switch the native effect when crossing the fully opaque threshold.
  const glassEnabled = useRef(false);
  useEffect(() => {
    if (glassEnabled.current === glass) return;
    glassEnabled.current = glass;
    void api.setWindowGlass(glass).catch(() => undefined);
    void api.setWindowRadius(readStoredBorderRadius(), glass).catch(() => undefined);
  }, [glass]);

  useEffect(() => {
    const syncOpacity = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) {
        setOpacityState(readStoredOpacity());
      }
    };
    window.addEventListener("storage", syncOpacity);
    return () => window.removeEventListener("storage", syncOpacity);
  }, []);

  const setOpacity = useCallback(
    (next: number) => {
      const clamped = clampOpacity(next);
      opacityRef.current = clamped;
      setOpacityState(clamped);
      schedulePersist();
      return clamped;
    },
    [schedulePersist],
  );

  const resetOpacity = useCallback(() => {
    opacityRef.current = DEFAULT_OPACITY;
    setOpacityState(DEFAULT_OPACITY);
    schedulePersist();
    return DEFAULT_OPACITY;
  }, [schedulePersist]);

  const applySyncedOpacity = useCallback((next: number) => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    dirtyPersistRef.current = false;
    const clamped = clampOpacity(next);
    opacityRef.current = clamped;
    setOpacityState(clamped);
    writeStoredOpacity(clamped);
    return clamped;
  }, []);

  return { opacity, setOpacity, resetOpacity, applySyncedOpacity };
}
