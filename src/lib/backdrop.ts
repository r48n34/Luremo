import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppBackgroundImage } from "../types";
import { api } from "./tauri";

export type BackgroundFit = "cover" | "contain" | "tile";
export type BackgroundAnimationId =
  | "none"
  | "aurora"
  | "ambient-glow"
  | "light-beams"
  | "starlight"
  | "mesh-wave"
  | "spotlight"
  | "horizon-pulse"
  | "nebula-swirl"
  | "water-caustics"
  | "corner-wash"
  | "grid-shimmer"
  | "fireflies"
  | "prism-arc"
  | "sunset-curtain";
export type BackgroundAnimationSpeed = "slow" | "normal" | "fast";

export interface BackdropConfig {
  imageEnabled: boolean;
  imageFit: BackgroundFit;
  imageOpacity: number;
  imageBlur: number;
  animation: BackgroundAnimationId;
  animationSpeed: BackgroundAnimationSpeed;
  animationIntensity: number;
}

export interface BackgroundAnimationPreset {
  id: BackgroundAnimationId;
  label: string;
  description: string;
}

export const BACKGROUND_ANIMATION_PRESETS: readonly BackgroundAnimationPreset[] = [
  { id: "none", label: "None", description: "Clean static surface" },
  { id: "aurora", label: "Aurora Drift", description: "Slow polar color bands" },
  { id: "ambient-glow", label: "Ambient Orbs", description: "Floating soft light pools" },
  { id: "light-beams", label: "Prism Beams", description: "Diagonal drifting light rays" },
  { id: "starlight", label: "Starlight", description: "Gentle twinkling constellations" },
  { id: "mesh-wave", label: "Silk Mesh", description: "Breathing multi-tone gradient" },
  { id: "spotlight", label: "Soft Halo", description: "Warm roving ambient glow" },
  { id: "horizon-pulse", label: "Horizon Glow", description: "Warm rising dusk-line light" },
  { id: "nebula-swirl", label: "Nebula Swirl", description: "Slow orbiting cosmic veil" },
  { id: "water-caustics", label: "Caustic Ripples", description: "Luminous rippling light rings" },
  { id: "corner-wash", label: "Corner Wash", description: "Balanced diagonal corner glow" },
  { id: "grid-shimmer", label: "Grid Shimmer", description: "Glowing subtle dot lattice" },
  { id: "fireflies", label: "Firefly Drift", description: "Warm wandering bokeh embers" },
  { id: "prism-arc", label: "Prism Arc", description: "Sweeping iridescent canopy" },
  { id: "sunset-curtain", label: "Light Curtain", description: "Vertical shimmering drapes" },
] as const;

export const MIN_IMAGE_OPACITY = 0.1;
export const MAX_IMAGE_OPACITY = 1;
export const MIN_IMAGE_BLUR = 0;
export const MAX_IMAGE_BLUR = 24;
export const MIN_ANIM_INTENSITY = 0.1;
export const MAX_ANIM_INTENSITY = 1;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const STORAGE_KEY = "rbox.appBackdrop";
const PERSIST_DELAY_MS = 180;

export const DEFAULT_BACKDROP_CONFIG: BackdropConfig = {
  imageEnabled: true,
  imageFit: "cover",
  imageOpacity: 0.45,
  imageBlur: 0,
  animation: "none",
  animationSpeed: "normal",
  animationIntensity: 0.65,
};

const VALID_FITS = new Set<string>(["cover", "contain", "tile"]);
const VALID_ANIMS = new Set<string>(BACKGROUND_ANIMATION_PRESETS.map((p) => p.id));
const VALID_SPEEDS = new Set<string>(["slow", "normal", "fast"]);

const SAFE_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|bmp);base64,[A-Za-z0-9+/=\s]+$/i;

export function clampImageOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_BACKDROP_CONFIG.imageOpacity;
  const rounded = Math.round(value * 100) / 100;
  return Math.min(MAX_IMAGE_OPACITY, Math.max(MIN_IMAGE_OPACITY, rounded));
}

export function clampImageBlur(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_BACKDROP_CONFIG.imageBlur;
  return Math.min(MAX_IMAGE_BLUR, Math.max(MIN_IMAGE_BLUR, Math.round(value)));
}

export function clampAnimationIntensity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_BACKDROP_CONFIG.animationIntensity;
  const rounded = Math.round(value * 100) / 100;
  return Math.min(MAX_ANIM_INTENSITY, Math.max(MIN_ANIM_INTENSITY, rounded));
}

