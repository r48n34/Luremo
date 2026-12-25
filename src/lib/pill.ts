import type { MachineStats } from "./preferences";
import type {
  PillAnimation,
  PillAnimationSpeed,
  PillBorderStyle,
  PillConfig,
  PillDockPreset,
  PillFontStyle,
  PillItemId,
  PillItems,
  PillLyricLine,
  PillOrientation,
  PillPanelSectionId,
  PillShape,
  PillSize,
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
  recommendedAnimation?: PillAnimation;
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
    recommendedAnimation: "starlight",
  },
  {
    id: "aurora",
    label: "Aurora",
    description: "Northern-lights emerald, teal & violet",
    swatchBg: "linear-gradient(120deg, #061821 0%, #0d4b4a 38%, #1e3a8a 72%, #4c1d95 100%)",
    swatchBorder: "rgba(94, 234, 212, 0.44)",
    swatchInk: "#ecfeff",
    swatchAccent: "#5eead4",
    recommendedAnimation: "aurora",
  },
  {
    id: "cyberpunk",
    label: "Cyberpunk",
    description: "Obsidian neon magenta & electric cyan",
    swatchBg: "linear-gradient(125deg, #0c0618 0%, #2b0b38 52%, #0e2444 100%)",
    swatchBorder: "rgba(244, 114, 182, 0.55)",
    swatchInk: "#fdf4ff",
    swatchAccent: "#22d3ee",
    recommendedAnimation: "border-beam",
  },
  {
    id: "sakura",
    label: "Sakura",
    description: "Twilight plum & cherry blossom rose",
    swatchBg: "linear-gradient(120deg, #271224 0%, #59203f 54%, #9d3b66 100%)",
    swatchBorder: "rgba(251, 207, 232, 0.45)",
    swatchInk: "#fff1f2",
    swatchAccent: "#fbcfe8",
    recommendedAnimation: "starlight",
  },
  {
    id: "glass",
    label: "Frosted Glass",
    description: "Translucent crystal with specular edge",
    swatchBg:
      "linear-gradient(135deg, rgba(255, 255, 255, 0.24) 0%, rgba(148, 163, 184, 0.16) 100%)",
    swatchBorder: "rgba(255, 255, 255, 0.42)",
    swatchInk: "#f8fafc",
    swatchAccent: "#e0f2fe",
    recommendedAnimation: "shimmer",
  },
  {
    id: "terminal",
    label: "Terminal",
    description: "Retro phosphor-green CRT console",
    swatchBg: "linear-gradient(180deg, #071109 0%, #030804 100%)",
    swatchBorder: "rgba(74, 222, 128, 0.45)",
    swatchInk: "#bbf7d0",
    swatchAccent: "#4ade80",
    recommendedAnimation: "breathe",
  },
  {
    id: "ember",
    label: "Ember",
    description: "Charcoal slate with molten amber glow",
    swatchBg: "linear-gradient(120deg, #160c0a 0%, #431407 52%, #9a3412 100%)",
    swatchBorder: "rgba(251, 146, 60, 0.45)",
    swatchInk: "#fff7ed",
    swatchAccent: "#fb923c",
    recommendedAnimation: "aurora",
  },
  {
    id: "lavender",
    label: "Lavender",
    description: "Dreamy dusty iris & lilac twilight",
    swatchBg: "linear-gradient(125deg, #1c1733 0%, #3730a3 55%, #6d28d9 100%)",
    swatchBorder: "rgba(216, 180, 254, 0.45)",
    swatchInk: "#f5f3ff",
    swatchAccent: "#d8b4fe",
    recommendedAnimation: "shimmer",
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
    recommendedAnimation: "aurora",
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
    id: "minimal",
    label: "Minimal Slate",
    description: "Ultra-clean monochrome hairline",
    swatchBg: "linear-gradient(180deg, #20232a 0%, #181b20 100%)",
    swatchBorder: "rgba(226, 232, 240, 0.24)",
    swatchInk: "#e2e8f0",
    swatchAccent: "#94a3b8",
  },
  {
    id: "theme",
    label: "App Theme",
    description: "Matches Luremo active theme",
    swatchBg: "linear-gradient(125deg, var(--aui-surface) 0%, var(--aui-inset) 100%)",
    swatchBorder: "var(--aui-accent-border)",
    swatchInk: "var(--aui-ink)",
    swatchAccent: "var(--aui-accent)",
  },
] as const;

