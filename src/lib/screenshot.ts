import { localOsLabel } from "./platform";
import type {
  HotkeyBinding,
  PngCompression,
  ScreenshotBeautifyConfig,
  ScreenshotCaptureResult,
  ScreenshotConfig,
  ScreenshotFormat,
  ScreenshotHistoryItem,
  ScreenshotHotkeys,
  ScreenshotMode,
  SubfolderPattern,
} from "../types";

export type ScreenshotHotkeyActionId =
  | "screenshot.region"
  | "screenshot.lastRegion"
  | "screenshot.recordRegion";

export interface ScreenshotHotkeyMeta {
  actionId: ScreenshotHotkeyActionId;
  key: keyof ScreenshotHotkeys;
  mode?: ScreenshotMode;
  label: string;
  description: string;
  defaultBinding: HotkeyBinding;
}

export const SCREENSHOT_HOTKEY_META: readonly ScreenshotHotkeyMeta[] = [
  {
    actionId: "screenshot.region",
    key: "region",
    mode: "region",
    label: "Capture Region",
    description: "Freeze screen and drag-select an area",
    defaultBinding: { enabled: true, shortcut: "CmdOrCtrl+Alt+S" },
  },
  {
    actionId: "screenshot.lastRegion",
    key: "lastRegion",
    mode: "lastRegion",
    label: "Capture Last Region",
    description: "Re-capture your previous selection",
    defaultBinding: { enabled: false, shortcut: "" },
  },
  {
    actionId: "screenshot.recordRegion",
    key: "recordRegion",
    label: "Record Region",
    description: "Select a region and record video (MP4, WebM, or GIF)",
    defaultBinding: { enabled: true, shortcut: "CmdOrCtrl+Alt+R" },
  },
] as const;

export const SCREENSHOT_DELAY_OPTIONS = [0, 1, 2, 3, 5, 10] as const;

export const PREVIEW_POPUP_DURATION_OPTIONS = [
  { value: 3, label: "3 seconds" },
  { value: 5, label: "5 seconds" },
  { value: 8, label: "8 seconds" },
  { value: 12, label: "12 seconds" },
  { value: 0, label: "Stay until closed" },
] as const;

export const PNG_COMPRESSION_OPTIONS: readonly {
  id: PngCompression;
  label: string;
  hint: string;
}[] = [
  { id: "fast", label: "Fast", hint: "Instant save (~4–6× faster, slightly larger)" },
  { id: "balanced", label: "Balanced", hint: "Standard zlib compression" },
  { id: "best", label: "Best", hint: "Smallest PNG file size (slower)" },
] as const;

export const SCREENSHOT_FORMAT_OPTIONS: readonly {
  id: ScreenshotFormat;
  label: string;
  ext: string;
  hint: string;
}[] = [
  { id: "png", label: "PNG", ext: "png", hint: "Lossless, crisp text & UI with transparency" },
  { id: "jpeg", label: "JPEG", ext: "jpg", hint: "Smaller files with adjustable quality" },
  { id: "webp", label: "WebP", ext: "webp", hint: "Lossless WebP with transparency" },
  { id: "bmp", label: "BMP", ext: "bmp", hint: "Uncompressed bitmap (opaque)" },
  { id: "gif", label: "GIF", ext: "gif", hint: "256-color palette for simple graphics" },
  { id: "tiff", label: "TIFF", ext: "tiff", hint: "Lossless archival format with transparency" },
] as const;

export function getFormatLabel(format: ScreenshotFormat): string {
  return SCREENSHOT_FORMAT_OPTIONS.find((f) => f.id === format)?.label ?? format.toUpperCase();
}

export const SUBFOLDER_OPTIONS: readonly {
  id: SubfolderPattern;
  label: string;
  example: string;
}[] = [
  { id: "none", label: "None (flat folder)", example: "" },
  { id: "yearMonth", label: "YYYY-MM", example: "2026-12" },
  { id: "yearSlashMonth", label: "YYYY/MM", example: "2026/12" },
  { id: "yearMonthDay", label: "YYYY-MM-DD", example: "2026-12-23" },
] as const;

