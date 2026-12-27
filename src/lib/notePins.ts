import { hasNoteExtension } from "./noteFormat";
import { renamedPath } from "./noteSaves";

export type NotePins = Record<string, string[]>;
export const NOTE_PINS_KEY = "notePins";

export function normalizeNotePins(raw: unknown): NotePins {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const pins: NotePins = {};
  for (const [vault, paths] of Object.entries(raw)) {
    if (!vault || !Array.isArray(paths)) continue;
    const valid = paths.filter((path) => typeof path === "string" && hasNoteExtension(path));
    if (valid.length) pins[vault] = [...new Set(valid)];
  }
  return pins;
}

export function readNotePins(): NotePins {
  try {
    return normalizeNotePins(JSON.parse(localStorage.getItem("rbox." + NOTE_PINS_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

export function toggleNotePin(pins: NotePins, vault: string, path: string): NotePins {
  if (!vault) return pins;
  const paths = pins[vault] ?? [];
  return {
    ...pins,
    [vault]: paths.includes(path) ? paths.filter((p) => p !== path) : [...paths, path],
  };
}

export function updateNotePins(pins: NotePins, vault: string, from: string, to?: string): NotePins {
  const paths = pins[vault];
  if (!paths?.some((path) => path === from || path.startsWith(from + "/"))) return pins;
  const next = to
    ? paths.map((path) => renamedPath(path, from, to))
    : paths.filter((path) => path !== from && !path.startsWith(from + "/"));
  return { ...pins, [vault]: [...new Set(next)] };
}
