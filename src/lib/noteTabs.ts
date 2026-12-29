import { hasNoteExtension } from "./noteFormat";
import type { VaultEntry } from "../types";

export const NOTE_TABS_KEY = "noteTabs";
const STORAGE_KEY = "rbox." + NOTE_TABS_KEY;

export interface SavedNoteTabs {
  paths: string[];
  activePath: string | null;
}

export type NoteTabsByVault = Record<string, SavedNoteTabs>;

export type NoteTabRestorePlan =
  | { mode: "default" }
  | { mode: "restore"; paths: string[]; activePath: string | null };

function normalizeSavedEntry(raw: unknown): SavedNoteTabs | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as { paths?: unknown; activePath?: unknown };
  if (!Array.isArray(record.paths)) return null;

  const seen = new Set<string>();
  const paths: string[] = [];
  for (const item of record.paths) {
    if (typeof item !== "string" || !item || !hasNoteExtension(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    paths.push(item);
  }

  const activePath =
    typeof record.activePath === "string" && paths.includes(record.activePath)
      ? record.activePath
      : (paths[0] ?? null);

  return { paths, activePath };
}

export function normalizeNoteTabs(raw: unknown): NoteTabsByVault {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: NoteTabsByVault = {};
  for (const [vault, entry] of Object.entries(raw)) {
    if (!vault) continue;
    const normalized = normalizeSavedEntry(entry);
    if (normalized) result[vault] = normalized;
  }
  return result;
}

export function readNoteTabs(): NoteTabsByVault {
  try {
    return normalizeNoteTabs(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

export function writeNoteTabs(all: NoteTabsByVault): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

export function saveVaultNoteTabs(
  vault: string,
  paths: readonly string[],
  activePath: string | null,
): void {
  if (!vault) return;
  const entry = normalizeSavedEntry({ paths, activePath });
  if (!entry) return;
  const all = readNoteTabs();
  all[vault] = entry;
  writeNoteTabs(all);
}

function indexVaultNotePaths(entries: readonly VaultEntry[]): Map<string, string> {
  const byLower = new Map<string, string>();
  const walk = (list: readonly VaultEntry[]) => {
    for (const entry of list) {
      if (entry.isDir) {
        walk(entry.children);
      } else {
        byLower.set(entry.path.toLowerCase(), entry.path);
      }
    }
  };
  walk(entries);
  return byLower;
}

export function resolveNoteTabRestorePlan(
  tree: readonly VaultEntry[],
  saved: SavedNoteTabs | undefined,
  restoreEnabled: boolean,
): NoteTabRestorePlan {
  if (!restoreEnabled || !saved) return { mode: "default" };
  if (saved.paths.length === 0) {
    return { mode: "restore", paths: [], activePath: null };
  }

  const index = indexVaultNotePaths(tree);
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const rawPath of saved.paths) {
    const canonical = index.get(rawPath.toLowerCase());
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    paths.push(canonical);
  }

  if (paths.length === 0) return { mode: "default" };

  const activeCanonical = saved.activePath ? index.get(saved.activePath.toLowerCase()) : undefined;
  const activePath =
    activeCanonical && seen.has(activeCanonical) ? activeCanonical : paths[0];

  return { mode: "restore", paths, activePath };
}
