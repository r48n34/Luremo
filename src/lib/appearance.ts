import { useEffect, useMemo } from "react";
import type { ThemeMode } from "../types";
import { api } from "./tauri";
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
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    mode: "dark",
    description: "Electric neon-lit indigo skyline inspired by downtown Tokyo.",
    keywords: ["tokyo", "night", "indigo", "blue", "neon", "coding", "cyber"],
    swatches: ["#12141e", "#23283d", "#7aa2f7"],
  },
  {
    id: "catppuccin",
    label: "Catppuccin Mocha",
    mode: "dark",
    description: "Soothing dark pastel velvet with gentle mauve highlights.",
    keywords: ["catppuccin", "mocha", "pastel", "mauve", "purple", "cozy", "coding"],
    swatches: ["#181825", "#2b2b3f", "#cba6f7"],
  },
  {
    id: "gruvbox",
    label: "Gruvbox Dark",
    mode: "dark",
    description: "Warm retro charcoal paired with golden ochre accents.",
    keywords: ["gruvbox", "retro", "warm", "yellow", "gold", "brown", "coding"],
    swatches: ["#1d2021", "#363331", "#fabd2f"],
  },
  {
    id: "monokai",
    label: "Monokai Pro",
    mode: "dark",
    description: "Crisp studio obsidian accented with vibrant coral-rose.",
    keywords: ["monokai", "coral", "pink", "magenta", "studio", "vivid", "coding"],
    swatches: ["#1d1c1f", "#333038", "#ff6188"],
  },
  {
    id: "solarized-dark",
    label: "Solarized Dark",
    mode: "dark",
    description: "Classic precision teal-slate engineered for long focus.",
    keywords: ["solarized", "teal", "cyan", "classic", "focus", "coding"],
    swatches: ["#00212b", "#0e3a47", "#2aa198"],
  },
  {
    id: "obsidian-gold",
    label: "Noir Gold",
    mode: "dark",
    description: "Minimal jet-black obsidian accented with brushed gold.",
    keywords: ["noir", "black", "gold", "luxury", "champagne", "minimal", "warm"],
    swatches: ["#0c0c0e", "#201f24", "#d4a853"],
  },
  {
    id: "solarized-light",
    label: "Solarized Light",
    mode: "light",
    description: "Warm parchment cream balanced with calm mineral teal.",
    keywords: ["solarized", "cream", "parchment", "teal", "warm", "reading"],
    swatches: ["#fdf6e3", "#eee8d5", "#0d8a82"],
  },
  {
    id: "latte",
    label: "Catppuccin Latte",
    mode: "light",
    description: "Soft pastel daylight washed with crisp lavender-blue.",
    keywords: ["catppuccin", "latte", "pastel", "lavender", "soft", "clean", "coding"],
    swatches: ["#eff1f5", "#fafbfe", "#7287fd"],
  },
  {
    id: "sky",
    label: "Arctic Sky",
    mode: "light",
    description: "Bright crisp frost-blue daylight with clear azure ink.",
    keywords: ["sky", "arctic", "ice", "blue", "airy", "crisp", "day"],
    swatches: ["#f2f7fc", "#fbfdff", "#0284c7"],
  },
  {
    id: "sand",
    label: "Warm Sand",
    mode: "light",
    description: "Sunlit linen editorial paper with rich amber accents.",
    keywords: ["sand", "linen", "warm", "amber", "beige", "editorial", "reading"],
    swatches: ["#f6f1ea", "#fcf9f4", "#b45309"],
  },
  {
    id: "everforest",
    label: "Everforest",
    mode: "dark",
    description: "Warm mossy forest charcoal with calm leaf-green accents.",
    keywords: ["everforest", "green", "moss", "forest", "warm", "calm", "coding"],
    swatches: ["#1e2326", "#323c41", "#a7c080"],
  },
  {
    id: "kanagawa",
    label: "Kanagawa",
    mode: "dark",
    description: "Ink-wash indigo charcoal inspired by classic Japanese woodblock.",
    keywords: ["kanagawa", "wave", "indigo", "blue", "japanese", "ink", "coding"],
    swatches: ["#1f1f28", "#363646", "#7e9cd8"],
  },
  {
    id: "one-dark",
    label: "One Dark",
    mode: "dark",
    description: "Iconic balanced dark slate accented with crisp sky blue.",
    keywords: ["one dark", "atom", "vscode", "slate", "blue", "classic", "coding"],
    swatches: ["#1b1f27", "#2c313a", "#61afef"],
  },
  {
    id: "ayu-mirage",
    label: "Ayu Mirage",
    mode: "dark",
    description: "Cool twilight slate warmed by luminous honey-amber highlights.",
    keywords: ["ayu", "mirage", "slate", "amber", "gold", "yellow", "coding"],
    swatches: ["#1a1f29", "#2b3445", "#ffcc66"],
  },
  {
    id: "cyberpunk",
    label: "Synthwave",
    mode: "dark",
    description: "Deep ultraviolet night illuminated by electric neon magenta.",
    keywords: ["synthwave", "cyberpunk", "neon", "magenta", "pink", "purple", "retro"],
    swatches: ["#181226", "#2f234a", "#ff4fd8"],
  },
  {
    id: "espresso",
    label: "Espresso",
    mode: "dark",
    description: "Rich roasted coffee dark ground with warm caramel accents.",
    keywords: ["espresso", "coffee", "brown", "caramel", "cozy", "warm", "mocha"],
    swatches: ["#1b1613", "#332924", "#e09f67"],
  },
  {
    id: "graphite",
    label: "Graphite",
    mode: "dark",
    description: "Ultra-clean monochrome steel gray with crisp silver highlights.",
    keywords: ["graphite", "monochrome", "gray", "silver", "minimal", "neutral", "studio"],
    swatches: ["#141416", "#28282d", "#cbd5e1"],
  },
  {
    id: "crimson",
    label: "Crimson Velvet",
    mode: "dark",
    description: "Deep obsidian wine lit with vivid ruby-coral accents.",
    keywords: ["crimson", "red", "ruby", "coral", "wine", "velvet", "warm"],
    swatches: ["#1a1114", "#332127", "#fb7185"],
  },
  {
    id: "matcha",
    label: "Matcha Cream",
    mode: "light",
    description: "Soft oat-green tea paper balanced with deep matcha ink.",
    keywords: ["matcha", "tea", "green", "cream", "soft", "botanical", "calm"],
    swatches: ["#f3f6ee", "#e5ecdb", "#3f6f4d"],
  },
  {
    id: "lavender",
    label: "Lavender Mist",
    mode: "light",
    description: "Airy pale violet daylight paired with royal iris accents.",
    keywords: ["lavender", "purple", "violet", "pastel", "mist", "soft", "iris"],
    swatches: ["#f5f3fb", "#eae5f6", "#6d28d9"],
  },
  {
    id: "peach",
    label: "Peach Dawn",
    mode: "light",
    description: "Warm apricot-ivory morning glow with terracotta accents.",
    keywords: ["peach", "apricot", "coral", "orange", "dawn", "warm", "pastel"],
    swatches: ["#fcf4ee", "#f3e4d8", "#c2410c"],
  },
  {
    id: "mint",
    label: "Mint Frost",
    mode: "light",
    description: "Cool pale seafoam daylight accented with crisp mineral teal.",
    keywords: ["mint", "seafoam", "teal", "fresh", "cool", "green", "clean"],
    swatches: ["#eff8f6", "#dff0ec", "#0f766e"],
  },
  {
    id: "alabaster",
    label: "Alabaster",
    mode: "light",
    description: "Quiet minimalist pure stone white with refined slate accents.",
    keywords: ["alabaster", "minimal", "white", "slate", "gray", "monochrome", "clean"],
    swatches: ["#f7f7f8", "#ececef", "#334155"],
  },
  {
    id: "rose-dawn",
    label: "Rosé Dawn",
    mode: "light",
    description: "Warm sunlit parchment paired with muted rose-berry accents.",
    keywords: ["rose", "dawn", "pine", "parchment", "warm", "pink", "reading"],
    swatches: ["#faf4ed", "#f2e9e1", "#a64d68"],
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
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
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

export type BorderRadiusPreset = "sharp" | "subtle" | "default" | "rounded";

export interface BorderRadiusMeta {
  id: BorderRadiusPreset;
  label: string;
  /** Preview swatch border radius in px. */
  previewPx: number;
  /** Token values [xs, sm, md, lg] in px. */
  radii: readonly [number, number, number, number];
}

export const BORDER_RADIUS_PRESETS: readonly BorderRadiusMeta[] = [
  { id: "sharp", label: "Sharp", previewPx: 0, radii: [0, 0, 0, 0] },
  { id: "subtle", label: "Subtle", previewPx: 3, radii: [3, 4, 6, 8] },
  { id: "default", label: "Default", previewPx: 6, radii: [5, 7, 10, 14] },
  { id: "rounded", label: "Rounded", previewPx: 9, radii: [8, 10, 14, 18] },
] as const;

const VALID_RADII = new Set<string>(BORDER_RADIUS_PRESETS.map((r) => r.id));

export function isBorderRadiusPreset(value: unknown): value is BorderRadiusPreset {
  return typeof value === "string" && VALID_RADII.has(value);
}

export function applyRadiusToRoot(root: HTMLElement, radius: BorderRadiusPreset): void {
  root.dataset.radius = isBorderRadiusPreset(radius) ? radius : "default";
}

export function readStoredBorderRadius(): BorderRadiusPreset {
  try {
    const raw = JSON.parse(localStorage.getItem("rbox.look") ?? "null");
    return normalizeLook(raw).radius;
  } catch {
    return "default";
  }
}

export function syncNativeWindowRadius(radius: BorderRadiusPreset): void {
  if (typeof document === "undefined") return;
  const glass = document.documentElement.hasAttribute("data-glass");
  void api.setWindowRadius(radius, glass).catch(() => undefined);
}

/**
 * Keeps `document.documentElement.dataset.windowMaximized` in sync with the
 * current Tauri window so outer window rounding drops to 0px when maximized or
 * fullscreen.
 */
export function useWindowMaximizedAttr(): void {
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => {
        if (!active) return;
        const win = getCurrentWindow();
        const sync = () => {
          void Promise.all([
            win.isMaximized().catch(() => false),
            win.isFullscreen().catch(() => false),
          ]).then(([max, full]) => {
            if (!active) return;
            if (max || full) {
              document.documentElement.dataset.windowMaximized = "true";
            } else {
              delete document.documentElement.dataset.windowMaximized;
            }
          });
        };
        sync();
        void win
          .onResized(sync)
          .then((fn) => {
            if (active) unlisten = fn;
            else fn();
          })
          .catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);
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
  radius: BorderRadiusPreset;
};
const defaults: Look = {
  font: "Default",
  leading: 1.72,
  width: 74,
  density: "normal",
  radius: "default",
};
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
  const radius: BorderRadiusPreset = isBorderRadiusPreset(obj.radius)
    ? obj.radius
    : defaults.radius;
  return { font, leading, width, density, radius };
}