export function normalizeBackdropConfig(raw: unknown): BackdropConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_BACKDROP_CONFIG };
  }
  const obj = raw as Partial<BackdropConfig>;
  return {
    imageEnabled:
      typeof obj.imageEnabled === "boolean"
        ? obj.imageEnabled
        : DEFAULT_BACKDROP_CONFIG.imageEnabled,
    imageFit:
      typeof obj.imageFit === "string" && VALID_FITS.has(obj.imageFit)
        ? (obj.imageFit as BackgroundFit)
        : DEFAULT_BACKDROP_CONFIG.imageFit,
    imageOpacity:
      typeof obj.imageOpacity === "number"
        ? clampImageOpacity(obj.imageOpacity)
        : DEFAULT_BACKDROP_CONFIG.imageOpacity,
    imageBlur:
      typeof obj.imageBlur === "number"
        ? clampImageBlur(obj.imageBlur)
        : DEFAULT_BACKDROP_CONFIG.imageBlur,
    animation:
      typeof obj.animation === "string" && VALID_ANIMS.has(obj.animation)
        ? (obj.animation as BackgroundAnimationId)
        : DEFAULT_BACKDROP_CONFIG.animation,
    animationSpeed:
      typeof obj.animationSpeed === "string" && VALID_SPEEDS.has(obj.animationSpeed)
        ? (obj.animationSpeed as BackgroundAnimationSpeed)
        : DEFAULT_BACKDROP_CONFIG.animationSpeed,
    animationIntensity:
      typeof obj.animationIntensity === "number"
        ? clampAnimationIntensity(obj.animationIntensity)
        : DEFAULT_BACKDROP_CONFIG.animationIntensity,
  };
}

export function isDefaultBackdropConfig(config: BackdropConfig): boolean {
  return (
    config.imageEnabled === DEFAULT_BACKDROP_CONFIG.imageEnabled &&
    config.imageFit === DEFAULT_BACKDROP_CONFIG.imageFit &&
    config.imageOpacity === DEFAULT_BACKDROP_CONFIG.imageOpacity &&
    config.imageBlur === DEFAULT_BACKDROP_CONFIG.imageBlur &&
    config.animation === DEFAULT_BACKDROP_CONFIG.animation &&
    config.animationSpeed === DEFAULT_BACKDROP_CONFIG.animationSpeed &&
    config.animationIntensity === DEFAULT_BACKDROP_CONFIG.animationIntensity
  );
}

export function hasActiveBackdrop(config: BackdropConfig, hasImage: boolean): boolean {
  return (config.imageEnabled && hasImage) || config.animation !== "none";
}

export function isSafeImageDataUrl(url: string | null | undefined): boolean {
  if (typeof url !== "string" || url.length === 0) return false;
  return SAFE_DATA_IMAGE_RE.test(url);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function animSpeedScale(speed: BackgroundAnimationSpeed): string {
  if (speed === "slow") return "1.5";
  if (speed === "fast") return "0.6";
  return "1";
}

function readStoredConfig(): BackdropConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return { ...DEFAULT_BACKDROP_CONFIG };
    return normalizeBackdropConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_BACKDROP_CONFIG };
  }
}

