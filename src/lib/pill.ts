import type { MachineStats } from "./preferences";
import type {
  PillAudioSample,
  PillConfig,
  PillItemId,
  PillItems,
  PillStyle,
  TempUnit,
} from "../types";

export interface PillStylePresetMeta {
  id: PillStyle;
  label: string;
  description: string;
  swatchBg: string;
  swatchBorder: string;
  swatchInk: string;
  swatchAccent: string;
}

export const PILL_STYLE_PRESETS: readonly PillStylePresetMeta[] = [
  {
    id: "cosmic",
    label: "Cosmic",
    description: "Midnight indigo with starlight glow",
    swatchBg: "linear-gradient(105deg, #070a14 0%, #141436 50%, #1d1b4b 100%)",
    swatchBorder: "rgba(165, 180, 252, 0.35)",
    swatchInk: "#f8fafc",
    swatchAccent: "#5eead4",
  },
  {
    id: "dark",
    label: "Dark Mode",
    description: "Matte charcoal & crisp contrast",
    swatchBg: "linear-gradient(180deg, #1b1d24 0%, #111318 100%)",
    swatchBorder: "rgba(255, 255, 255, 0.18)",
    swatchInk: "#f3f4f6",
    swatchAccent: "#38bdf8",
  },
  {
    id: "light",
    label: "Light Mode",
    description: "Frosted porcelain white & slate ink",
    swatchBg: "linear-gradient(180deg, #ffffff 0%, #eef2f7 100%)",
    swatchBorder: "rgba(15, 23, 42, 0.18)",
    swatchInk: "#0f172a",
    swatchAccent: "#2563eb",
  },
  {
    id: "sky",
    label: "Sky Mode",
    description: "Bright daytime sky blue gradient",
    swatchBg: "linear-gradient(135deg, #0ea5e9 0%, #38bdf8 55%, #0284c7 100%)",
    swatchBorder: "rgba(255, 255, 255, 0.42)",
    swatchInk: "#ffffff",
    swatchAccent: "#fef08a",
  },
  {
    id: "ocean",
    label: "Ocean Mode",
    description: "Deep navy-teal with aqua accents",
    swatchBg: "linear-gradient(125deg, #071929 0%, #0c3550 60%, #0f4c6e 100%)",
    swatchBorder: "rgba(69, 184, 221, 0.4)",
    swatchInk: "#ecfeff",
    swatchAccent: "#67e8f9",
  },
  {
    id: "sunset",
    label: "Sunset Mode",
    description: "Warm twilight rose, plum & amber",
    swatchBg: "linear-gradient(120deg, #2d142c 0%, #801336 52%, #c74b32 100%)",
    swatchBorder: "rgba(253, 186, 116, 0.42)",
    swatchInk: "#fff7ed",
    swatchAccent: "#fde047",
  },
  {
    id: "forest",
    label: "Forest Mode",
    description: "Deep emerald pine & fresh mint",
    swatchBg: "linear-gradient(125deg, #091c16 0%, #11362a 58%, #184f3d 100%)",
    swatchBorder: "rgba(99, 198, 155, 0.4)",
    swatchInk: "#ecfdf5",
    swatchAccent: "#6ee7b7",
  },
  {
    id: "theme",
    label: "App Theme",
    description: "Matches Dev-RBox active theme",
    swatchBg: "linear-gradient(125deg, var(--aui-surface) 0%, var(--aui-inset) 100%)",
    swatchBorder: "var(--aui-accent-border)",
    swatchInk: "var(--aui-ink)",
    swatchAccent: "var(--aui-accent)",
  },
] as const;

const PILL_STYLE_IDS = new Set<string>(PILL_STYLE_PRESETS.map((p) => p.id));

export function normalizePillStyle(raw: unknown): PillStyle {
  return typeof raw === "string" && PILL_STYLE_IDS.has(raw) ? (raw as PillStyle) : "cosmic";
}

export interface PillItemMeta {
  id: PillItemId;
  label: string;
  description: string;
}