export const FILENAME_TOKENS: readonly {
  token: string;
  label: string;
  example: string;
}[] = [
  { token: "%y", label: "Year", example: "2026" },
  { token: "%mo", label: "Month", example: "12" },
  { token: "%d", label: "Day", example: "23" },
  { token: "%h", label: "Hour", example: "15" },
  { token: "%mi", label: "Minute", example: "04" },
  { token: "%s", label: "Second", example: "09" },
  { token: "%mode", label: "Mode", example: "region" },
  { token: "%w", label: "Width", example: "1920" },
  { token: "%hpx", label: "Height", example: "1080" },
  { token: "%rand", label: "Random Hex", example: "ab12" },
] as const;

export interface ScreenshotBeautifyPreset {
  id: string;
  label: string;
  background: string;
  gradientEnd: string;
}

export const SCREENSHOT_BEAUTIFY_PRESETS: readonly ScreenshotBeautifyPreset[] = [
  { id: "ocean", label: "Ocean", background: "#2563eb", gradientEnd: "#7c3aed" },
  { id: "sunset", label: "Sunset", background: "#f97316", gradientEnd: "#ec4899" },
  { id: "forest", label: "Forest", background: "#059669", gradientEnd: "#0d9488" },
  { id: "slate", label: "Slate", background: "#334155", gradientEnd: "#0f172a" },
  { id: "cream", label: "Cream", background: "#fef3c7", gradientEnd: "#fde68a" },
  { id: "paper", label: "Paper", background: "#f8fafc", gradientEnd: "#e2e8f0" },
] as const;

export const DEFAULT_SCREENSHOT_BEAUTIFY: ScreenshotBeautifyConfig = {
  presetId: "ocean",
  padding: 48,
  radius: 14,
  shadow: true,
  background: "#2563eb",
  gradientEnd: "#7c3aed",
};

export function defaultScreenshotConfig(): ScreenshotConfig {
  return {
    copyImageToClipboard: true,
    saveToFile: true,
    copyFilePathToClipboard: false,
    showNotification: true,
    hideMainWindow: true,
    includeCursor: false,
    delaySecs: 0,
    regionShowCrosshair: true,
    regionShowMagnifier: true,
    regionDimBackground: true,
    regionWindowSnap: true,
    regionConfirmSelection: true,
    showPreviewPopup: true,
    previewPopupDurationSecs: 5,
    openInEditorAfterCapture: false,
    saveDir: null,
    subfolderPattern: "yearMonth",
    filenamePattern: "screenshot_%y-%mo-%d_%h-%mi-%s",
    format: "png",
    pngCompression: "fast",
    jpegQuality: 90,
    multiFormatEnabled: false,
    additionalFormats: [],
    duplicateAction: "appendNumber",
    beautify: { ...DEFAULT_SCREENSHOT_BEAUTIFY },
    lastRegion: null,
    hotkeys: {
      region: { enabled: true, shortcut: "CmdOrCtrl+Alt+S" },
      lastRegion: { enabled: false, shortcut: "" },
      recordRegion: { enabled: true, shortcut: "CmdOrCtrl+Alt+R" },
    },
  };
}

export function getScreenshotModeLabel(mode: ScreenshotMode): string {
  switch (mode) {
    case "region":
      return "Region";
    case "lastRegion":
      return "Last region";
  }
}

export function formatExt(format: ScreenshotFormat): string {
  return format === "jpeg" ? "jpg" : format;
}

