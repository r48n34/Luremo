import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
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

  const lastSentRef = useRef<number>(DEFAULT_OPACITY);
  const rafRef = useRef<number | null>(null);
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
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [flushPersist]);

  useEffect(() => {
    if (opacity === lastSentRef.current) return;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const target = opacityRef.current;
      if (target === lastSentRef.current) return;
      lastSentRef.current = target;
      void api.setWindowOpacity(target).catch(() => undefined);
    });
  }, [opacity]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<number>("rbox-opacity-updated", (e) => {
      if (typeof e.payload !== "number" || !Number.isFinite(e.payload)) return;
      const next = clampOpacity(e.payload);
      // Native side already applied opacity to this window; update lastSentRef to avoid echoing back.
      lastSentRef.current = next;
      if (next !== opacityRef.current) {
        opacityRef.current = next;
        setOpacityState(next);
        schedulePersist();
      }
    })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unlisten?.();
    };
  }, [schedulePersist]);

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

  return { opacity, setOpacity, resetOpacity };
}
