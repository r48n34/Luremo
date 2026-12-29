import { fuzzyFilter } from "./fuzzy";
import type {
  AudioOutputFormat,
  ImageOutputFormat,
  MediaFileInfo,
  MediaItemResult,
} from "../types";

export interface QueuedMediaItem extends MediaFileInfo {
  status: "ready" | "running" | "done" | "error" | "cancelled";
  progress: number;
  outputPath: string | null;
  outputSize: number | null;
  jobError: string | null;
}

// Progress events may arrive after the command returns, or be missed altogether.
export function finalizeMediaQueue(queue: QueuedMediaItem[], results: MediaItemResult[]) {
  const byPath = new Map(results.map((result) => [result.path, result]));
  return queue.map((item): QueuedMediaItem => {
    const result = byPath.get(item.path);
    if (!result) {
      return item.status === "running" ? { ...item, status: "ready", progress: 0 } : item;
    }
    return {
      ...item,
      status: result.cancelled ? "cancelled" : result.ok ? "done" : "error",
      progress: result.ok ? 100 : 0,
      outputPath: result.outputPath,
      outputSize: result.outputSize,
      jobError: result.error,
    };
  });
}

export type MediaToolId =
  | "image-converter"
  | "image-editor"
  | "image-optimizer"
  | "gif-studio"
  | "pdf-studio"
  | "qr-studio"
  | "color-studio"
  | "archive-studio"
  | "audio-extractor"
  | "sound-recorder"
  | "api-client"
  | "dev-utilities";
export type MediaCategory = "all" | "image" | "pdf" | "everyday" | "audio" | "dev";
export type MediaCategoryId = Exclude<MediaCategory, "all">;
export type ToolsNavSelection = MediaCategory | "pinned";

export const PINNED_TOOLS_KEY = "rbox.tools.pinned";

export function readPinnedTools() {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(PINNED_TOOLS_KEY) ?? "[]");
    return Array.isArray(ids) ? MEDIA_TOOLS.filter((tool) => ids.includes(tool.id)) : [];
  } catch {
    return [];
  }
}

export interface MediaCategoryMeta {
  id: MediaCategoryId;
  label: string;
  summary: string;
  description: string;
  searchPlaceholder: string;
  keywords: string;
}

export const MEDIA_CATEGORIES: readonly MediaCategoryMeta[] = [
  {
    id: "image",
    label: "Images",
    summary: "Convert, edit & optimize",
    description: "Batch-convert, crop, annotate, compress, and scrub metadata from images locally.",
    searchPlaceholder: "Search within Images (png, webp, crop, exif, resize)...",
    keywords:
      "image images photo picture graphic screenshot png jpg jpeg webp gif bmp tiff ico exif crop edit compress optimize",
  },
  {
    id: "pdf",
    label: "PDF",
    summary: "Merge, split, sign & lock",
    description:
      "Organize pages, export to images or text, sign, watermark, compress, and encrypt PDFs offline.",
    searchPlaceholder: "Search within PDF (merge, split, sign, watermark, lock)...",
    keywords:
      "pdf document doc merge split extract reorder rotate export sign watermark compress encrypt decrypt password",
  },
  {
    id: "audio",
    label: "Audio & video",
    summary: "Extract tracks & record",
    description:
      "Extract stereo audio from videos, re-encode formats, or record directly from your microphone.",
    searchPlaceholder: "Search within Audio & video (mp3, wav, mkv, mic, record)...",
    keywords:
      "audio video sound music track voice mic microphone record mp4 mov webm mkv mp3 m4a aac wav ogg flac",
  },
  {
    id: "everyday",
    label: "Everyday",
    summary: "Colors, archives & QR",
    description:
      "Handy desktop essentials for picking colors, inspecting or encrypting archives, and scanning QR codes.",
    searchPlaceholder: "Search within Everyday (qr, color, oklch, zip, encrypt)...",
    keywords:
      "everyday utility color palette eyedropper wcag oklch archive zip tar gz vault encrypt decrypt lenc qr wifi vcard",
  },
  {
    id: "dev",
    label: "Developer",
    summary: "API client & transforms",
    description:
      "Send local HTTP/REST requests, format JSON, decode JWTs, test regex, and search clipboard history.",
    searchPlaceholder: "Search within Developer (http, curl, json, jwt, regex)...",
    keywords:
      "developer dev code api http rest postman curl json jwt base64 url timestamp regex uuid sha256 hash clipboard",
  },
];