export function sanitizePreviewSegment(raw: string, maxChars = 120): string {
  const replaced = raw.replace(/[\p{Cc}<>:"/\\|?*]/gu, "_");
  const collapsed = replaced.trim().split(/\s+/).join("_");
  const trimmed = collapsed.replace(/^[. _]+|[. _]+$/g, "");
  const shortened = Array.from(trimmed)
    .slice(0, maxChars)
    .join("")
    .replace(/^[. _]+|[. _]+$/g, "");
  if (!shortened) return "screenshot";
  const stem = shortened.toUpperCase().split(".")[0];
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(stem)) {
    return `_${shortened}`;
  }
  return shortened;
}

export function formatSubfolderPreview(pattern: SubfolderPattern, now = new Date()): string {
  const y = String(now.getFullYear());
  const mo = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  switch (pattern) {
    case "none":
      return "";
    case "yearMonth":
      return `${y}-${mo}`;
    case "yearSlashMonth":
      return `${y}/${mo}`;
    case "yearMonthDay":
      return `${y}-${mo}-${d}`;
  }
}

export function getEffectiveScreenshotFormats(
  config: Pick<ScreenshotConfig, "format" | "multiFormatEnabled" | "additionalFormats">,
): ScreenshotFormat[] {
  const out: ScreenshotFormat[] = [config.format];
  if (config.multiFormatEnabled) {
    for (const fmt of config.additionalFormats ?? []) {
      if (fmt !== config.format && !out.includes(fmt)) {
        out.push(fmt);
      }
    }
  }
  return out;
}

export function defaultAdditionalFormat(primary: ScreenshotFormat): ScreenshotFormat {
  return primary === "jpeg" ? "png" : "jpeg";
}

export function selectPrimaryFormatPatch(
  config: Pick<ScreenshotConfig, "format" | "multiFormatEnabled" | "additionalFormats">,
  nextPrimary: ScreenshotFormat,
): Pick<ScreenshotConfig, "format" | "additionalFormats"> {
  if (nextPrimary === config.format) {
    return { format: nextPrimary, additionalFormats: config.additionalFormats };
  }
  const currentAdditional = config.additionalFormats ?? [];
  const rawNext =
    config.multiFormatEnabled && currentAdditional.includes(nextPrimary)
      ? // Keep the previously selected primary format so changing primary doesn't drop a format.
        currentAdditional.map((fmt) => (fmt === nextPrimary ? config.format : fmt))
      : currentAdditional;
  const nextAdditional: ScreenshotFormat[] = [];
  for (const fmt of rawNext) {
    if (fmt !== nextPrimary && !nextAdditional.includes(fmt)) {
      nextAdditional.push(fmt);
    }
  }
  return { format: nextPrimary, additionalFormats: nextAdditional };
}

export function toggleAdditionalFormatPatch(
  config: Pick<ScreenshotConfig, "format" | "additionalFormats">,
  format: ScreenshotFormat,
): ScreenshotFormat[] {
  const current: ScreenshotFormat[] = [];
  for (const f of config.additionalFormats ?? []) {
    if (f !== config.format && !current.includes(f)) {
      current.push(f);
    }
  }
  if (format === config.format) return current;
  return current.includes(format)
    ? current.filter((f) => f !== format)
    : [...current, format];
}

export function formatHistoryFormatsSummary(item: ScreenshotHistoryItem): string {
  const extras = item.extraFiles ?? [];
  if (extras.length === 0) return getFormatLabel(item.format);
  return [item.format, ...extras.map((f) => f.format)].map(getFormatLabel).join(" + ");
}

export function totalHistoryItemBytes(item: ScreenshotHistoryItem): number {
  const extras = item.extraFiles ?? [];
  return item.sizeBytes + extras.reduce((sum, ef) => sum + ef.sizeBytes, 0);
}

export function previewFilenamePatterns(
  config: Pick<
    ScreenshotConfig,
    "filenamePattern" | "subfolderPattern" | "format" | "multiFormatEnabled" | "additionalFormats"
  >,
  options?: {
    now?: Date;
    mode?: ScreenshotMode;
    width?: number;
    height?: number;
    randHex?: string;
  },
): string[] {
  const formats = getEffectiveScreenshotFormats(config);
  return formats.map((format) => previewFilenamePattern({ ...config, format }, options));
}

export function previewFilenamePattern(
  config: Pick<ScreenshotConfig, "filenamePattern" | "subfolderPattern" | "format">,
  options?: {
    now?: Date;
    mode?: ScreenshotMode;
    width?: number;
    height?: number;
    randHex?: string;
  },
): string {
  const now = options?.now ?? new Date();
  const modeToken = "region";
  const width = options?.width ?? 1920;
  const height = options?.height ?? 1080;
  const rand = options?.randHex ?? "ab12";

  const y = String(now.getFullYear());
  const mo = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const h = String(now.getHours()).padStart(2, "0");
  const mi = String(now.getMinutes()).padStart(2, "0");
  const s = String(now.getSeconds()).padStart(2, "0");

  const rawPattern =
    Array.from(config.filenamePattern.trim()).slice(0, 120).join("") ||
    "screenshot_%y-%mo-%d_%h-%mi-%s";
  const tokenMap: Record<string, string> = {
    "%mode": modeToken,
    "%rand": rand,
    "%hpx": String(height),
    "%mo": mo,
    "%mi": mi,
    "%y": y,
    "%d": d,
    "%h": h,
    "%s": s,
    "%w": String(width),
  };
  const expanded = rawPattern.replace(
    /%mode|%rand|%hpx|%mo|%mi|%y|%d|%h|%s|%w/g,
    (match) => tokenMap[match] ?? match,
  );

  const file = `${sanitizePreviewSegment(expanded, 120)}.${formatExt(config.format)}`;
  const sub = formatSubfolderPreview(config.subfolderPattern, now);
  return sub ? `${sub}/${file}` : file;
}

export function normalizeShortcutKey(raw: string): string {
  let hasCtrl = false;
  let hasAlt = false;
  let hasShift = false;
  const keys: string[] = [];

  for (const part of raw.split("+")) {
    const t = part.trim().toLowerCase();
    if (!t) continue;
    if (
      t === "ctrl" ||
      t === "control" ||
      t === "cmd" ||
      t === "command" ||
      t === "super" ||
      t === "cmdorctrl" ||
      t === "commandorcontrol"
    ) {
      hasCtrl = true;
    } else if (t === "option" || t === "alt") {
      hasAlt = true;
    } else if (t === "shift") {
      hasShift = true;
    } else {
      keys.push(t);
    }
  }

  const out: string[] = [];
  if (hasCtrl) out.push("cmdorctrl");
  if (hasAlt) out.push("alt");
  if (hasShift) out.push("shift");
  keys.sort();
  out.push(...keys);
  return out.join("+");
}

export function findHotkeyConflicts(
  hotkeys: ScreenshotHotkeys,
  scratchpadShortcut?: string | null,
): Record<string, string> {
  const conflicts: Record<string, string> = {};
  const entries: { id: string; label: string; norm: string }[] = [];

  for (const meta of SCREENSHOT_HOTKEY_META) {
    const binding = hotkeys[meta.key];
    if (!binding.enabled || !binding.shortcut.trim()) continue;
    const norm = normalizeShortcutKey(binding.shortcut);
    if (!norm) continue;
    entries.push({ id: meta.actionId, label: meta.label, norm });
  }

  if (scratchpadShortcut && scratchpadShortcut.trim()) {
    entries.push({
      id: "scratchpad",
      label: "Global Scratchpad",
      norm: normalizeShortcutKey(scratchpadShortcut),
    });
  }

  for (const entry of entries) {
    if (entry.id === "scratchpad") continue;
    const dup = entries.find((other) => other.id !== entry.id && other.norm === entry.norm);
    if (dup) {
      conflicts[entry.id] = `Conflicts with ${dup.label}`;
    }
  }
  return conflicts;
}

export function formatAcceleratorForDisplay(raw: string): string {
  if (!raw.trim()) return "Unbound";
  const isMac = localOsLabel === "macOS";
  return raw
    .split("+")
    .map((p) => {
      const t = p.trim();
      const low = t.toLowerCase();
      if (low === "cmdorctrl" || low === "commandorcontrol") return isMac ? "Cmd" : "Ctrl";
      if (low === "alt" || low === "option") return isMac ? "Option" : "Alt";
      if (low === "shift") return "Shift";
      if (low === "space") return "Space";
      return t.length === 1 ? t.toUpperCase() : t;
    })
    .join(" + ");
}

const SPECIAL_KEY_MAP: Record<string, string> = {
  " ": "Space",
  PrintScreen: "PrintScreen",
  Escape: "Escape",
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
};

export function keyboardEventToAccelerator(e: {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): string | null {
  const key = e.key;
  if (key === "Control" || key === "Shift" || key === "Alt" || key === "Meta") {
    return null;
  }

  let mainKey: string | null = null;
  if (key in SPECIAL_KEY_MAP) {
    mainKey = SPECIAL_KEY_MAP[key];
  } else if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(key)) {
    mainKey = key.toUpperCase();
  } else if (e.code && /^Key[A-Z]$/.test(e.code)) {
    mainKey = e.code.slice(3).toUpperCase();
  } else if (e.code && /^Digit[0-9]$/.test(e.code)) {
    mainKey = e.code.slice(5);
  } else if (key.length === 1 && /^[a-z0-9]$/i.test(key)) {
    mainKey = key.toUpperCase();
  } else {
    return null;
  }

  const mods: string[] = [];
  if (e.ctrlKey || e.metaKey) mods.push("CmdOrCtrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");

  const isStandaloneAllowed = /^F([1-9]|1[0-9]|2[0-4])$/.test(mainKey) || mainKey === "PrintScreen";
  if (mods.length === 0 && !isStandaloneAllowed) {
    return null;
  }

  return [...mods, mainKey].join("+");
}

export type ScreenshotHistoryFilter = "all" | "pinned" | "missing";

export function filterScreenshotHistory(
  items: readonly ScreenshotHistoryItem[],
  query: string,
  filter: ScreenshotHistoryFilter,
): ScreenshotHistoryItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((item) => {
    const extras = item.extraFiles ?? [];
    const hasMissing =
      (item.filePath && !item.fileExists) || extras.some((ef) => !ef.fileExists);
    if (filter === "missing" && !hasMissing) {
      return false;
    }
    if (filter === "pinned" && !item.pinned) {
      return false;
    }
    if (!q) return true;
    return (
      item.fileName.toLowerCase().includes(q) ||
      (item.filePath?.toLowerCase().includes(q) ?? false) ||
      item.format.toLowerCase().includes(q) ||
      extras.some(
        (ef) =>
          ef.fileName.toLowerCase().includes(q) ||
          ef.filePath.toLowerCase().includes(q) ||
          ef.format.toLowerCase().includes(q),
      )
    );
  });
}