export interface PillOptionMeta<T extends string> {
  id: T;
  label: string;
  description: string;
}

export const PILL_SHAPES: readonly PillOptionMeta<PillShape>[] = [
  { id: "capsule", label: "Capsule", description: "Classic full-rounded pill" },
  { id: "rounded", label: "Rounded", description: "Smooth rectangular bar" },
  { id: "squircle", label: "Squircle", description: "Soft sculpted modern corners" },
  { id: "sharp", label: "Sharp", description: "Crisp architectural bar" },
  { id: "chamfer", label: "Chamfer", description: "Bevelled HUD / sci-fi corners" },
  { id: "split", label: "Split Chips", description: "Detached floating island pods" },
] as const;

export const PILL_ORIENTATIONS: readonly PillOptionMeta<PillOrientation>[] = [
  { id: "horizontal", label: "Horizontal", description: "Single-row bar" },
  { id: "vertical", label: "Vertical", description: "Stacked edge sidebar" },
] as const;

export const PILL_SIZES: readonly PillOptionMeta<PillSize>[] = [
  { id: "compact", label: "Compact", description: "Slim low-profile readout" },
  { id: "comfortable", label: "Standard", description: "Balanced default scale" },
  { id: "large", label: "Large", description: "Bold easy-to-glance display" },
] as const;

export const PILL_ANIMATIONS: readonly PillOptionMeta<PillAnimation>[] = [
  { id: "none", label: "Static", description: "No idle motion" },
  { id: "aurora", label: "Aurora Flow", description: "Slowly drifting color gradient" },
  { id: "shimmer", label: "Shimmer", description: "Periodic diagonal light sheen" },
  { id: "breathe", label: "Breathe", description: "Calm pulsing border & glow" },
  { id: "border-beam", label: "Border Beam", description: "Traveling rim highlight" },
  { id: "starlight", label: "Starlight", description: "Twinkling ambient sparkles" },
  { id: "pulse-sync", label: "Load Pulse", description: "Glow responds to CPU load" },
] as const;

export const PILL_ANIMATION_SPEEDS: readonly PillOptionMeta<PillAnimationSpeed>[] = [
  { id: "slow", label: "Calm", description: "Relaxed slow cadence" },
  { id: "normal", label: "Normal", description: "Balanced smooth motion" },
  { id: "fast", label: "Lively", description: "Energetic faster cycle" },
] as const;

export const PILL_BORDER_STYLES: readonly PillOptionMeta<PillBorderStyle>[] = [
  { id: "subtle", label: "Subtle", description: "Crisp hairline border" },
  { id: "glow", label: "Glow", description: "Soft luminous outer halo" },
  { id: "accent", label: "Accent", description: "Vibrant themed outline" },
  { id: "none", label: "None", description: "Frameless edge-less look" },
] as const;

export const PILL_FONT_STYLES: readonly PillOptionMeta<PillFontStyle>[] = [
  { id: "sans", label: "Sans", description: "Clean geometric UI font" },
  { id: "mono", label: "Mono", description: "Technical HUD monospace" },
  { id: "display", label: "Display", description: "Wide bold numerals" },
] as const;

