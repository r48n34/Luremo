import { useEffect } from "react";
import type { ThemeMode } from "../types";
import { useLocal } from "./workbench";

export interface ThemeMeta {
  id: ThemeMode;
  label: string;
  mode: "dark" | "light";
  description: string;
  keywords: readonly string[];
  /** Preview swatches: [canvas, surface, accent]. */
  swatches: readonly [string, string, string];
}

export const THEME_CATALOG: readonly ThemeMeta[] = [
  {
    id: "dark",
    label: "Dark",
    mode: "dark",
    description: "Balanced obsidian charcoal with electric blue accents.",
    keywords: ["classic", "default", "charcoal", "obsidian", "blue", "neutral"],
    swatches: ["#101012", "#1c1c1f", "#2f6bff"],
  },
  {
    id: "light",
    label: "Light",
    mode: "light",
    description: "Crisp daylight surfaces with clean high-contrast ink.",
    keywords: ["day", "bright", "white", "clean", "minimal", "blue"],
    swatches: ["#fafafa", "#ffffff", "#2563eb"],
  },
  {
    id: "ocean",
    label: "Ocean",
    mode: "dark",
    description: "Deep maritime navy with cool cyan highlights.",
    keywords: ["developer", "sea", "blue", "cyan", "teal", "deep", "coding"],
    swatches: ["#0c1724", "#192d45", "#45b8dd"],
  },
  {
    id: "forest",
    label: "Forest",
    mode: "dark",
    description: "Calm evergreen slate with soft emerald accents.",
    keywords: ["focus", "green", "nature", "pine", "calm", "emerald"],
    swatches: ["#101c19", "#20362e", "#63c69b"],
  },
  {
    id: "paper",
    label: "Paper",
    mode: "light",
    description: "Warm cream book stock with terracotta highlights.",
    keywords: ["reader", "warm", "cream", "sepia", "book", "reading", "editorial"],
    swatches: ["#f7f2e7", "#fffbf2", "#a64624"],
  },
  {
    id: "midnight",
    label: "Midnight",
    mode: "dark",
    description: "Deep indigo night sky with crisp periwinkle accents.",
    keywords: ["indigo", "navy", "night", "purple", "blue", "slate", "coding"],
    swatches: ["#0d1021", "#1e2444", "#818cf8"],
  },
  {
    id: "nord",
    label: "Nord",
    mode: "dark",
    description: "Arctic blue-gray frost inspired by polar twilight.",
    keywords: ["arctic", "frost", "cool", "gray", "blue", "cyan", "calm", "coding"],
    swatches: ["#1e232c", "#2e3644", "#88c0d0"],
  },
  {
    id: "dracula",
    label: "Dracula",
    mode: "dark",
    description: "Twilight plum-charcoal with vivid lavender accents.",
    keywords: ["purple", "violet", "plum", "vampire", "lavender", "coding", "neon"],
    swatches: ["#181722", "#2d2a3d", "#bd93f9"],
  },
  {
    id: "sunset",
    label: "Sunset",
    mode: "dark",
    description: "Warm obsidian dusk lit with amber-gold accents.",
    keywords: ["warm", "amber", "orange", "gold", "dusk", "evening", "cozy"],
    swatches: ["#1a1312", "#312320", "#f59e0b"],
  },
  {
    id: "rose",
    label: "Rosé Pine",
    mode: "dark",
    description: "Dusty espresso-plum twilight with muted rose accents.",
    keywords: ["rose", "pink", "pine", "muted", "cozy", "warm", "plum"],
    swatches: ["#191724", "#2d2940", "#ebbcba"],
  },
  {
    id: "sakura",
    label: "Sakura",
    mode: "light",
    description: "Soft blush-ivory daylight with cherry-rose accents.",
    keywords: ["pink", "blossom", "cherry", "pastel", "soft", "spring", "warm"],
    swatches: ["#fbf3f5", "#fffafb", "#be185d"],
  },
  {
    id: "sage",
    label: "Sage",
    mode: "light",
    description: "Airy botanical mist with muted moss-green accents.",
    keywords: ["green", "botanical", "mint", "nature", "calm", "soft", "plant"],
    swatches: ["#f2f6f2", "#fafcfa", "#2d6a4f"],
  },
] as const;

export const themes: ThemeMode[] = THEME_CATALOG.map((t) => t.id);

const THEME_MAP = new Map<ThemeMode, ThemeMeta>(THEME_CATALOG.map((t) => [t.id, t]));

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === "string" && THEME_MAP.has(value as ThemeMode);
}

export function getThemeMeta(theme: ThemeMode): ThemeMeta {
  return THEME_MAP.get(theme) ?? THEME_CATALOG[0];
}

export function filterThemes(query: string): readonly ThemeMeta[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return THEME_CATALOG;
  return THEME_CATALOG.filter((t) => {
    const haystack = [t.id, t.label, t.mode, t.description, ...t.keywords].join(" ").toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

export const nextTheme = (theme: ThemeMode) => themes[(themes.indexOf(theme) + 1) % themes.length];

export function applyThemeToRoot(root: HTMLElement, theme: ThemeMode): void {
  const meta = getThemeMeta(theme);
  root.dataset.theme = meta.mode;
  root.dataset.palette = meta.id;
}

const faces = {
  Default: "",
  Mono: "Consolas, monospace",
  Book: "Georgia, serif",
  System: "system-ui",
  Modern: "'Segoe UI', sans-serif",
};
export type Look = {
  font: keyof typeof faces;
  leading: number;
  width: number;
  density: "compact" | "normal";
};
const defaults: Look = { font: "Default", leading: 1.72, width: 74, density: "normal" };
const VALID_FONTS = new Set<string>(Object.keys(faces));

export function normalizeLook(raw: unknown): Look {
  if (!raw || typeof raw !== "object") return { ...defaults };
  const obj = raw as Partial<Look>;
  const font =
    typeof obj.font === "string" && VALID_FONTS.has(obj.font)
      ? (obj.font as Look["font"])
      : defaults.font;
  const leading =
    typeof obj.leading === "number" && Number.isFinite(obj.leading)
      ? Math.min(2.6, Math.max(1.1, obj.leading))
      : defaults.leading;
  const width =
    typeof obj.width === "number" && Number.isFinite(obj.width)
      ? Math.min(140, Math.max(40, Math.round(obj.width)))
      : defaults.width;
  const density = obj.density === "compact" ? "compact" : "normal";
  return { font, leading, width, density };
}

export function useLook(theme: ThemeMode) {
  const [rawLook, setRawLook] = useLocal("look", defaults);
  const look = normalizeLook(rawLook);
  const setLook = (next: Look | ((prev: Look) => Look)) =>
    setRawLook((prev) =>
      normalizeLook(typeof next === "function" ? next(normalizeLook(prev)) : next),
    );
  useEffect(() => {
    const root = document.documentElement;
    applyThemeToRoot(root, theme);
    root.dataset.density = look.density;
    root.style.setProperty("--writing-face", faces[look.font]);
    root.style.setProperty("--reading-leading", String(look.leading));
    root.style.setProperty("--reading-width", look.width + "ch");
  }, [theme, look]);
  return { look, setLook };
}
