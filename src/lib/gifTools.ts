import type { GifEncodeOptions, GifMediaKind } from "../types";

export const GIF_IMAGE_EXTS = [
  "png",
  "jpg",
  "jpeg",
  "webp",
  "bmp",
  "tif",
  "tiff",
  "gif",
  "ico",
] as const;

export const GIF_VIDEO_EXTS = ["mp4", "mov", "webm", "mkv", "m4v", "avi", "ogv"] as const;

export const GIF_ALL_ACCEPTED_EXTS = [...GIF_IMAGE_EXTS, ...GIF_VIDEO_EXTS] as const;

export type GifPresetId =
  | "balanced"
  | "tiny-fast"
  | "crisp-hd"
  | "screen-recording"
  | "pixel-art"
  | "reaction";

export interface GifPreset {
  id: GifPresetId;
  label: string;
  tagline: string;
  bestFor: string;
  sizeTag: string;
  speedTag: string;
  options: Partial<GifEncodeOptions>;
}

export const DEFAULT_GIF_OPTIONS: GifEncodeOptions = {
  maxWidth: 480,
  fps: 12,
  sequenceDelayMs: null,
  speedMultiplier: 1,
  maxColors: 128,
  quantizer: "balanced",
  encodeSpeed: 10,
  dither: "ordered",
  resizeFilter: "bilinear",
  deltaOptimize: true,
  fuzzTolerance: 4,
  playback: "forward",
  loopCount: 0,
  trimStartSecs: null,
  trimEndSecs: null,
};

export const GIF_PRESETS: readonly GifPreset[] = [
  {
    id: "balanced",
    label: "Balanced",
    tagline: "Good look and compact size for everyday sharing.",
    bestFor: "Most clips & images",
    sizeTag: "Medium size",
    speedTag: "Fast",
    options: {
      maxWidth: 480,
      fps: 12,
      maxColors: 128,
      quantizer: "balanced",
      encodeSpeed: 10,
      dither: "ordered",
      resizeFilter: "bilinear",
      deltaOptimize: true,
      fuzzTolerance: 4,
    },
  },
  {
    id: "tiny-fast",
    label: "Small & Fast",
    tagline: "Fastest export with tiny files for Discord, Slack, or email.",
    bestFor: "Quick chat sharing",
    sizeTag: "Tiny file",
    speedTag: "Instant",
    options: {
      maxWidth: 320,
      fps: 8,
      maxColors: 64,
      quantizer: "fast",
      encodeSpeed: 22,
      dither: "none",
      resizeFilter: "bilinear",
      deltaOptimize: true,
      fuzzTolerance: 10,
    },
  },
  {
    id: "crisp-hd",
    label: "Crisp HD",
    tagline: "Rich colors and smooth motion for demos and social posts.",
    bestFor: "Videos & photos",
    sizeTag: "Larger file",
    speedTag: "Thorough",
    options: {
      maxWidth: 720,
      fps: 15,
      maxColors: 256,
      quantizer: "quality",
      encodeSpeed: 4,
      dither: "floyd",
      resizeFilter: "lanczos3",
      deltaOptimize: true,
      fuzzTolerance: 2,
    },
  },
  {
    id: "screen-recording",
    label: "Screen Recording",
    tagline: "Sharp UI text and huge size savings on mostly-static screens.",
    bestFor: "Tutorials & bug reports",
    sizeTag: "Very small",
    speedTag: "Fast",
    options: {
      maxWidth: 960,
      fps: 10,
      maxColors: 64,
      quantizer: "balanced",
      encodeSpeed: 12,
      dither: "none",
      resizeFilter: "bilinear",
      deltaOptimize: true,
      fuzzTolerance: 6,
    },
  },
  {
    id: "pixel-art",
    label: "Pixel Art",
    tagline: "Crisp hard edges with zero blur and exact flat colors.",
    bestFor: "Sprites & retro clips",
    sizeTag: "Tiny file",
    speedTag: "Fast",
    options: {
      maxWidth: 480,
      fps: 12,
      maxColors: 32,
      quantizer: "balanced",
      encodeSpeed: 10,
      dither: "none",
      resizeFilter: "nearest",
      deltaOptimize: true,
      fuzzTolerance: 0,
    },
  },
  {
    id: "reaction",
    label: "Sticker / Meme",
    tagline: "Compact looping clip built for reactions and replies.",
    bestFor: "Short loops",
    sizeTag: "Small file",
    speedTag: "Very fast",
    options: {
      maxWidth: 360,
      fps: 12,
      maxColors: 128,
      quantizer: "fast",
      encodeSpeed: 18,
      dither: "ordered",
      resizeFilter: "bilinear",
      deltaOptimize: true,
      fuzzTolerance: 6,
      loopCount: 0,
    },
  },
];