export const PILL_ITEMS: readonly PillItemMeta[] = [
  { id: "clock", label: "Clock", description: "Local time readout" },
  { id: "weather", label: "Weather", description: "Condition icon & temperature" },
  { id: "visualizer", label: "Visualizer", description: "Audio or activity bars" },
  { id: "cpu", label: "CPU", description: "Processor utilization %" },
  { id: "gpu", label: "GPU", description: "Busiest GPU engine %" },
  { id: "memory", label: "RAM", description: "Memory usage %" },
  { id: "networkUp", label: "Upload", description: "Network transmit speed" },
  { id: "networkDown", label: "Download", description: "Network receive speed" },
  { id: "storage", label: "Storage", description: "Busiest fixed drive %" },
  { id: "uptime", label: "Uptime", description: "Time since system boot" },
  { id: "aiUsage", label: "AI Usage", description: "Active provider badge" },
] as const;

export function defaultPillItems(): PillItems {
  return {
    clock: true,
    weather: true,
    visualizer: true,
    cpu: true,
    gpu: true,
    memory: true,
    networkUp: true,
    networkDown: true,
    storage: false,
    uptime: false,
    aiUsage: false,
  };
}

export function defaultPillConfig(): PillConfig {
  return {
    enabled: false,
    items: defaultPillItems(),
    use24Hour: true,
    weatherCity: "",
    tempUnit: "C",
    visualizerSource: "audio",
    style: "cosmic",
    x: null,
    y: null,
  };
}

export function normalizePillConfig(raw: unknown): PillConfig {
  const base = defaultPillConfig();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  if (typeof r.enabled === "boolean") base.enabled = r.enabled;
  if (typeof r.use24Hour === "boolean") base.use24Hour = r.use24Hour;
  if (typeof r.weatherCity === "string") base.weatherCity = r.weatherCity;
  if (r.tempUnit === "C" || r.tempUnit === "F") base.tempUnit = r.tempUnit;
  if (r.visualizerSource === "audio" || r.visualizerSource === "activity") {
    base.visualizerSource = r.visualizerSource;
  }
  base.style = normalizePillStyle(r.style);
  if (typeof r.x === "number" && Number.isFinite(r.x)) base.x = Math.round(r.x);
  if (typeof r.y === "number" && Number.isFinite(r.y)) base.y = Math.round(r.y);

  if (r.items && typeof r.items === "object") {
    const items = r.items as Record<string, unknown>;
    for (const meta of PILL_ITEMS) {
      if (typeof items[meta.id] === "boolean") {
        base.items[meta.id] = items[meta.id] as boolean;
      }
    }
  }
  return base;
}

export function formatPillTime(date: Date, use24Hour: boolean): string {
  const h = date.getHours();
  const m = String(date.getMinutes()).padStart(2, "0");
  if (use24Hour) {
    return `${String(h).padStart(2, "0")}:${m}`;
  }
  const h12 = h % 12 || 12;
  return `${h12}:${m}`;
}

export function formatPillSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec < 0) return "0.0 KB/s";
  const kb = bytesPerSec / 1024;
  if (kb < 999.95) return `${kb.toFixed(1)} KB/s`;
  const mb = kb / 1024;
  if (mb < 99.95) return `${mb.toFixed(1)} MB/s`;
  if (mb < 999.5) return `${Math.round(mb)} MB/s`;
  return `${(mb / 1024).toFixed(2)} GB/s`;
}

export function formatPillTemp(tempC: number, unit: TempUnit): string {
  if (!Number.isFinite(tempC)) return "—°";
  const value = unit === "F" ? (tempC * 9) / 5 + 32 : tempC;
  return `${Math.round(value)}°`;
}

export function formatPillUptime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "0m";
  const totalMins = Math.floor(secs / 60);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function formatPillDate(date: Date): string {
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function formatPillGiB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0.0 GiB";
  return `${(bytes / 1073741824).toFixed(1)} GiB`;
}

export function busiestDiskPercent(stats: MachineStats | null): number | null {
  if (!stats) return null;
  const valid = stats.disks.filter(
    (d) => Number.isFinite(d.total) && d.total > 0 && Number.isFinite(d.free),
  );
  if (valid.length === 0) return null;
  let max = 0;
  for (const d of valid) {
    const pct = (1 - d.free / d.total) * 100;
    if (Number.isFinite(pct) && pct > max) max = pct;
  }
  return Math.max(0, Math.min(100, max));
}

