import type { ITheme } from "@xterm/xterm";
import type { Look } from "./appearance";
import type { ThemeMode } from "../types";

const DARK_THEME: ITheme = {
  background: "#101012",
  foreground: "#ededed",
  cursor: "#5a8dff",
  cursorAccent: "#101012",
  selectionBackground: "rgba(47, 107, 255, 0.34)",
  black: "#18181b",
  red: "#f87171",
  green: "#4ade80",
  yellow: "#fbbf24",
  blue: "#60a5fa",
  magenta: "#c084fc",
  cyan: "#22d3ee",
  white: "#e4e4e7",
  brightBlack: "#71717a",
  brightRed: "#fca5a5",
  brightGreen: "#86efac",
  brightYellow: "#fde68a",
  brightBlue: "#93c5fd",
  brightMagenta: "#d8b4fe",
  brightCyan: "#67e8f9",
  brightWhite: "#fafafa",
};

const LIGHT_THEME: ITheme = {
  background: "#ffffff",
  foreground: "#17171a",
  cursor: "#2563eb",
  cursorAccent: "#ffffff",
  selectionBackground: "rgba(37, 99, 235, 0.2)",
  black: "#18181b",
  red: "#dc2626",
  green: "#16a34a",
  yellow: "#b45309",
  blue: "#2563eb",
  magenta: "#9333ea",
  cyan: "#0891b2",
  white: "#e4e4e7",
  brightBlack: "#52525b",
  brightRed: "#ef4444",
  brightGreen: "#22c55e",
  brightYellow: "#d97706",
  brightBlue: "#3b82f6",
  brightMagenta: "#a855f7",
  brightCyan: "#06b6d4",
  brightWhite: "#09090b",
};

const OCEAN_THEME: ITheme = {
  background: "#0c1724",
  foreground: "#e4f0fb",
  cursor: "#45b8dd",
  cursorAccent: "#0c1724",
  selectionBackground: "rgba(69, 184, 221, 0.28)",
  black: "#09131d",
  red: "#fb7185",
  green: "#34d399",
  yellow: "#fbbf24",
  blue: "#38bdf8",
  magenta: "#a78bfa",
  cyan: "#2dd4bf",
  white: "#dbeafe",
  brightBlack: "#64748b",
  brightRed: "#fda4af",
  brightGreen: "#6ee7b7",
  brightYellow: "#fde68a",
  brightBlue: "#7dd3fc",
  brightMagenta: "#c4b5fd",
  brightCyan: "#5eead4",
  brightWhite: "#f8fafc",
};

const FOREST_THEME: ITheme = {
  background: "#101c19",
  foreground: "#e5f3ee",
  cursor: "#63c69b",
  cursorAccent: "#101c19",
  selectionBackground: "rgba(99, 198, 155, 0.28)",
  black: "#0b1412",
  red: "#f87171",
  green: "#4ade80",
  yellow: "#facc15",
  blue: "#60a5fa",
  magenta: "#c084fc",
  cyan: "#2dd4bf",
  white: "#d1fae5",
  brightBlack: "#6b7c76",
  brightRed: "#fca5a5",
  brightGreen: "#86efac",
  brightYellow: "#fef08a",
  brightBlue: "#93c5fd",
  brightMagenta: "#d8b4fe",
  brightCyan: "#5eead4",
  brightWhite: "#f0fdf4",
};

const PAPER_THEME: ITheme = {
  background: "#fffbf2",
  foreground: "#2c2520",
  cursor: "#a64624",
  cursorAccent: "#fffbf2",
  selectionBackground: "rgba(166, 70, 36, 0.18)",
  black: "#2c2520",
  red: "#b42318",
  green: "#166534",
  yellow: "#9a6700",
  blue: "#1d4ed8",
  magenta: "#7e22ce",
  cyan: "#0e7490",
  white: "#e7dfd0",
  brightBlack: "#6b5e54",
  brightRed: "#d92d20",
  brightGreen: "#15803d",
  brightYellow: "#b45309",
  brightBlue: "#2563eb",
  brightMagenta: "#9333ea",
  brightCyan: "#0891b2",
  brightWhite: "#1c1917",
};

const XTERM_THEMES: Record<ThemeMode, ITheme> = {
  dark: DARK_THEME,
  light: LIGHT_THEME,
  ocean: OCEAN_THEME,
  forest: FOREST_THEME,
  paper: PAPER_THEME,
};

export function getXtermTheme(theme: ThemeMode): ITheme {
  return XTERM_THEMES[theme] ?? DARK_THEME;
}

export function resolveTerminalFontFamily(look?: Look): string {
  if (look?.font === "Mono") {
    return '"JetBrains Mono", "Cascadia Mono", Consolas, ui-monospace, monospace';
  }
  return '"Cascadia Mono", "JetBrains Mono", Consolas, ui-monospace, monospace';
}