export const PILL_DOCK_PRESETS: readonly PillOptionMeta<PillDockPreset>[] = [
  { id: "top-left", label: "Top Left", description: "Upper-left corner" },
  { id: "top-center", label: "Top Center", description: "Top edge centered" },
  { id: "top-right", label: "Top Right", description: "Upper-right corner" },
  { id: "middle-left", label: "Left Edge", description: "Centered on left edge" },
  { id: "taskbar", label: "Taskbar", description: "Docked next to Windows tray" },
  { id: "middle-right", label: "Right Edge", description: "Centered on right edge" },
  { id: "bottom-left", label: "Bottom Left", description: "Lower-left corner" },
  { id: "bottom-center", label: "Bottom Center", description: "Bottom edge centered" },
  { id: "bottom-right", label: "Bottom Right", description: "Lower-right corner" },
] as const;

export const PILL_PANEL_SECTIONS: readonly PillOptionMeta<PillPanelSectionId>[] = [
  {
    id: "monitor",
    label: "System monitor",
    description: "CPU, GPU, RAM, network, disks & weather",
  },
  { id: "media", label: "Media", description: "Now playing controls & synced lyrics" },
  { id: "usage", label: "AI usage", description: "Active provider quota & alert status" },
  { id: "notes", label: "Notes Vault", description: "Recent notes & vault count" },
  { id: "bookmarks", label: "Bookmarks", description: "Pinned & saved websites" },
  { id: "terminal", label: "Terminals", description: "Saved profiles & quick jump" },
  { id: "apps", label: "Applications", description: "Quick launch to app shortcuts" },
  { id: "jobs", label: "Scheduled jobs", description: "Quick access to automation jobs" },
  { id: "tools", label: "Tools", description: "Media converters, audio & dev utilities" },
  { id: "sync", label: "GitHub Sync", description: "Repo status & last backup time" },
] as const;

export const DEFAULT_PILL_PANEL_SECTIONS: readonly PillPanelSectionId[] = [
  "monitor",
  "media",
  "usage",
  "notes",
] as const;

const PILL_PANEL_SECTION_IDS = new Set<string>(PILL_PANEL_SECTIONS.map((s) => s.id));

export function normalizePillPanelSections(raw: unknown): PillPanelSectionId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_PILL_PANEL_SECTIONS];
  const seen = new Set<PillPanelSectionId>();
  const out: PillPanelSectionId[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !PILL_PANEL_SECTION_IDS.has(item)) continue;
    const id = item as PillPanelSectionId;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.length > 0 ? out : ["monitor"];
}

export function togglePillPanelSection(
  current: readonly PillPanelSectionId[],
  id: PillPanelSectionId,
): PillPanelSectionId[] {
  if (current.includes(id)) {
    if (current.length <= 1) return [...current];
    return current.filter((item) => item !== id);
  }
  return [...current, id];
}

export function movePillPanelSection(
  current: readonly PillPanelSectionId[],
  id: PillPanelSectionId,
  delta: -1 | 1,
): PillPanelSectionId[] {
  const idx = current.indexOf(id);
  if (idx === -1) return [...current];
  const target = idx + delta;
  if (target < 0 || target >= current.length) return [...current];
  const next = [...current];
  const [moved] = next.splice(idx, 1);
  next.splice(target, 0, moved);
  return next;
}

const PILL_STYLE_IDS = new Set<string>(PILL_STYLE_PRESETS.map((p) => p.id));
const PILL_SHAPE_IDS = new Set<string>(PILL_SHAPES.map((p) => p.id));
const PILL_ORIENTATION_IDS = new Set<string>(PILL_ORIENTATIONS.map((p) => p.id));
const PILL_SIZE_IDS = new Set<string>(PILL_SIZES.map((p) => p.id));
const PILL_ANIMATION_IDS = new Set<string>(PILL_ANIMATIONS.map((p) => p.id));
const PILL_ANIMATION_SPEED_IDS = new Set<string>(PILL_ANIMATION_SPEEDS.map((p) => p.id));
const PILL_BORDER_STYLE_IDS = new Set<string>(PILL_BORDER_STYLES.map((p) => p.id));
const PILL_FONT_STYLE_IDS = new Set<string>(PILL_FONT_STYLES.map((p) => p.id));
const PILL_DOCK_IDS = new Set<string>(PILL_DOCK_PRESETS.map((p) => p.id));

