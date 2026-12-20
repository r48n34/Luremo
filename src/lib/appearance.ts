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
  const [look, setLook] = useLocal("look", defaults);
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