export interface MediaToolMeta {
  id: MediaToolId;
  name: string;
  shortName: string;
  subtitle: string;
  description: string;
  category: Exclude<MediaCategory, "all">;
  acceptedExtensions: readonly string[];
  outputFormats: readonly string[];
  maxSizeLabel: string;
  keywords: string;
}

export const IMAGE_ACCEPTED_EXTS = [
  "png",
  "jpg",
  "jpeg",
  "bmp",
  "tif",
  "tiff",
  "gif",
  "webp",
  "ico",
] as const;

export const PDF_ACCEPTED_EXTS = ["pdf"] as const;

export const ARCHIVE_ACCEPTED_EXTS = ["zip", "tar", "tgz", "gz", "lenc"] as const;

export const AUDIO_VIDEO_ACCEPTED_EXTS = [
  "mp4",
  "mov",
  "webm",
  "mkv",
  "mp3",
  "wav",
  "ogg",
  "flac",
] as const;

export const IMAGE_FORMAT_OPTIONS: readonly {
  id: ImageOutputFormat;
  label: string;
  shortLabel: string;
  hint: string;
  ext: string;
  lossless: boolean;
}[] = [
  {
    id: "jpeg",
    label: "JPEG — photos, small files",
    shortLabel: "JPEG",
    hint: "Best for photos and smaller files.",
    ext: "jpg",
    lossless: false,
  },
  {
    id: "webp",
    label: "WebP — lossless (pure Rust)",
    shortLabel: "WebP",
    hint: "Lossless compression with transparency.",
    ext: "webp",
    lossless: true,
  },
  {
    id: "png",
    label: "PNG — lossless, transparency",
    shortLabel: "PNG",
    hint: "Lossless quality with full alpha support.",
    ext: "png",
    lossless: true,
  },
  {
    id: "bmp",
    label: "BMP — uncompressed",
    shortLabel: "BMP",
    hint: "Uncompressed bitmap on a white background.",
    ext: "bmp",
    lossless: true,
  },
  {
    id: "gif",
    label: "GIF — indexed color",
    shortLabel: "GIF",
    hint: "Classic web image format (single frame).",
    ext: "gif",
    lossless: true,
  },
  {
    id: "tiff",
    label: "TIFF — archival lossless",
    shortLabel: "TIFF",
    hint: "High-compatibility print and archival format.",
    ext: "tiff",
    lossless: true,
  },
  {
    id: "ico",
    label: "ICO — favicon pack (16–256px)",
    shortLabel: "ICO",
    hint: "Multi-size Windows/web favicon bundle.",
    ext: "ico",
    lossless: true,
  },
];

export const AUDIO_FORMAT_OPTIONS: readonly {
  id: AudioOutputFormat;
  label: string;
  shortLabel: string;
  hint: string;
  ext: string;
  lossless: boolean;
}[] = [
  {
    id: "mp3",
    label: "MP3 — best compatibility",
    shortLabel: "MP3",
    hint: "Widely supported lossy audio.",
    ext: "mp3",
    lossless: false,
  },
  {
    id: "m4a",
    label: "M4A — AAC audio",
    shortLabel: "M4A",
    hint: "Efficient AAC audio with fast start.",
    ext: "m4a",
    lossless: false,
  },
  {
    id: "wav",
    label: "WAV — uncompressed PCM",
    shortLabel: "WAV",
    hint: "Uncompressed stereo PCM audio.",
    ext: "wav",
    lossless: true,
  },
  {
    id: "ogg",
    label: "OGG — Vorbis audio",
    shortLabel: "OGG",
    hint: "Open Vorbis lossy compression.",
    ext: "ogg",
    lossless: false,
  },
  {
    id: "flac",
    label: "FLAC — lossless",
    shortLabel: "FLAC",
    hint: "Bit-exact lossless compression.",
    ext: "flac",
    lossless: true,
  },
];

