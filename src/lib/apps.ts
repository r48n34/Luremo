export interface AppEntry {
  name: string;
  path: string;
  group: string;
  letter: string;
  initials: string;
}

const PROGRAMS_MARKER = /[/\\]start menu[/\\]programs[/\\]/i;
const MAC_APPS_MARKER = /[/\\]applications[/\\]/i;

export function extractAppGroup(path: string): string {
  const match = path.match(PROGRAMS_MARKER);
  if (match && match.index !== undefined) {
    const rest = path.slice(match.index + match[0].length);
    const parts = rest.split(/[/\\]/).filter(Boolean);
    if (parts.length > 1) return parts[0];
    return "General";
  }
  const macMatch = path.match(MAC_APPS_MARKER);
  if (macMatch && macMatch.index !== undefined) {
    const rest = path.slice(macMatch.index + macMatch[0].length);
    const parts = rest.split(/[/\\]/).filter(Boolean);
    if (parts.length > 1) return parts[0];
    return "Applications";
  }
  const parts = path.split(/[/\\]/).filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : "Other";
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
  for (const [name, path] of catalog) {
    const key = path.toLowerCase();
    if (seen.has(key)) continue;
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

export function getAppGroups(apps: readonly AppEntry[]): { group: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const app of apps) {
    counts.set(app.group, (counts.get(app.group) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([group, count]) => ({ group, count }))
    .sort((a, b) => {
      if (a.group === "General") return -1;
      if (b.group === "General") return 1;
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
      if (a.group === "General") return -1;
      if (b.group === "General") return 1;
      return a.group.localeCompare(b.group);
    });
}