export function clampLightboxZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(4, Math.max(0.25, Math.round(zoom * 100) / 100));
}

export function stepLightboxIndex(length: number, current: number, delta: -1 | 1): number {
  if (length <= 0) return -1;
  if (current < 0 || current >= length) return 0;
  return (current + delta + length) % length;
}

export function toggleSelectionWithRange(
  orderedIds: readonly string[],
  current: ReadonlySet<string>,
  targetId: string,
  anchorId: string | null,
  shiftKey: boolean,
): Set<string> {
  const next = new Set(current);
  if (shiftKey && anchorId && anchorId !== targetId) {
    const startIdx = orderedIds.indexOf(anchorId);
    const endIdx = orderedIds.indexOf(targetId);
    if (startIdx >= 0 && endIdx >= 0) {
      const lo = Math.min(startIdx, endIdx);
      const hi = Math.max(startIdx, endIdx);
      for (let i = lo; i <= hi; i++) {
        next.add(orderedIds[i]);
      }
      return next;
    }
  }
  if (next.has(targetId)) {
    next.delete(targetId);
  } else {
    next.add(targetId);
  }
  return next;
}

export function stripFileExtension(fileName: string): string {
  const lastDot = fileName.lastIndexOf(".");
  return lastDot > 0 ? fileName.slice(0, lastDot) : fileName;
}

export function mergeScreenshotCapture(
  items: readonly ScreenshotHistoryItem[],
  { item, removedIds }: ScreenshotCaptureResult,
): ScreenshotHistoryItem[] {
  const removed = new Set(removedIds);
  removed.add(item.id);
  return [item, ...items.filter((old) => !removed.has(old.id))];
}

const timestampFormatter = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export function formatScreenshotTimestamp(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : timestampFormatter.format(d);
}
