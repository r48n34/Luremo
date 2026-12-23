import type {
  RecordingChannels,
  RecordingFormat,
  RecordingSampleRate,
} from "../types";

export interface RecordingSettings {
  format: RecordingFormat;
  sampleRate: RecordingSampleRate;
  channels: RecordingChannels;
  bitrateKbps: number;
  deviceId: string;
  filePrefix: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
}

export const DEFAULT_RECORDING_SETTINGS: RecordingSettings = {
  format: "wav",
  sampleRate: 48000,
  channels: 1,
  bitrateKbps: 128,
  deviceId: "",
  filePrefix: "Recording",
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
};

export interface RecordingFormatOption {
  id: RecordingFormat;
  shortLabel: string;
  hint: string;
  ext: RecordingFormat;
  lossless: boolean;
  mimeCandidates: readonly string[];
}

export const RECORDING_FORMAT_OPTIONS: readonly RecordingFormatOption[] = [
  {
    id: "wav",
    shortLabel: "WAV",
    hint: "Uncompressed 16-bit PCM. Works everywhere with lossless quality.",
    ext: "wav",
    lossless: true,
    mimeCandidates: [],
  },
  {
    id: "webm",
    shortLabel: "WebM",
    hint: "Compact Opus audio recorded directly by the app.",
    ext: "webm",
    lossless: false,
    mimeCandidates: ["audio/webm;codecs=opus", "audio/webm"],
  },
  {
    id: "ogg",
    shortLabel: "OGG",
    hint: "Open Opus audio container when supported by your system.",
    ext: "ogg",
    lossless: false,
    mimeCandidates: ["audio/ogg;codecs=opus", "audio/ogg"],
  },
  {
    id: "m4a",
    shortLabel: "M4A",
    hint: "AAC audio in an MP4 container when supported by your system.",
    ext: "m4a",
    lossless: false,
    mimeCandidates: ["audio/mp4;codecs=mp4a.40.2", "audio/mp4"],
  },
];

export const RECORDING_SAMPLE_RATES: readonly { value: RecordingSampleRate; label: string }[] = [
  { value: 16000, label: "16 kHz" },
  { value: 44100, label: "44.1 kHz" },
  { value: 48000, label: "48 kHz" },
];

export const RECORDING_BITRATE_OPTIONS: readonly { value: number; shortLabel: string }[] = [
  { value: 64, shortLabel: "64" },
  { value: 96, shortLabel: "96" },
  { value: 128, shortLabel: "128" },
  { value: 192, shortLabel: "192" },
  { value: 256, shortLabel: "256" },
];

export function isLosslessRecordingFormat(format: RecordingFormat): boolean {
  return format === "wav";
}

export function resolveSupportedMimeType(
  format: RecordingFormat,
  isTypeSupported?: (mime: string) => boolean,
): string | null {
  if (format === "wav") return "audio/wav";
  const option = RECORDING_FORMAT_OPTIONS.find((opt) => opt.id === format);
  if (!option) return null;
  const checker =
    isTypeSupported ??
    (typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function"
      ? (mime: string) => MediaRecorder.isTypeSupported(mime)
      : null);
  if (!checker) return null;
  for (const candidate of option.mimeCandidates) {
    if (checker(candidate)) return candidate;
  }
  return null;
}

export function getSupportedRecordingFormats(
  isTypeSupported?: (mime: string) => boolean,
): Record<RecordingFormat, string | null> {
  return {
    wav: "audio/wav",
    webm: resolveSupportedMimeType("webm", isTypeSupported),
    ogg: resolveSupportedMimeType("ogg", isTypeSupported),
    m4a: resolveSupportedMimeType("m4a", isTypeSupported),
  };
}

export function formatRecordingTimestamp(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`,
  ].join("_");
}

export function buildRecordingFileStem(prefix: string, date: Date = new Date()): string {
  const cleaned = prefix
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/^\.+|\.+$/g, "")
    .trim();
  const base = cleaned || "Recording";
  return `${base}_${formatRecordingTimestamp(date)}`;
}

export function formatRecordingClock(elapsedMs: number): string {
  const safeMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0
    ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

export function buildWavHeader(
  dataBytes: number,
  sampleRate: number,
  channels: number,
  bitsPerSample = 16,
): Uint8Array {
  const safeDataBytes = Math.max(0, Math.min(0xffff_ffff - 36, Math.floor(dataBytes)));
  const blockAlign = (channels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const buffer = new ArrayBuffer(44);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + safeDataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, "data");
  view.setUint32(40, safeDataBytes, true);

  return new Uint8Array(buffer);
}

/**
 * Interleaves per-channel Float32 PCM arrays into signed 16-bit little-endian PCM bytes.
 */
export function interleaveFloat32ToInt16Pcm(channels: readonly Float32Array[]): Uint8Array {
  const channelCount = channels.length;
  if (channelCount === 0) return new Uint8Array(0);
  const frameCount = channels[0].length;
  const buffer = new ArrayBuffer(frameCount * channelCount * 2);
  const view = new DataView(buffer);

  let offset = 0;
  for (let i = 0; i < frameCount; i += 1) {
    for (let ch = 0; ch < channelCount; ch += 1) {
      const sample = channels[ch][i] ?? 0;
      const clamped = Math.max(-1, Math.min(1, sample));
      const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      view.setInt16(offset, Math.round(int16), true);
      offset += 2;
    }
  }
  return new Uint8Array(buffer);
}

export function concatUint8Arrays(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, i + CHUNK_SIZE);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

export function normalizeRecordingSettings(raw: Partial<RecordingSettings> | null | undefined): RecordingSettings {
  const format: RecordingFormat =
    raw?.format && RECORDING_FORMAT_OPTIONS.some((opt) => opt.id === raw.format)
      ? raw.format
      : DEFAULT_RECORDING_SETTINGS.format;
  const sampleRate: RecordingSampleRate =
    raw?.sampleRate === 16000 || raw?.sampleRate === 44100 || raw?.sampleRate === 48000
      ? raw.sampleRate
      : DEFAULT_RECORDING_SETTINGS.sampleRate;
  const channels: RecordingChannels = raw?.channels === 2 ? 2 : 1;
  const bitrateKbps =
    typeof raw?.bitrateKbps === "number" && Number.isFinite(raw.bitrateKbps)
      ? Math.min(256, Math.max(64, Math.round(raw.bitrateKbps)))
      : DEFAULT_RECORDING_SETTINGS.bitrateKbps;

  return {
    format,
    sampleRate,
    channels,
    bitrateKbps,
    deviceId: typeof raw?.deviceId === "string" ? raw.deviceId : "",
    filePrefix:
      typeof raw?.filePrefix === "string"
        ? raw.filePrefix
        : DEFAULT_RECORDING_SETTINGS.filePrefix,
    echoCancellation:
      typeof raw?.echoCancellation === "boolean"
        ? raw.echoCancellation
        : DEFAULT_RECORDING_SETTINGS.echoCancellation,
    noiseSuppression:
      typeof raw?.noiseSuppression === "boolean"
        ? raw.noiseSuppression
        : DEFAULT_RECORDING_SETTINGS.noiseSuppression,
    autoGainControl:
      typeof raw?.autoGainControl === "boolean"
        ? raw.autoGainControl
        : DEFAULT_RECORDING_SETTINGS.autoGainControl,
  };
}
