import { isMdxPath } from "./noteFormat";
import type { VaultEntry } from "../types";

export type NoteTreeSort = "name-asc" | "name-desc" | "modified-desc" | "modified-asc" | "custom";
export type NoteTreeFormat = "all" | "md" | "mdx";
export type NoteTreeDisplay = "tree" | "compact" | "list";
export type NoteTreeCustomOrder = Record<string, string[]>;

export interface NoteTreePrefs {
  sort: NoteTreeSort;
  format: NoteTreeFormat;
  display: NoteTreeDisplay;
  showMeta: boolean;
}

export const DEFAULT_NOTE_TREE_PREFS: NoteTreePrefs = {
  sort: "name-asc",
  format: "all",
  display: "tree",
  showMeta: false,
};

const VALID_SORTS = new Set<NoteTreeSort>([
  "name-asc",
  "name-desc",
  "modified-desc",
  "modified-asc",
  "custom",
]);
const VALID_FORMATS = new Set<NoteTreeFormat>(["all", "md", "mdx"]);
const VALID_DISPLAYS = new Set<NoteTreeDisplay>(["tree", "compact", "list"]);

export function normalizeNoteTreePrefs(raw: unknown): NoteTreePrefs {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_NOTE_TREE_PREFS };
  const obj = raw as Partial<NoteTreePrefs>;
  return {
    sort: VALID_SORTS.has(obj.sort as NoteTreeSort) ? (obj.sort as NoteTreeSort) : "name-asc",
    format: VALID_FORMATS.has(obj.format as NoteTreeFormat)
      ? (obj.format as NoteTreeFormat)
      : "all",
    display: VALID_DISPLAYS.has(obj.display as NoteTreeDisplay)
      ? (obj.display as NoteTreeDisplay)
      : "tree",
    showMeta: Boolean(obj.showMeta),
  };
}