export const AUDIO_BITRATE_OPTIONS: readonly {
  value: number;
  shortLabel: string;
  label: string;
}[] = [
  { value: 96, shortLabel: "96", label: "96 kbps (compact)" },
  { value: 128, shortLabel: "128", label: "128 kbps (standard)" },
  { value: 192, shortLabel: "192", label: "192 kbps (recommended)" },
  { value: 256, shortLabel: "256", label: "256 kbps (high)" },
  { value: 320, shortLabel: "320", label: "320 kbps (maximum)" },
];

export const MEDIA_TOOLS: readonly MediaToolMeta[] = [
  {
    id: "image-converter",
    name: "Transfer file local",
    shortName: "File converter",
    subtitle: "Convert and resize images locally with no file size limit.",
    description:
      "Batch-convert and resize PNG, JPEG, WebP, BMP, TIFF, GIF, and ICO files directly on your PC with SIMD speed.",
    category: "image",
    acceptedExtensions: ["png", "jpeg", "bmp", "tiff", "gif", "webp", "ico"],
    outputFormats: ["JPEG", "WebP", "PNG", "BMP", "GIF", "TIFF", "ICO"],
    maxSizeLabel: "No file size limit",
    keywords:
      "transfer file local image convert resize scale quality png jpg jpeg bmp tiff gif webp ico favicon photo picture transparent strip metadata exif",
  },
  {
    id: "image-editor",
    name: "Fast image editor",
    shortName: "Image editor",
    subtitle: "Crop, annotate, redact, frame, and adjust images in seconds.",
    description:
      "Edit photos or screenshots with crop, rotate, flip, adjustments, arrows, numbered steps, pixelate/blur redaction, and gradient frames — exported in Rust.",
    category: "image",
    acceptedExtensions: ["png", "jpeg", "bmp", "tiff", "gif", "webp", "ico"],
    outputFormats: ["PNG", "JPEG", "WebP", "BMP", "GIF", "TIFF", "ICO"],
    maxSizeLabel: "Rust full-res export",
    keywords:
      "fast image editor crop rotate flip resize brightness contrast saturation grayscale sepia blur pixelate redact hide draw arrow rectangle ellipse text step badge frame shadow screenshot clipboard",
  },
  {
    id: "image-optimizer",
    name: "Image optimizer & EXIF scrubber",
    shortName: "Image optimizer",
    subtitle: "Compress PNG/JPEG/WebP, hit target KB limits, and scrub GPS/EXIF metadata.",
    description:
      "TinyPNG-style palette quantization + oxipng, target file-size binary search, before/after comparison slider, and lossless EXIF/GPS removal.",
    category: "image",
    acceptedExtensions: ["png", "jpeg", "webp", "bmp", "tiff", "gif"],
    outputFormats: ["PNG", "JPEG", "WebP", "EXIF"],
    maxSizeLabel: "Offline · pure Rust",
    keywords:
      "compress tinypng shrink optimize oxipng palette quantize target size kb exif gps metadata privacy scrub clean",
  },
  {
    id: "gif-studio",
    name: "GIF Studio (Media to GIF)",
    shortName: "GIF Studio",
    subtitle: "Turn videos, animated GIFs, and images into optimized GIFs with easy presets.",
    description:
      "Convert MP4/MOV/WebM/MKV videos, animated GIFs, or image sequences into compact GIFs locally with one-click presets, a size-vs-speed slider, delta optimization, and full color/dither controls.",
    category: "image",
    acceptedExtensions: ["mp4", "mov", "webm", "mkv", "png", "jpeg", "webp", "bmp", "gif"],
    outputFormats: ["GIF"],
    maxSizeLabel: "Offline · pure Rust",
    keywords:
      "gif studio convert video to gif image to gif slideshow sequence animate boomerang ping pong reverse meme sticker reaction slack discord screen recording palette dither speed size compress optimize mp4 mov webm mkv png jpg jpeg webp",
  },
  {
    id: "pdf-studio",
    name: "PDF Studio",
    shortName: "PDF Studio",
    subtitle: "Merge, split, organize, export, sign, watermark, compress, and lock PDFs.",
    description:
      "Full offline PDF toolkit powered by pure Rust: merge/split/organize, export pages to images/text, visual signature & watermark, real image compression, and AES-256 lock/unlock.",
    category: "pdf",
    acceptedExtensions: ["pdf"],
    outputFormats: ["PDF", "PNG", "JPG", "TXT"],
    maxSizeLabel: "No uploads · pure Rust",
    keywords:
      "pdf studio pdfsam merge split extract reorder rotate delete blank page organize images to pdf export text sign signature watermark page numbers compress optimize metadata title author bookmarks lock unlock encrypt decrypt aes password",
  },
  {
    id: "color-studio",
    name: "Color Studio",
    shortName: "Color Studio",
    subtitle: "Screen eyedropper, OKLCH/Tailwind converter, WCAG checker, and image palettes.",
    description:
      "Pick pixels from anywhere on screen, convert HEX/RGB/HSL/OKLCH/CMYK & nearest Tailwind token, check & auto-fix WCAG AA/AAA contrast, build shade ramps, and extract palettes from images.",
    category: "everyday",
    acceptedExtensions: ["png", "jpeg", "webp", "bmp", "gif"],
    outputFormats: ["HEX", "OKLCH", "WCAG", "CSS"],
    maxSizeLabel: "Offline · pure Rust",
    keywords:
      "color picker eyedropper loupe palette hex rgb hsl oklch cmyk tailwind wcag contrast aa aaa gradient shade ramp",
  },
  {
    id: "archive-studio",
    name: "Archive Studio & Encryptor",
    shortName: "Archive & Vault",
    subtitle: "Inspect & extract ZIP/TAR.GZ, create AES-256 ZIPs, or encrypt files (.lenc).",
    description:
      "Browse archives without extracting, selectively unzip with Zip-Slip protection, build compressed archives, and encrypt/decrypt files with streaming AES-256-GCM + Argon2id.",
    category: "everyday",
    acceptedExtensions: ["zip", "tar", "tgz", "gz", "lenc"],
    outputFormats: ["ZIP", "TAR.GZ", ".LENC"],
    maxSizeLabel: "Offline · pure Rust",
    keywords:
      "archive zip tar gz tgz extract unzip compress aes encrypt decrypt vault password lenc argon2",
  },
  {
    id: "qr-studio",
    name: "QR Studio",
    shortName: "QR Studio",
    subtitle: "Create custom QR codes and scan from files, clipboard, or screen.",
    description:
      "Generate URL, Wi-Fi, vCard, email, SMS, or text QR codes (SVG/PNG/logo/batch) and decode QR codes from images, clipboard paste, screen region capture, or webcam.",
    category: "everyday",
    acceptedExtensions: ["png", "jpeg", "webp", "bmp", "gif", "tiff"],
    outputFormats: ["SVG", "PNG"],
    maxSizeLabel: "Offline · pure Rust",
    keywords:
      "qr code studio make create generate scan decode reader wifi vcard url email sms batch logo svg png clipboard camera screen capture",
  },
  {
    id: "audio-extractor",
    name: "Audio extractor",
    shortName: "Audio extractor",
    subtitle: "Extract stereo 48 kHz audio locally with no file size limit.",
    description:
      "Pull audio tracks from videos or re-encode audio to MP3, M4A, WAV, OGG, or FLAC using the built-in pure-Rust engine.",
    category: "audio",
    acceptedExtensions: ["mp4", "mov", "webm", "mkv", "mp3", "wav", "ogg", "flac"],
    outputFormats: ["MP3", "M4A", "WAV", "OGG", "FLAC"],
    maxSizeLabel: "No file size limit",
    keywords:
      "audio extractor video sound track mp4 mov webm mkv mp3 m4a aac wav ogg vorbis flac lossless bitrate stereo",
  },
  {
    id: "sound-recorder",
    name: "Sound recorder",
    shortName: "Sound recorder",
    subtitle: "Record from your microphone directly to your PC.",
    description:
      "Capture microphone audio locally in WAV, WebM, OGG, or M4A and save directly to your Downloads or preset folder.",
    category: "audio",
    acceptedExtensions: [],
    outputFormats: ["WAV", "WebM", "OGG", "M4A"],
    maxSizeLabel: "No file size limit",
    keywords:
      "sound recorder microphone mic voice memo record audio wav webm ogg m4a opus aac pcm capture",
  },
  {
    id: "api-client",
    name: "Local API Client",
    shortName: "API Client",
    subtitle: "HTTP/REST client with collections, OS keyring secrets, and cURL import/export.",
    description:
      "Send GET/POST/PUT/PATCH/DELETE requests via Rust reqwest (zero CORS), manage local collections & environments with secrets in OS Credential Manager, and import/export cURL.",
    category: "dev",
    acceptedExtensions: [],
    outputFormats: ["HTTP", "REST", "JSON", "cURL"],
    maxSizeLabel: "Local collections · no CORS",
    keywords:
      "api client http rest postman insomnia curl request json headers auth bearer env secret",
  },
  {
    id: "dev-utilities",
    name: "Dev utilities",
    shortName: "Dev utilities",
    subtitle: "Local text transforms and in-memory clipboard history.",
    description:
      "Format JSON, decode JWT, encode Base64 or URL, convert timestamps, test regex, hash text, and search clipboard history.",
    category: "dev",
    acceptedExtensions: [],
    outputFormats: ["JSON", "JWT", "Base64", "URL", "Time", "Regex", "SHA-256"],
    maxSizeLabel: "In memory only",
    keywords:
      "dev utilities json format minify jwt decode base64 url encode timestamp unix iso regex uuid sha256 hash clipboard history",
  },
];