function writeStoredConfig(value: BackdropConfig): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // ignore storage quota/availability errors
  }
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the selected image file."));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Unexpected file reader result."));
        return;
      }
      const comma = reader.result.indexOf(",");
      resolve(comma >= 0 ? reader.result.slice(comma + 1) : reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function useAppBackdrop(showSettings = false) {
  const [rawConfig, setRawConfig] = useState<BackdropConfig>(readStoredConfig);
  const config = useMemo(() => normalizeBackdropConfig(rawConfig), [rawConfig]);
  const configRef = useRef(config);
  configRef.current = config;

  const [image, setImage] = useState<AppBackgroundImage | null>(null);
  const imageRef = useRef(image);
  imageRef.current = image;

  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const opSeqRef = useRef(0);
  const persistTimerRef = useRef<number | null>(null);
  const dirtyPersistRef = useRef(false);

  const flushPersist = useCallback(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    if (!dirtyPersistRef.current) return;
    dirtyPersistRef.current = false;
    writeStoredConfig(configRef.current);
  }, []);

  const schedulePersist = useCallback(() => {
    dirtyPersistRef.current = true;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      dirtyPersistRef.current = false;
      writeStoredConfig(configRef.current);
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

  const needsImage = config.imageEnabled || showSettings;
  const fetchedOnceRef = useRef(false);
  useEffect(() => {
    if (!needsImage || image || uploading || fetchedOnceRef.current) return;
    fetchedOnceRef.current = true;
    const seq = ++opSeqRef.current;
    void api
      .getAppBackgroundImage()
      .then((loaded) => {
        if (opSeqRef.current === seq) {
          setImage(loaded);
        }
      })
      .catch(() => {
        if (opSeqRef.current === seq) {
          setImage(null);
        }
      });
  }, [needsImage, image, uploading]);

  const hasValidImage = useMemo(() => Boolean(image && isSafeImageDataUrl(image.dataUrl)), [image]);
  const active = hasActiveBackdrop(config, hasValidImage);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.hasBackdrop = active ? "true" : "false";
    root.style.setProperty("--app-bg-image-opacity", String(config.imageOpacity));
    root.style.setProperty("--app-bg-blur", `${config.imageBlur}px`);
    root.style.setProperty("--app-bg-anim-opacity", String(config.animationIntensity));
    root.style.setProperty("--app-bg-anim-scale", animSpeedScale(config.animationSpeed));
  }, [
    active,
    config.animationIntensity,
    config.animationSpeed,
    config.imageBlur,
    config.imageOpacity,
  ]);

  const updateConfig = useCallback(
    (patch: Partial<BackdropConfig>) => {
      setRawConfig((prev) => {
        const next = normalizeBackdropConfig({ ...normalizeBackdropConfig(prev), ...patch });
        configRef.current = next;
        return next;
      });
      schedulePersist();
    },
    [schedulePersist],
  );

  const applySyncedConfig = useCallback((incoming: unknown) => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    dirtyPersistRef.current = false;
    const next = normalizeBackdropConfig(incoming);
    configRef.current = next;
    setRawConfig(next);
    writeStoredConfig(next);
    return next;
  }, []);

  const uploadFromPath = useCallback(
    async (path: string) => {
      const trimmed = path.trim();
      if (!trimmed) return;
      const seq = ++opSeqRef.current;
      setError(null);
      setUploading(true);
      try {
        const saved = await api.saveAppBackgroundImageFromPath(trimmed);
        if (opSeqRef.current !== seq) return;
        setImage(saved);
        updateConfig({ imageEnabled: true });
      } catch (err) {
        if (opSeqRef.current === seq) {
          setError(String(err));
        }
      } finally {
        if (opSeqRef.current === seq) {
          setUploading(false);
        }
      }
    },
    [updateConfig],
  );

  const uploadFromPicker = useCallback(async () => {
    setError(null);
    let picked: string | null = null;
    try {
      picked = await api.pickSingleImage("Select Background Image");
    } catch (err) {
      setError(String(err));
      return;
    }
    if (!picked) return;
    await uploadFromPath(picked);
  }, [uploadFromPath]);

  const uploadFromFile = useCallback(
    async (file: File) => {
      setError(null);
      if (!file.type.startsWith("image/")) {
        setError("Please select a valid image file (PNG, JPEG, WebP, GIF, or BMP).");
        return;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        setError("Background image must be 25 MB or smaller.");
        return;
      }
      const seq = ++opSeqRef.current;
      setUploading(true);
      try {
        const base64 = await readFileAsBase64(file);
        if (opSeqRef.current !== seq) return;
        const saved = await api.saveAppBackgroundImageBytes(file.name, base64);
        if (opSeqRef.current !== seq) return;
        setImage(saved);
        updateConfig({ imageEnabled: true });
      } catch (err) {
        if (opSeqRef.current === seq) {
          setError(String(err));
        }
      } finally {
        if (opSeqRef.current === seq) {
          setUploading(false);
        }
      }
    },
    [updateConfig],
  );

  const removeImage = useCallback(async () => {
    const seq = ++opSeqRef.current;
    const prevImage = imageRef.current;
    const prevEnabled = configRef.current.imageEnabled;

    fetchedOnceRef.current = true;
    setError(null);
    setUploading(false);
    setImage(null);
    updateConfig({ imageEnabled: false });

    try {
      await api.clearAppBackgroundImage();
    } catch (err) {
      if (opSeqRef.current === seq) {
        setImage(prevImage);
        updateConfig({ imageEnabled: prevEnabled });
        setError(String(err));
      }
    }
  }, [updateConfig]);

  const resetBackdrop = useCallback(async () => {
    const seq = ++opSeqRef.current;
    const prevImage = imageRef.current;
    const prevConfig = configRef.current;

    fetchedOnceRef.current = true;
    setError(null);
    setUploading(false);
    setImage(null);
    setRawConfig({ ...DEFAULT_BACKDROP_CONFIG });
    configRef.current = { ...DEFAULT_BACKDROP_CONFIG };
    schedulePersist();

    try {
      await api.clearAppBackgroundImage();
    } catch (err) {
      if (opSeqRef.current === seq) {
        setImage(prevImage);
        setRawConfig(prevConfig);
        configRef.current = prevConfig;
        schedulePersist();
        setError(String(err));
      }
    }
  }, [schedulePersist]);

  return useMemo(
    () => ({
      config,
      image,
      uploading,
      error,
      active,
      updateConfig,
      applySyncedConfig,
      uploadFromPicker,
      uploadFromPath,
      uploadFromFile,
      removeImage,
      resetBackdrop,
    }),
    [
      active,
      applySyncedConfig,
      config,
      error,
      image,
      removeImage,
      resetBackdrop,
      updateConfig,
      uploadFromFile,
      uploadFromPath,
      uploadFromPicker,
      uploading,
    ],
  );
}