export interface GifBalanceProfile {
  step: number;
  label: string;
  description: string;
  options: Partial<GifEncodeOptions>;
}

/** 5-stop intuitive slider between smallest/fastest output and sharpest quality. */
export const GIF_BALANCE_PROFILES: readonly GifBalanceProfile[] = [
  {
    step: 0,
    label: "Smallest & Fastest",
    description: "Lowest size and quickest export — great for chat limits.",
    options: {
      maxWidth: 320,
      fps: 8,
      maxColors: 32,
      quantizer: "fast",
      encodeSpeed: 26,
      dither: "none",
      resizeFilter: "bilinear",
      deltaOptimize: true,
      fuzzTolerance: 12,
    },
  },
  {
    step: 1,
    label: "Compact",
    description: "Lightweight file with clean, readable frames.",
    options: {
      maxWidth: 400,
      fps: 10,
      maxColors: 64,
      quantizer: "fast",
      encodeSpeed: 18,
      dither: "ordered",
      resizeFilter: "bilinear",
      deltaOptimize: true,
      fuzzTolerance: 8,
    },
  },
  {
    step: 2,
    label: "Balanced",
    description: "Recommended mix of clarity, file size, and speed.",
    options: {
      maxWidth: 480,
      fps: 12,
      maxColors: 128,
      quantizer: "balanced",
      encodeSpeed: 10,
      dither: "ordered",
      resizeFilter: "bilinear",
      deltaOptimize: true,
      fuzzTolerance: 4,
    },
  },
  {
    step: 3,
    label: "High Quality",
    description: "Smoother motion and richer gradients; larger file.",
    options: {
      maxWidth: 640,
      fps: 15,
      maxColors: 192,
      quantizer: "quality",
      encodeSpeed: 6,
      dither: "ordered",
      resizeFilter: "lanczos3",
      deltaOptimize: true,
      fuzzTolerance: 2,
    },
  },
  {
    step: 4,
    label: "Best Quality",
    description: "Maximum color fidelity and smooth playback; slower encode.",
    options: {
      maxWidth: 800,
      fps: 20,
      maxColors: 256,
      quantizer: "quality",
      encodeSpeed: 2,
      dither: "floyd",
      resizeFilter: "lanczos3",
      deltaOptimize: true,
      fuzzTolerance: 0,
    },
  },
];

export const GIF_SIZE_CHOICES = [
  { label: "Tiny", sub: "320px", value: 320 },
  { label: "Small", sub: "480px", value: 480 },
  { label: "Medium", sub: "720px", value: 720 },
  { label: "Large", sub: "1080px", value: 1080 },
  { label: "Original", sub: "Auto", value: null },
] as const;

export const GIF_FPS_CHOICES = [
  { label: "Light", sub: "8 fps", value: 8 },
  { label: "Normal", sub: "12 fps", value: 12 },
  { label: "Smooth", sub: "18 fps", value: 18 },
  { label: "Fluid", sub: "24 fps", value: 24 },
] as const;

export const GIF_SPEED_CHOICES = [0.5, 1, 1.5, 2] as const;

export const GIF_COLOR_CHOICES = [16, 32, 64, 128, 256] as const;

export function detectGifMediaKind(fileNameOrPath: string): GifMediaKind {
  const dot = fileNameOrPath.lastIndexOf(".");
  const ext = dot >= 0 ? fileNameOrPath.slice(dot + 1).toLowerCase() : "";
  if (ext === "gif") return "gif";
  if ((GIF_VIDEO_EXTS as readonly string[]).includes(ext)) return "video";
  return "image";
}

export function guessVideoMimeType(fileNameOrPath: string): string {
  const dot = fileNameOrPath.lastIndexOf(".");
  const ext = dot >= 0 ? fileNameOrPath.slice(dot + 1).toLowerCase() : "";
  switch (ext) {
    case "mp4":
    case "m4v":
      return "video/mp4";
    case "webm":
      return "video/webm";
    case "mov":
      return "video/quicktime";
    case "mkv":
      return "video/x-matroska";
    case "avi":
      return "video/x-msvideo";
    case "ogv":
      return "video/ogg";
    default:
      return "video/mp4";
  }
}

export function applyGifPreset(
  current: GifEncodeOptions,
  presetId: GifPresetId,
): GifEncodeOptions {
  const found = GIF_PRESETS.find((p) => p.id === presetId);
  if (!found) return current;
  return { ...current, ...found.options };
}

export function applyGifBalanceStep(
  current: GifEncodeOptions,
  step: number,
): GifEncodeOptions {
  const clamped = Math.max(0, Math.min(GIF_BALANCE_PROFILES.length - 1, Math.round(step)));
  return { ...current, ...GIF_BALANCE_PROFILES[clamped].options };
}