export function filterMediaTools(query: string, category: MediaCategory = "all"): MediaToolMeta[] {
  const byCategory =
    category === "all"
      ? [...MEDIA_TOOLS]
      : MEDIA_TOOLS.filter((tool) => tool.category === category);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return byCategory;
  const getText = (tool: MediaToolMeta) =>
    `${tool.name} ${tool.shortName} ${tool.description} ${tool.acceptedExtensions.join(" ")} ${tool.outputFormats.join(" ")} ${tool.keywords}`;
  const matched = byCategory.filter((tool) => {
    const haystack = getText(tool).toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
  return fuzzyFilter(matched, query, getText);
}

/**
 * Filters the top-level tool genres (categories) for the left navigation pane.
 * Prefers direct matches against genre label, summary, and keywords so typing
 * "image" surfaces only Images rather than unrelated genres mentioning images;
 * falls back to matching contained tools when no genre matches directly.
 */
export function filterMediaCategories(
  query: string,
  tools: readonly MediaToolMeta[] = MEDIA_TOOLS,
): MediaCategoryMeta[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...MEDIA_CATEGORIES];
  const directMatches = MEDIA_CATEGORIES.filter((cat) => {
    const haystack = `${cat.label} ${cat.summary} ${cat.keywords}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
  if (directMatches.length > 0) return directMatches;

  return MEDIA_CATEGORIES.filter((cat) => {
    const catTools = tools.filter((t) => t.category === cat.id);
    const haystack = [
      cat.label,
      cat.summary,
      cat.description,
      cat.keywords,
      ...catTools.map(
        (t) =>
          `${t.name} ${t.shortName} ${t.subtitle} ${t.acceptedExtensions.join(" ")} ${t.outputFormats.join(" ")} ${t.keywords}`,
      ),
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export interface MediaToolGroup {
  category: MediaCategoryMeta;
  tools: MediaToolMeta[];
}

/**
 * Groups a list of tools under their canonical genre headings, omitting empty groups.
 */
export function groupMediaToolsByCategory(tools: readonly MediaToolMeta[]): MediaToolGroup[] {
  return MEDIA_CATEGORIES.map((category) => ({
    category,
    tools: tools.filter((tool) => tool.category === category.id),
  })).filter((group) => group.tools.length > 0);
}

export function isLosslessImageFormat(format: ImageOutputFormat): boolean {
  return IMAGE_FORMAT_OPTIONS.find((f) => f.id === format)?.lossless ?? false;
}

export function isLosslessAudioFormat(format: AudioOutputFormat): boolean {
  return AUDIO_FORMAT_OPTIONS.find((f) => f.id === format)?.lossless ?? false;
}

export function getFileExtension(path: string): string {
  const lastSep = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const fileName = lastSep >= 0 ? path.slice(lastSep + 1) : path;
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0 || dot === fileName.length - 1) return "";
  return fileName.slice(dot + 1).toLowerCase();
}

export function filterSupportedPaths(
  paths: readonly string[],
  accepted: readonly string[],
): { valid: string[]; rejected: string[] } {
  const allowed = new Set(accepted.map((e) => e.toLowerCase()));
  const valid: string[] = [];
  const rejected: string[] = [];
  for (const path of paths) {
    const ext = getFileExtension(path);
    if (ext && allowed.has(ext)) {
      valid.push(path);
    } else {
      rejected.push(path);
    }
  }
  return { valid, rejected };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const decimals = idx === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  if (Number(value.toFixed(decimals)) >= 1024 && idx < units.length - 1) {
    return `1.00 ${units[idx + 1]}`;
  }
  return `${value.toFixed(decimals)} ${units[idx]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "—";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatSavings(
  inputBytes: number,
  outputBytes: number | null | undefined,
): string | null {
  if (
    !Number.isFinite(inputBytes) ||
    inputBytes <= 0 ||
    typeof outputBytes !== "number" ||
    !Number.isFinite(outputBytes) ||
    outputBytes <= 0
  ) {
    return null;
  }
  const diffPct = ((inputBytes - outputBytes) / inputBytes) * 100;
  if (Math.abs(diffPct) < 0.5) return "same size";
  return diffPct > 0 ? `-${Math.round(diffPct)}%` : `+${Math.round(Math.abs(diffPct))}%`;
}

/**
 * Picks the best multimedia tool when files are dropped onto the hub view.
 * Returns null if no dropped path matches a supported image/audio/video format.
 */
export function detectDroppedTool(paths: readonly string[]): MediaToolId | null {
  const archiveCount = filterSupportedPaths(paths, ARCHIVE_ACCEPTED_EXTS).valid.length;
  const pdfCount = filterSupportedPaths(paths, PDF_ACCEPTED_EXTS).valid.length;
  const imageCount = filterSupportedPaths(paths, IMAGE_ACCEPTED_EXTS).valid.length;
  const audioCount = filterSupportedPaths(paths, AUDIO_VIDEO_ACCEPTED_EXTS).valid.length;
  if (archiveCount === 0 && pdfCount === 0 && imageCount === 0 && audioCount === 0) return null;
  if (
    archiveCount > 0 &&
    archiveCount >= pdfCount &&
    archiveCount >= imageCount &&
    archiveCount >= audioCount
  ) {
    return "archive-studio";
  }
  if (pdfCount >= imageCount && pdfCount >= audioCount && pdfCount > 0) return "pdf-studio";
  return audioCount > imageCount ? "audio-extractor" : "image-converter";
}