export const PILL_MIN_OPACITY = 55;
export const PILL_MAX_OPACITY = 100;

export function normalizePillStyle(raw: unknown): PillStyle {
  return typeof raw === "string" && PILL_STYLE_IDS.has(raw) ? (raw as PillStyle) : "cosmic";
}

export function normalizePillShape(raw: unknown): PillShape {
  return typeof raw === "string" && PILL_SHAPE_IDS.has(raw) ? (raw as PillShape) : "capsule";
}

export function normalizePillOrientation(raw: unknown): PillOrientation {
  return typeof raw === "string" && PILL_ORIENTATION_IDS.has(raw)
    ? (raw as PillOrientation)
    : "horizontal";
}

export function normalizePillDock(raw: unknown): PillDockPreset {
  return typeof raw === "string" && PILL_DOCK_IDS.has(raw) ? (raw as PillDockPreset) : "taskbar";
}

export function normalizePillSize(raw: unknown): PillSize {
  return typeof raw === "string" && PILL_SIZE_IDS.has(raw) ? (raw as PillSize) : "comfortable";
}

export function normalizePillAnimation(raw: unknown): PillAnimation {
  return typeof raw === "string" && PILL_ANIMATION_IDS.has(raw) ? (raw as PillAnimation) : "none";
}

export function normalizePillAnimationSpeed(raw: unknown): PillAnimationSpeed {
  return typeof raw === "string" && PILL_ANIMATION_SPEED_IDS.has(raw)
    ? (raw as PillAnimationSpeed)
    : "normal";
}

export function normalizePillBorderStyle(raw: unknown): PillBorderStyle {
  return typeof raw === "string" && PILL_BORDER_STYLE_IDS.has(raw)
    ? (raw as PillBorderStyle)
    : "subtle";
}

export function normalizePillFontStyle(raw: unknown): PillFontStyle {
  return typeof raw === "string" && PILL_FONT_STYLE_IDS.has(raw) ? (raw as PillFontStyle) : "sans";
}

export function clampPillOpacity(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return PILL_MAX_OPACITY;
  return Math.max(PILL_MIN_OPACITY, Math.min(PILL_MAX_OPACITY, Math.round(raw)));
}

export function loadPulseLevel(stats: MachineStats | null): number {
  const cpu = stats && Number.isFinite(stats.cpu) ? Math.max(0, Math.min(100, stats.cpu)) : 12;
  return Number((cpu / 100).toFixed(3));
}

export interface PillItemMeta {
  id: PillItemId;
  label: string;
  description: string;
}

export const PILL_ITEMS: readonly PillItemMeta[] = [
  { id: "clock", label: "Clock", description: "Local time readout" },
  { id: "weather", label: "Weather", description: "Condition icon & temperature" },
  { id: "cpu", label: "CPU", description: "Processor utilization %" },
  { id: "gpu", label: "GPU", description: "Busiest GPU engine %" },
  { id: "memory", label: "RAM", description: "Memory usage %" },
  { id: "networkUp", label: "Upload", description: "Network transmit speed" },
  { id: "networkDown", label: "Download", description: "Network receive speed" },
  { id: "storage", label: "Storage", description: "Busiest fixed drive %" },
  { id: "uptime", label: "Uptime", description: "Time since system boot" },
  { id: "aiUsage", label: "AI Usage", description: "Active provider badge" },
  { id: "media", label: "Media", description: "Currently playing track" },
] as const;

const PILL_ITEM_IDS = new Set<string>(PILL_ITEMS.map((item) => item.id));

export const DEFAULT_PILL_ITEM_ORDER: readonly PillItemId[] = [
  "clock",
  "weather",
  "cpu",
  "gpu",
  "memory",
  "networkUp",
  "networkDown",
  "storage",
  "uptime",
  "aiUsage",
  "media",
] as const;

