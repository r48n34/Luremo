import type { ScreenRecordFormat, ScreenRecorderSettings } from "../types";

export const DEFAULT_SCREEN_RECORDER_SETTINGS: ScreenRecorderSettings = {
  format: "mp4",
  fps: 24,
  includeCursor: true,
  maxDurationSecs: 180,
  filenamePattern: "recording_%y-%mo-%d_%h-%mi-%s",
};

export const SCREEN_RECORD_FORMAT_OPTIONS: readonly {
  id: ScreenRecordFormat;
  label: string;
  ext: string;
  mimeCandidates: readonly string[];
}[] = [
  {
    id: "mp4",
    label: "MP4",
    ext: "mp4",
    mimeCandidates: [
      "video/mp4;codecs=avc1.42E01E",
      "video/mp4;codecs=avc1.4d401f",
      "video/mp4;codecs=h264",
      "video/mp4",
    ],
  },
  {
    id: "webm",
    label: "WebM",
    ext: "webm",
    mimeCandidates: ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"],
  },
  {
    id: "gif",
    label: "GIF",
    ext: "gif",
    mimeCandidates: ["image/gif"],
  },
] as const;

export const SCREEN_RECORD_FPS_OPTIONS = [10, 15, 24, 30] as const;

export const SCREEN_RECORD_DURATION_OPTIONS = [
  { value: 30, label: "30 seconds" },
  { value: 60, label: "1 minute" },
  { value: 180, label: "3 minutes" },
  { value: 300, label: "5 minutes" },
  { value: 600, label: "10 minutes" },
] as const;

export function resolveScreenRecordMimeType(
  format: ScreenRecordFormat,
  isTypeSupported?: (mime: string) => boolean,
): string | null {
  if (format === "gif") return "image/gif";
  const opt = SCREEN_RECORD_FORMAT_OPTIONS.find((o) => o.id === format);
  if (!opt) return null;
  const checker =
    isTypeSupported ??
    (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function"
      ? (mime: string) => MediaRecorder.isTypeSupported(mime)
      : null);
  if (!checker) return null;
  for (const mime of opt.mimeCandidates) {
    if (checker(mime)) return mime;
  }
  return null;
}

export function getSupportedScreenRecordFormats(
  isTypeSupported?: (mime: string) => boolean,
): Record<ScreenRecordFormat, string | null> {
  return {
    mp4: resolveScreenRecordMimeType("mp4", isTypeSupported),
    webm: resolveScreenRecordMimeType("webm", isTypeSupported),
    gif: "image/gif",
  };
}

export function pickFallbackScreenRecordFormat(
  preferred: ScreenRecordFormat,
  supported: Record<ScreenRecordFormat, string | null>,
): ScreenRecordFormat {
  if (supported[preferred]) return preferred;
  if (supported.mp4) return "mp4";
  if (supported.webm) return "webm";
  return "gif";
}

export function formatRecordingDuration(ms: number): string {
  const safe = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSecs = Math.floor(safe / 1000);
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function normalizeScreenRecorderPatch(
  prev: ScreenRecorderSettings,
  patch: Partial<ScreenRecorderSettings>,
): ScreenRecorderSettings {
  const next: ScreenRecorderSettings = { ...prev, ...patch };
  if (next.format === "gif" && next.fps > 20) {
    next.fps = 15;
  }
  return next;
}

export interface ParsedFramePacket {
  seq: number;
  width: number;
  height: number;
  rgba: Uint8ClampedArray<ArrayBuffer>;
}

export function parseFramePacket(buffer: ArrayBuffer): ParsedFramePacket | null {
  if (buffer.byteLength < 16) return null;
  const view = new DataView(buffer);
  const lo = view.getUint32(0, true);
  const hi = view.getUint32(4, true);
  const seq = hi * 4294967296 + lo;
  const width = view.getUint32(8, true);
  const height = view.getUint32(12, true);
  if (width === 0 || height === 0) return null;
  const expected = width * height * 4;
  if (buffer.byteLength !== 16 + expected) return null;
  const rgba = new Uint8ClampedArray(buffer, 16, expected);
  return { seq, width, height, rgba };
}