export function useLook(theme: ThemeMode) {
  const [rawLook, setRawLook] = useLocal("look", defaults);
  const look = useMemo(() => normalizeLook(rawLook), [rawLook]);
  const setLook = (next: Look | ((prev: Look) => Look)) =>
    setRawLook((prev) =>
      normalizeLook(typeof next === "function" ? next(normalizeLook(prev)) : next),
    );
  useWindowMaximizedAttr();
  useEffect(() => {
    const root = document.documentElement;
    applyThemeToRoot(root, theme);
    applyRadiusToRoot(root, look.radius);
    syncNativeWindowRadius(look.radius);
    root.dataset.density = look.density;
    root.style.setProperty("--writing-face", faces[look.font]);
    root.style.setProperty("--reading-leading", String(look.leading));
    root.style.setProperty("--reading-width", look.width + "ch");
  }, [theme, look]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== "rbox.look" || event.newValue === null) return;
      try {
        const next = normalizeLook(JSON.parse(event.newValue));
        setRawLook((prev) => {
          const current = normalizeLook(prev);
          if (
            current.font === next.font &&
            current.leading === next.leading &&
            current.width === next.width &&
            current.density === next.density &&
            current.radius === next.radius
          ) {
            return prev;
          }
          return next;
        });
      } catch {
        // Ignore malformed storage entries from other contexts.
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [setRawLook]);
  return { look, setLook };
}