export interface PillOrderPresetMeta {
  id: string;
  label: string;
  description: string;
  order: readonly PillItemId[];
}

export const PILL_ORDER_PRESETS: readonly PillOrderPresetMeta[] = [
  {
    id: "time-first",
    label: "Time first",
    description: "Clock, weather, then PC performance",
    order: DEFAULT_PILL_ITEM_ORDER,
  },
  {
    id: "weather-first",
    label: "Weather first",
    description: "Weather, clock, then PC performance",
    order: [
      "weather",
      "clock",
      "cpu",
      "gpu",
      "memory",
      "networkUp",
      "networkDown",
      "storage",
      "uptime",
      "aiUsage",
      "media",
    ],
  },
  {
    id: "perf-first",
    label: "Performance first",
    description: "PC metrics first, then weather and clock",
    order: [
      "cpu",
      "gpu",
      "memory",
      "networkUp",
      "networkDown",
      "storage",
      "uptime",
      "weather",
      "clock",
      "aiUsage",
      "media",
    ],
  },
  {
    id: "media-first",
    label: "Media first",
    description: "Now playing first, then weather, clock, and stats",
    order: [
      "media",
      "weather",
      "clock",
      "cpu",
      "gpu",
      "memory",
      "networkUp",
      "networkDown",
      "storage",
      "uptime",
      "aiUsage",
    ],
  },
] as const;

export function normalizePillItemOrder(raw: unknown): PillItemId[] {
  const seen = new Set<PillItemId>();
  const out: PillItemId[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== "string" || !PILL_ITEM_IDS.has(item)) continue;
      const id = item as PillItemId;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  for (const id of DEFAULT_PILL_ITEM_ORDER) {
    if (!seen.has(id)) {
      out.push(id);
    }
  }
  return out;
}

export function movePillItem(
  current: readonly PillItemId[],
  id: PillItemId,
  delta: -1 | 1,
): PillItemId[] {
  const idx = current.indexOf(id);
  if (idx === -1) return [...current];
  const target = idx + delta;
  if (target < 0 || target >= current.length) return [...current];
  const next = [...current];
  const [moved] = next.splice(idx, 1);
  next.splice(target, 0, moved);
  return next;
}

export function reorderPillItems(
  current: readonly PillItemId[],
  dragId: PillItemId,
  targetId: PillItemId,
  position: "before" | "after",
): PillItemId[] {
  if (dragId === targetId) return [...current];
  const fromIdx = current.indexOf(dragId);
  const toIdx = current.indexOf(targetId);
  if (fromIdx === -1 || toIdx === -1) return [...current];
  const next = [...current];
  const [moved] = next.splice(fromIdx, 1);
  const adjustedIdx = next.indexOf(targetId);
  next.splice(position === "after" ? adjustedIdx + 1 : adjustedIdx, 0, moved);
  return next;
}

export function matchPillOrderPreset(order: readonly PillItemId[]): string | null {
  const normalized = normalizePillItemOrder(order);
  for (const preset of PILL_ORDER_PRESETS) {
    if (
      preset.order.length === normalized.length &&
      preset.order.every((id, idx) => normalized[idx] === id)
    ) {
      return preset.id;
    }
  }
  return null;
}

export function defaultPillItems(): PillItems {
  return {
    clock: false,
    weather: false,
    cpu: true,
    gpu: true,
    memory: true,
    networkUp: true,
    networkDown: true,
    storage: false,
    uptime: false,
    aiUsage: false,
    media: false,
  };
}

