export interface AppEntry {
  name: string;
  path: string;
  group: string;
  letter: string;
  initials: string;
}

export interface AppShortcutLike {
  id: string;
  name: string;
  path: string;
}

export const APP_CATALOG_TTL_MS = 5 * 60 * 1000;
export const PINNED_APPS_KEY = "rbox.apps";

export function readPinnedApps(): AppShortcutLike[] {
  try {
    return normalizeShortcuts(JSON.parse(localStorage.getItem(PINNED_APPS_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

let cachedAppCatalog: { items: [string, string][]; updatedAt: number } | null = null;

export function getCachedAppCatalog(): { items: [string, string][]; updatedAt: number } | null {
  return cachedAppCatalog;
}

export function setCachedAppCatalog(items: [string, string][], now = Date.now()): void {
  cachedAppCatalog = { items, updatedAt: now };
}

export function clearCachedAppCatalog(): void {
  cachedAppCatalog = null;
}

export function isAppCatalogStale(
  updatedAt: number,
  now = Date.now(),
  ttlMs = APP_CATALOG_TTL_MS,
): boolean {
  return now - updatedAt >= ttlMs;
}

export function normalizeAppPathKey(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) return "";
  const isWin = /^[a-zA-Z]:/.test(trimmed) || trimmed.startsWith("\\\\");
  if (isWin) {
    const normalized = trimmed.replace(/\//g, "\\");
    return normalized.length > 3
      ? normalized.replace(/\\+$/, "").toLowerCase()
      : normalized.toLowerCase();
  }
  if (/^\/+$/.test(trimmed)) return "/";
  return trimmed.replace(/\/+$/, "").toLowerCase();
}

export function deriveAppName(path: string): string {
  const trimmed = path.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return "Application";
  const segment = trimmed.split(/[\\/]/).pop() ?? "";
  if (!segment) return "Application";
  const dot = segment.lastIndexOf(".");
  const stem = dot > 0 ? segment.slice(0, dot) : segment;
  return stem.trim() || "Application";
}

export function normalizeShortcuts(raw: unknown): AppShortcutLike[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: AppShortcutLike[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Partial<AppShortcutLike>;
    if (typeof rec.path !== "string") continue;
    const path = rec.path.trim();
    if (!path) continue;
    const key = normalizeAppPathKey(path);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const name =
      typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : deriveAppName(path);
    const id = typeof rec.id === "string" && rec.id.trim() ? rec.id : crypto.randomUUID();
    out.push({ id, name, path });
  }
  return out;
}

const PROGRAMS_MARKER = /[/\\]start menu[/\\]programs[/\\]/i;
const MAC_CORE_SERVICES_APPS_MARKER = /[/\\]coreservices[/\\]applications[/\\]/i;
const MAC_APPS_MARKER = /[/\\]applications[/\\]/i;

function cleanMacFolderName(folder: string): string {
  return folder.replace(/\.localized$/i, "") || folder;
}

export function extractAppGroup(path: string): string {
  const match = path.match(PROGRAMS_MARKER);
  if (match && match.index !== undefined) {
    const rest = path.slice(match.index + match[0].length);
    const parts = rest.split(/[/\\]/).filter(Boolean);
    if (parts.length > 1) return parts[0];
    return "General";
  }
  const coreMatch = path.match(MAC_CORE_SERVICES_APPS_MARKER);
  if (coreMatch && coreMatch.index !== undefined) {
    const rest = path.slice(coreMatch.index + coreMatch[0].length);
    const parts = rest.split(/[/\\]/).filter(Boolean);
    if (parts.length > 1) return cleanMacFolderName(parts[0]);
    return "Utilities";
  }
  const macMatch = path.match(MAC_APPS_MARKER);
  if (macMatch && macMatch.index !== undefined) {
    const rest = path.slice(macMatch.index + macMatch[0].length);
    const parts = rest.split(/[/\\]/).filter(Boolean);
    if (parts.length > 1) return cleanMacFolderName(parts[0]);
    return "Applications";
  }
  const parts = path.split(/[/\\]/).filter(Boolean);
  return parts.length >= 2 ? cleanMacFolderName(parts[parts.length - 2]) : "Other";
}

export function getAppLetter(name: string): string {
  const first = name.trim().charAt(0).toUpperCase();
  return first >= "A" && first <= "Z" ? first : "#";
}

export function getAppInitials(name: string): string {
  const words = name
    .replace(/[()[\]{}]/g, " ")
    .split(/[\s\-_.]+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
  return (Array.from(words[0])[0] + Array.from(words[1])[0]).toUpperCase();
}

export function normalizeAppCatalog(catalog: readonly [string, string][]): AppEntry[] {
  const seen = new Set<string>();
  const out: AppEntry[] = [];
  for (const [rawName, rawPath] of catalog) {
    const name = rawName.trim();
    const path = rawPath.trim();
    if (!name || !path) continue;
    const key = normalizeAppPathKey(path);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      path,
      group: extractAppGroup(path),
      letter: getAppLetter(name),
      initials: getAppInitials(name),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export function filterApps(
  apps: readonly AppEntry[],
  query: string,
  group: string | null,
  letter: string | null,
): AppEntry[] {
  const term = query.trim().toLowerCase();
  const tokens = term ? term.split(/\s+/).filter(Boolean) : [];
  return apps.filter((app) => {
    if (group && app.group !== group) return false;
    if (letter && app.letter !== letter) return false;
    if (tokens.length === 0) return true;
    const haystack =
      `${app.name} ${app.group} ${term.includes("\\") || term.includes("/") ? app.path : ""}`.toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

function isPrimaryAppGroup(group: string): boolean {
  return group === "General" || group === "Applications";
}

export function getAppGroups(apps: readonly AppEntry[]): { group: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const app of apps) {
    counts.set(app.group, (counts.get(app.group) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([group, count]) => ({ group, count }))
    .sort((a, b) => {
      if (isPrimaryAppGroup(a.group) && !isPrimaryAppGroup(b.group)) return -1;
      if (!isPrimaryAppGroup(a.group) && isPrimaryAppGroup(b.group)) return 1;
      return b.count - a.count || a.group.localeCompare(b.group);
    });
}

export function getAppLetters(apps: readonly AppEntry[]): string[] {
  const set = new Set<string>();
  for (const app of apps) set.add(app.letter);
  return Array.from(set).sort((a, b) => {
    if (a === "#") return 1;
    if (b === "#") return -1;
    return a.localeCompare(b);
  });
}

export function groupAppsByFolder(
  apps: readonly AppEntry[],
): { group: string; items: AppEntry[] }[] {
  const map = new Map<string, AppEntry[]>();
  for (const app of apps) {
    const list = map.get(app.group);
    if (list) list.push(app);
    else map.set(app.group, [app]);
  }
  return Array.from(map.entries())
    .map(([group, items]) => ({ group, items }))
    .sort((a, b) => {
      if (isPrimaryAppGroup(a.group) && !isPrimaryAppGroup(b.group)) return -1;
      if (!isPrimaryAppGroup(a.group) && isPrimaryAppGroup(b.group)) return 1;
      return a.group.localeCompare(b.group);
    });
}
