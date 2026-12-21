import { useEffect } from "react";
import type { ThemeMode, EditorMode } from "../types";
import { useLocal } from "./workbench";

export const themes: ThemeMode[] = ["dark", "light", "ocean", "forest", "paper"];
export const nextTheme = (theme: ThemeMode) => themes[(themes.indexOf(theme) + 1) % themes.length];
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
export const presets: {
  name: string;
  theme: ThemeMode;
  fontSize: number;
  editorMode: EditorMode;
  look: Look;
}[] = [
  { name: "Classic", theme: "dark", fontSize: 15, editorMode: "split", look: defaults },
  {
    name: "Developer",
    theme: "ocean",
    fontSize: 14,
    editorMode: "edit",
    look: { font: "Mono", density: "compact", width: 96, leading: 1.45 },
  },
  {
    name: "Reader",
    theme: "paper",
    fontSize: 18,
    editorMode: "preview",
    look: { font: "Book", density: "normal", width: 64, leading: 1.9 },
  },
  {
    name: "Focus",
    theme: "forest",
    fontSize: 16,
    editorMode: "split",
    look: { font: "Modern", density: "normal", width: 72, leading: 1.65 },
  },
];
export function useLook(theme: ThemeMode) {
  const [rawLook, setRawLook] = useLocal("look", defaults);
  const look = normalizeLook(rawLook);
  const setLook = (next: Look | ((prev: Look) => Look)) =>
    setRawLook((prev) =>
      normalizeLook(typeof next === "function" ? next(normalizeLook(prev)) : next),
    );
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme === "paper" ? "light" : theme;
    root.dataset.palette = theme;
    root.dataset.density = look.density;
    root.style.setProperty("--writing-face", faces[look.font]);
    root.style.setProperty("--reading-leading", String(look.leading));
    root.style.setProperty("--reading-width", look.width + "ch");
  }, [theme, look]);
  return { look, setLook };
}