export type WeatherIconKind =
  | "clear-day"
  | "clear-night"
  | "partly-cloudy-day"
  | "partly-cloudy-night"
  | "cloudy"
  | "fog"
  | "rain"
  | "snow"
  | "storm"
  | "unknown";

export function weatherKindFromWmo(
  code: number,
  isDay: boolean,
): { kind: WeatherIconKind; label: string } {
  if (!Number.isFinite(code) || code < 0) return { kind: "unknown", label: "Unavailable" };
  if (code === 0) {
    return { kind: isDay ? "clear-day" : "clear-night", label: "Clear sky" };
  }
  if (code === 1 || code === 2) {
    return {
      kind: isDay ? "partly-cloudy-day" : "partly-cloudy-night",
      label: code === 1 ? "Mainly clear" : "Partly cloudy",
    };
  }
  if (code === 3) return { kind: "cloudy", label: "Overcast" };
  if (code === 45 || code === 48) return { kind: "fog", label: "Foggy" };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { kind: "rain", label: "Rain" };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { kind: "snow", label: "Snow" };
  }
  if (code >= 95 && code <= 99) return { kind: "storm", label: "Thunderstorm" };
  return { kind: "cloudy", label: "Cloudy" };
}

const BAR_WEIGHTS = [0.62, 0.88, 1.0, 0.92, 0.78, 0.56] as const;

export function computeActivityBars(stats: MachineStats | null, phase: number): number[] {
  const safePhase = Number.isFinite(phase) ? phase : 0;
  const cpuRaw = stats && Number.isFinite(stats.cpu) ? stats.cpu : 8;
  const cpuLoad = Math.max(0, Math.min(1, cpuRaw / 100));
  const rawNet =
    stats && Number.isFinite(stats.down) && Number.isFinite(stats.up)
      ? Math.max(0, stats.down) + Math.max(0, stats.up)
      : 0;
  const netLoad = Math.min(1, Math.log10(1 + rawNet / 1024) / 4);
  const energy = Math.min(1, Math.max(0.08, cpuLoad * 0.7 + netLoad * 0.45));

  return BAR_WEIGHTS.map((weight, i) => {
    const wave = 0.55 + 0.45 * Math.sin(safePhase * 2.2 + i * 1.15);
    const val = 0.16 + energy * weight * wave * 0.84;
    return Math.max(0.16, Math.min(1, val));
  });
}

export function computeAudioBars(
  audio: PillAudioSample,
  prev: readonly number[],
  phase: number,
): number[] {
  const decay = 0.76;
  const safePhase = Number.isFinite(phase) ? phase : 0;
  const left = Number.isFinite(audio.left) ? Math.max(0, audio.left) : 0;
  const right = Number.isFinite(audio.right) ? Math.max(0, audio.right) : 0;
  const peak = Number.isFinite(audio.peak) ? Math.max(0, audio.peak) : 0;
  return BAR_WEIGHTS.map((weight, i) => {
    const channel = i < 3 ? left : right;
    const mixed = Math.max(channel, peak * 0.82);
    const ripple = 0.72 + 0.28 * Math.abs(Math.sin(safePhase * 3.1 + i * 0.9));
    // Boost gentle listening volumes slightly so bars respond cleanly
    const lifted = Math.min(1, Math.pow(Math.max(0, mixed), 0.72) * 1.25);
    const target = Math.max(0.16, Math.min(1, 0.16 + lifted * weight * ripple * 0.84));
    const oldRaw = prev[i];
    const old = typeof oldRaw === "number" && Number.isFinite(oldRaw) ? oldRaw : 0.16;
    return target >= old ? target : Math.max(0.16, old * decay + target * (1 - decay));
  });
}

export interface PillStackLayout {
  showLeftStack: boolean;
  showRightStack: boolean;
  hasAnyVisible: boolean;
}

export function buildPillLayout(items: PillItems): PillStackLayout {
  const showLeftStack = items.cpu || items.gpu;
  const showRightStack = items.memory || items.networkUp;
  const hasAnyVisible =
    items.clock ||
    items.weather ||
    items.visualizer ||
    showLeftStack ||
    showRightStack ||
    items.networkDown ||
    items.storage ||
    items.uptime ||
    items.aiUsage;
  return { showLeftStack, showRightStack, hasAnyVisible };
}