export function inferActivePresetId(options: GifEncodeOptions): GifPresetId | null {
  for (const preset of GIF_PRESETS) {
    const entries = Object.entries(preset.options) as [keyof GifEncodeOptions, unknown][];
    if (entries.every(([k, v]) => options[k] === v)) return preset.id;
  }
  return null;
}

export function inferBalanceStep(options: GifEncodeOptions): number {
  let bestStep = 2;
  let bestDist = Infinity;
  for (const profile of GIF_BALANCE_PROFILES) {
    const p = profile.options;
    const widthDiff = Math.abs((options.maxWidth ?? 1200) - (p.maxWidth ?? 1200)) / 200;
    const fpsDiff = Math.abs(options.fps - (p.fps ?? 12)) / 4;
    const colorDiff = Math.abs(options.maxColors - (p.maxColors ?? 128)) / 64;
    const quantDiff = options.quantizer === p.quantizer ? 0 : 1.5;
    const dist = widthDiff + fpsDiff + colorDiff + quantDiff;
    if (dist < bestDist) {
      bestDist = dist;
      bestStep = profile.step;
    }
  }
  return bestStep;
}

export function computeScaledGifSize(
  srcW: number,
  srcH: number,
  maxWidth: number | null,
): { width: number; height: number } {
  const w = Math.max(1, srcW);
  const h = Math.max(1, srcH);
  const limit = maxWidth && maxWidth > 0 ? Math.min(1920, Math.max(32, maxWidth)) : 1920;
  if (w <= limit && h <= 1920) return { width: w, height: h };
  const scale = Math.min(limit / w, 1920 / h);
  return {
    width: Math.max(1, Math.min(1920, Math.round(w * scale))),
    height: Math.max(1, Math.min(1920, Math.round(h * scale))),
  };
}

export function estimateGifFrameCount(
  durationSecs: number,
  fps: number,
  playback: GifEncodeOptions["playback"],
): number {
  if (!Number.isFinite(durationSecs) || durationSecs <= 0) return 0;
  const raw = Math.max(1, Math.min(600, Math.round(durationSecs * Math.max(1, Math.min(30, fps)))));
  if (playback === "boomerang" && raw >= 3) {
    return raw + (raw - 2);
  }
  return raw;
}

export function describeGifTradeoff(options: GifEncodeOptions): {
  sizeHint: string;
  speedHint: string;
  summary: string;
} {
  const colorFactor = options.maxColors / 128;
  const widthFactor = (options.maxWidth ?? 960) / 480;
  const fpsFactor = options.fps / 12;
  const ditherFactor = options.dither === "none" ? 0.72 : options.dither === "ordered" ? 0.9 : 1.18;
  const deltaFactor = options.deltaOptimize ? Math.max(0.45, 0.75 - options.fuzzTolerance * 0.012) : 1.15;
  const weight = colorFactor * widthFactor * fpsFactor * ditherFactor * deltaFactor;

  const sizeHint =
    weight < 0.55
      ? "Very small"
      : weight < 1.15
        ? "Small–Medium"
        : weight < 2.2
          ? "Medium–Large"
          : "Large";

  const quantCost = options.quantizer === "fast" ? 0.5 : options.quantizer === "balanced" ? 1 : 2.1;
  const speedScore = quantCost * widthFactor * (options.fps / 12) * (options.encodeSpeed <= 5 ? 1.5 : 1);
  const speedHint =
    speedScore < 0.65 ? "Very fast" : speedScore < 1.35 ? "Fast" : speedScore < 2.8 ? "Moderate" : "Slower";

  const widthLabel = options.maxWidth ? `${options.maxWidth}px` : "Original size";
  const summary = `${widthLabel} · ${options.fps} fps · ${options.maxColors} colors · ${
    options.deltaOptimize ? "delta on" : "full frames"
  }`;

  return { sizeHint, speedHint, summary };
}

export function formatGifSummaryMeta(item: {
  width?: number | null;
  height?: number | null;
  frameCount?: number | null;
  durationMs?: number | null;
  elapsedMs?: number | null;
}): string {
  const parts: string[] = [];
  if (item.width && item.height) parts.push(`${item.width}×${item.height}`);
  if (item.frameCount && item.frameCount > 0) {
    parts.push(`${item.frameCount} ${item.frameCount === 1 ? "frame" : "frames"}`);
  }
  if (item.durationMs && item.durationMs > 0) {
    parts.push(`${(item.durationMs / 1000).toFixed(1)}s`);
  }
  if (item.elapsedMs && item.elapsedMs > 0) {
    parts.push(`in ${item.elapsedMs < 1000 ? `${item.elapsedMs}ms` : `${(item.elapsedMs / 1000).toFixed(1)}s`}`);
  }
  return parts.join(" · ");
}