export interface NoteTemplate {
  id: string;
  label: string;
  ext: "md" | "mdx";
  build: (title: string) => string;
}

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function yamlScalar(value: string): string {
  const single = value.replace(/\r?\n/g, " ").trim();
  if (/[:#[\]{}&*!|>'"%@`]|^\s|\s$/.test(single)) {
    return JSON.stringify(single);
  }
  return single;
}

export const NOTE_TEMPLATES: readonly NoteTemplate[] = [
  {
    id: "blank-md",
    label: "Blank Markdown (.md)",
    ext: "md",
    build: (title) => `# ${title}\n\n`,
  },
  {
    id: "meeting-md",
    label: "Meeting Notes (.md)",
    ext: "md",
    build: (title) =>
      `# ${title}\n\n**Date:** ${todayIsoDate()}\n**Attendees:** \n\n## Agenda\n\n- \n\n## Notes\n\n- \n\n## Action Items\n\n- [ ] \n`,
  },
  {
    id: "spec-md",
    label: "Technical Spec (.md)",
    ext: "md",
    build: (title) =>
      `# ${title}\n\n> Status: Draft | Updated: ${todayIsoDate()}\n\n## Overview\n\n\n## Goals\n\n- \n\n## Design\n\n\n## Open Questions\n\n- [ ] \n`,
  },
  {
    id: "journal-md",
    label: "Daily Journal (.md)",
    ext: "md",
    build: (title) =>
      `# ${title}\n\n**Date:** ${todayIsoDate()}\n\n## Top Priorities\n\n- [ ] \n- [ ] \n\n## Log\n\n- \n\n## Reflection\n\n`,
  },
  {
    id: "blank-mdx",
    label: "Blank MDX (.mdx)",
    ext: "mdx",
    build: (title) =>
      `---\ntitle: ${yamlScalar(title)}\ndate: ${todayIsoDate()}\n---\n\n# ${title}\n\n`,
  },
  {
    id: "doc-mdx",
    label: "MDX Doc (.mdx)",
    ext: "mdx",
    build: (title) =>
      `---\ntitle: ${yamlScalar(title)}\ndate: ${todayIsoDate()}\ntags: docs\n---\n\n# ${title} <Badge label="Draft" />\n\n<Callout type="info" title="Summary">\nAdd a concise overview here.\n</Callout>\n\n## Details\n\n<Details title="Implementation notes">\n- Add details or ==highlighted== points.\n</Details>\n`,
  },
];

export function getNoteTemplate(id: string): NoteTemplate | undefined {
  return NOTE_TEMPLATES.find((t) => t.id === id);
}

export function cleanTemplateTitle(rawPath: string): string {
  const leaf = rawPath.replace(/\\/g, "/").split("/").pop() ?? rawPath;
  const cleaned = leaf.replace(/\.mdx?$/i, "").trim();
  return cleaned || "Untitled";
}

function matchesFormat(path: string, format: NoteTreeFormat): boolean {
  if (format === "all") return true;
  const mdx = isMdxPath(path);
  return format === "mdx" ? mdx : !mdx;
}

export function normalizeOrderKey(parentDir: string): string {
  return parentDir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function entryLeafName(path: string): string {
  const norm = path.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  return idx === -1 ? norm : norm.slice(idx + 1);
}

function entryParentDir(path: string): string {
  const norm = path.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  return idx === -1 ? "" : norm.slice(0, idx);
}

function entryTime(entry: VaultEntry): number {
  const parsed = Date.parse(entry.modifiedAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

function compareEntries(a: VaultEntry, b: VaultEntry, sort: NoteTreeSort): number {
  if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
  if (sort === "name-desc") return b.name.localeCompare(a.name, undefined, { sensitivity: "base" });
  if (sort === "modified-desc") {
    const diff = entryTime(b) - entryTime(a);
    return diff !== 0 ? diff : a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  }
  if (sort === "modified-asc") {
    const diff = entryTime(a) - entryTime(b);
    return diff !== 0 ? diff : a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  }
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

function sortWithCustomOrder(
  list: VaultEntry[],
  parentDir: string,
  customOrder: NoteTreeCustomOrder,
): VaultEntry[] {
  const key = normalizeOrderKey(parentDir);
  const orderList = customOrder[key];
  if (!orderList || orderList.length === 0) {
    return list.sort((a, b) => compareEntries(a, b, "name-asc"));
  }
  const rank = new Map<string, number>();
  orderList.forEach((leaf, idx) => {
    const low = leaf.toLowerCase();
    if (!rank.has(low)) rank.set(low, idx);
  });
  return list.sort((a, b) => {
    const ra = rank.get(entryLeafName(a.path).toLowerCase());
    const rb = rank.get(entryLeafName(b.path).toLowerCase());
    if (ra !== undefined && rb !== undefined && ra !== rb) return ra - rb;
    if (ra !== undefined && rb === undefined) return -1;
    if (ra === undefined && rb !== undefined) return 1;
    return compareEntries(a, b, "name-asc");
  });
}

export function normalizeCustomOrder(raw: unknown): NoteTreeCustomOrder {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: NoteTreeCustomOrder = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(v)) continue;
    const key = normalizeOrderKey(k);
    out[key] = v.filter((item): item is string => typeof item === "string" && item.trim() !== "");
  }
  return out;
}

export function placeLeafInOrderList(
  currentLeaves: readonly string[],
  movingLeaf: string,
  targetLeaf: string | null,
  position: "before" | "after" = "before",
): string[] {
  const movingLow = movingLeaf.toLowerCase();
  const next: string[] = [];
  const seen = new Set<string>();
  for (const leaf of currentLeaves) {
    const low = leaf.toLowerCase();
    if (low === movingLow || seen.has(low)) continue;
    seen.add(low);
    next.push(leaf);
  }
  if (!targetLeaf) {
    next.push(movingLeaf);
    return next;
  }
  const targetLow = targetLeaf.toLowerCase();
  const idx = next.findIndex((leaf) => leaf.toLowerCase() === targetLow);
  if (idx === -1) {
    next.push(movingLeaf);
    return next;
  }
  next.splice(position === "after" ? idx + 1 : idx, 0, movingLeaf);
  return next;
}

export function renameCustomOrderEntries(
  order: NoteTreeCustomOrder,
  oldPath: string,
  newPath: string,
): NoteTreeCustomOrder {
  const oldNorm = normalizeOrderKey(oldPath);
  const newNorm = normalizeOrderKey(newPath);
  if (!oldNorm || !newNorm || oldNorm === newNorm) return order;

  const oldParent = entryParentDir(oldNorm);
  const newParent = entryParentDir(newNorm);
  const oldLeaf = entryLeafName(oldNorm);
  const newLeaf = entryLeafName(newNorm);
  const oldLow = oldNorm.toLowerCase();

  const next: NoteTreeCustomOrder = {};
  for (const [k, leaves] of Object.entries(order)) {
    const keyNorm = normalizeOrderKey(k);
    const keyLow = keyNorm.toLowerCase();
    let destKey = keyNorm;
    if (keyLow === oldLow) {
      destKey = newNorm;
    } else if (keyLow.startsWith(oldLow + "/")) {
      destKey = newNorm + keyNorm.slice(oldNorm.length);
    }
    next[destKey] = [...leaves];
  }

  if (oldParent.toLowerCase() === newParent.toLowerCase()) {
    const list = next[oldParent];
    if (list) {
      next[oldParent] = list.map((l) => (l.toLowerCase() === oldLeaf.toLowerCase() ? newLeaf : l));
    }
  } else {
    const oldList = next[oldParent];
    if (oldList) {
      const filtered = oldList.filter((l) => l.toLowerCase() !== oldLeaf.toLowerCase());
      if (filtered.length > 0) next[oldParent] = filtered;
      else delete next[oldParent];
    }
  }

  return next;
}

export function filterAndSortTree(
  entries: VaultEntry[],
  query: string,
  format: NoteTreeFormat,
  sort: NoteTreeSort,
  customOrder: NoteTreeCustomOrder = {},
  pinned?: ReadonlySet<string>,
): VaultEntry[] {
  const q = query.trim().toLowerCase();

  const walk = (list: VaultEntry[], parentDir: string): VaultEntry[] => {
    const out: VaultEntry[] = [];
    for (const item of list) {
      if (item.isDir) {
        const kids = walk(item.children, item.path);
        const nameMatchesQuery = q !== "" && item.name.toLowerCase().includes(q);
        // Hide empty folders when filtering by format alone or when query doesn't match
        if (kids.length > 0 || (format === "all" && (!q || nameMatchesQuery))) {
          out.push({ ...item, children: kids });
        }
      } else {
        const okQuery =
          !q || item.name.toLowerCase().includes(q) || item.path.toLowerCase().includes(q);
        if (okQuery && matchesFormat(item.path, format)) {
          out.push(item);
        }
      }
    }
    const sorted =
      sort === "custom"
        ? sortWithCustomOrder(out, parentDir, customOrder)
        : out.sort((a, b) => compareEntries(a, b, sort));
    return pinned?.size
      ? sorted.sort((a, b) => Number(pinned.has(b.path)) - Number(pinned.has(a.path)))
      : sorted;
  };

  return walk(entries, "");
}

export interface FlatNoteItem {
  entry: VaultEntry;
  parentDir: string;
}

export function flattenNotes(
  entries: VaultEntry[],
  query: string,
  format: NoteTreeFormat,
  sort: NoteTreeSort,
  customOrder: NoteTreeCustomOrder = {},
): FlatNoteItem[] {
  const q = query.trim().toLowerCase();
  const out: FlatNoteItem[] = [];

  if (sort === "custom") {
    const ordered = filterAndSortTree(entries, query, format, "custom", customOrder);
    const collect = (list: VaultEntry[]) => {
      for (const item of list) {
        if (item.isDir) {
          collect(item.children);
        } else {
          out.push({ entry: item, parentDir: entryParentDir(item.path) });
        }
      }
    };
    collect(ordered);
    return out;
  }

  const walk = (list: VaultEntry[]) => {
    for (const item of list) {
      if (item.isDir) {
        walk(item.children);
      } else {
        const okQuery =
          !q || item.name.toLowerCase().includes(q) || item.path.toLowerCase().includes(q);
        if (okQuery && matchesFormat(item.path, format)) {
          const normalized = item.path.replace(/\\/g, "/");
          const slash = normalized.lastIndexOf("/");
          out.push({ entry: item, parentDir: slash >= 0 ? normalized.slice(0, slash) : "" });
        }
      }
    }
  };

  walk(entries);
  return out.sort((a, b) => compareEntries(a.entry, b.entry, sort));
}

export function countNotesInEntry(entry: VaultEntry): number {
  if (!entry.isDir) return 1;
  let count = 0;
  for (const child of entry.children) {
    count += countNotesInEntry(child);
  }
  return count;
}

export function countAllNotes(entries: VaultEntry[]): number {
  let count = 0;
  for (const item of entries) {
    count += countNotesInEntry(item);
  }
  return count;
}

export function collectDirPaths(entries: VaultEntry[]): string[] {
  const dirs: string[] = [];
  const walk = (list: VaultEntry[]) => {
    for (const item of list) {
      if (item.isDir) {
        dirs.push(item.path);
        walk(item.children);
      }
    }
  };
  walk(entries);
  return dirs;
}

export function formatRelativeDate(iso: string, now = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.round((now - ts) / 1000));
  if (diffSec < 60) return "now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1023.5) return `${kb >= 10 ? Math.round(kb) : kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