export function defaultPillConfig(): PillConfig {
  return {
    enabled: false,
    items: defaultPillItems(),
    itemOrder: [...DEFAULT_PILL_ITEM_ORDER],
    use24Hour: true,
    weatherCity: "",
    tempUnit: "C",
    style: "cosmic",
    shape: "capsule",
    orientation: "horizontal",
    dock: "taskbar",
    size: "comfortable",
    animation: "none",
    animationSpeed: "normal",
    borderStyle: "subtle",
    fontStyle: "sans",
    opacity: 100,
    showDividers: false,
    showMiniBars: false,
    panelSections: [...DEFAULT_PILL_PANEL_SECTIONS],
    mediaLyricsEnabled: true,
    islandLyricsEnabled: false,
    lyricsOnlineLookup: true,
    locked: false,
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
  base.itemOrder = normalizePillItemOrder(r.itemOrder);
  base.style = normalizePillStyle(r.style);
  base.shape = normalizePillShape(r.shape);
  base.orientation = normalizePillOrientation(r.orientation);
  base.dock = normalizePillDock(r.dock);
  base.size = normalizePillSize(r.size);
  base.animation = normalizePillAnimation(r.animation);
  base.animationSpeed = normalizePillAnimationSpeed(r.animationSpeed);
  base.borderStyle = normalizePillBorderStyle(r.borderStyle);
  base.fontStyle = normalizePillFontStyle(r.fontStyle);
  base.opacity = clampPillOpacity(r.opacity);
  if (typeof r.showDividers === "boolean") base.showDividers = r.showDividers;
  if (typeof r.showMiniBars === "boolean") base.showMiniBars = r.showMiniBars;
  base.panelSections = normalizePillPanelSections(r.panelSections);
  if (typeof r.mediaLyricsEnabled === "boolean") {
    base.mediaLyricsEnabled = r.mediaLyricsEnabled;
  }
  if (typeof r.islandLyricsEnabled === "boolean") {
    base.islandLyricsEnabled = r.islandLyricsEnabled;
  }
  if (typeof r.lyricsOnlineLookup === "boolean") {
    base.lyricsOnlineLookup = r.lyricsOnlineLookup;
  }
  if (typeof r.locked === "boolean") base.locked = r.locked;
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

export function formatMediaTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "00:00";
  const totalSecs = Math.floor(ms / 1000);
  const hours = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatMediaRemaining(positionMs: number, durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return "00:00";
  const safePos = Number.isFinite(positionMs) ? Math.max(0, positionMs) : 0;
  const remaining = Math.max(0, durationMs - safePos);
  return `-${formatMediaTime(remaining)}`;
}

export function findActiveLyricIndex(lines: readonly PillLyricLine[], positionMs: number): number {
  if (lines.length === 0 || !Number.isFinite(positionMs) || positionMs < 0) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeMs <= positionMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export type PillRenderSlot =
  | { kind: "single"; id: PillItemId }
  | { kind: "stack"; key: string; items: PillItemId[] };

const STACK_PAIR_GROUPS: readonly (readonly [PillItemId, PillItemId])[] = [
  ["cpu", "gpu"],
  ["memory", "networkUp"],
];

function pairKeyFor(a: PillItemId, b: PillItemId): string | null {
  for (const [x, y] of STACK_PAIR_GROUPS) {
    if ((a === x && b === y) || (a === y && b === x)) {
      return `${x}-${y}`;
    }
  }
  return null;
}

export function buildOrderedPillSlots(
  items: PillItems,
  itemOrder: readonly PillItemId[],
): PillRenderSlot[] {
  const ordered = normalizePillItemOrder(itemOrder).filter((id) => items[id]);
  const slots: PillRenderSlot[] = [];
  let i = 0;
  while (i < ordered.length) {
    const current = ordered[i];
    const next = ordered[i + 1];
    if (next) {
      const pairKey = pairKeyFor(current, next);
      if (pairKey) {
        slots.push({ kind: "stack", key: `${pairKey}-${current}`, items: [current, next] });
        i += 2;
        continue;
      }
    }
    slots.push({ kind: "single", id: current });
    i += 1;
  }
  return slots;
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
    showLeftStack ||
    showRightStack ||
    items.networkDown ||
    items.storage ||
    items.uptime ||
    items.aiUsage ||
    items.media;
  return { showLeftStack, showRightStack, hasAnyVisible };
}
