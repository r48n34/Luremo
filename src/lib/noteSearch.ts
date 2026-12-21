import { noteParentDir } from "./noteDrag";
import { stripNoteExtension } from "./noteFormat";
import { findMatches } from "./search";
import type { NoteSearchLineMatch, NoteSearchResult, OpenTab, VaultEntry } from "../types";

export type NoteSearchScopeMode = "all" | "folders" | "files";

export interface NoteSearchScopeSelection {
  mode: NoteSearchScopeMode;
  folders: string[];
  files: string[];
}

export interface HighlightPart {
  text: string;
  matched: boolean;
}

const SNIPPET_MAX_LEN = 132;
const SNIPPET_CONTEXT_BEFORE = 38;

function normRelPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

export function isPathInSearchScope(
  relPath: string,
  scopeFolders: readonly string[],
  scopeFiles: readonly string[],
): boolean {
  if (scopeFolders.length === 0 && scopeFiles.length === 0) return true;
  const low = normRelPath(relPath).toLowerCase();
  if (scopeFiles.some((f) => normRelPath(f).toLowerCase() === low)) {
    return true;
  }
  return scopeFolders.some((dir) => {
    const clean = normRelPath(dir).toLowerCase();
    return clean !== "" && low.startsWith(`${clean}/`);
  });
}

export function buildSearchSnippet(
  line: string,
  firstMatchStart: number,
  maxWindow = SNIPPET_MAX_LEN,
): string {
  const trimmed = line.trim();
  if (trimmed.length <= maxWindow) return trimmed;
  const leadingSpaces = line.length - line.trimStart().length;
  const adjStart = Math.max(0, firstMatchStart - leadingSpaces);
  let start = Math.max(0, adjStart - SNIPPET_CONTEXT_BEFORE);
  const end = Math.min(trimmed.length, start + maxWindow);
  if (end === trimmed.length) {
    start = Math.max(0, end - maxWindow);
  }
  const prefix = start > 0 ? "…" : "";
  const suffix = end < trimmed.length ? "…" : "";
  return `${prefix}${trimmed.slice(start, end)}${suffix}`;
}

export function searchNoteContent(
  path: string,
  content: string,
  rawQuery: string,
  matchCase = false,
  maxMatchesPerNote = 40,
): NoteSearchResult | null {
  const query = rawQuery.trim();
  if (!query) return null;

  const normalizedPath = normRelPath(path);
  const name = stripNoteExtension(normalizedPath.split("/").pop() ?? normalizedPath);
  const titleMatched = findMatches(name, query, matchCase).length > 0;

  let matchCount = 0;
  const matches: NoteSearchLineMatch[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    const lineHits = findMatches(line, query, matchCase);
    if (lineHits.length === 0) continue;
    matchCount += lineHits.length;
    if (matches.length < maxMatchesPerNote) {
      matches.push({
        line: i + 1,
        text: buildSearchSnippet(line, lineHits[0].start),
      });
    }
  }

  if (!titleMatched && matchCount === 0) return null;

  return {
    path: normalizedPath,
    name,
    parentDir: noteParentDir(normalizedPath),
    titleMatched,
    matchCount,
    matches,
  };
}

export function mergeSearchResults(
  backendResults: readonly NoteSearchResult[],
  dirtyTabs: readonly Pick<OpenTab, "path" | "content">[],
  rawQuery: string,
  matchCase = false,
  scopeFolders: readonly string[] = [],
  scopeFiles: readonly string[] = [],
  maxResults = 200,
  maxMatchesPerNote = 40,
): NoteSearchResult[] {
  const query = rawQuery.trim();
  if (!query) return [];

  const dirtySet = new Set(dirtyTabs.map((t) => normRelPath(t.path).toLowerCase()));
  const merged: NoteSearchResult[] = backendResults.filter(
    (r) => !dirtySet.has(normRelPath(r.path).toLowerCase()),
  );

  for (const tab of dirtyTabs) {
    if (!isPathInSearchScope(tab.path, scopeFolders, scopeFiles)) continue;
    const hit = searchNoteContent(tab.path, tab.content, query, matchCase, maxMatchesPerNote);
    if (hit) merged.push(hit);
  }

  merged.sort((a, b) => {
    if (a.titleMatched !== b.titleMatched) return a.titleMatched ? -1 : 1;
    if (a.matchCount !== b.matchCount) return b.matchCount - a.matchCount;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });

  return merged.slice(0, maxResults);
}

export function splitHighlightParts(
  text: string,
  rawQuery: string,
  matchCase = false,
): HighlightPart[] {
  const query = rawQuery.trim();
  if (!query || !text) return [{ text, matched: false }];
  const hits = findMatches(text, query, matchCase);
  if (hits.length === 0) return [{ text, matched: false }];

  const parts: HighlightPart[] = [];
  let cursor = 0;
  for (const hit of hits) {
    if (hit.start > cursor) {
      parts.push({ text: text.slice(cursor, hit.start), matched: false });
    }
    if (hit.length > 0) {
      parts.push({ text: text.slice(hit.start, hit.start + hit.length), matched: true });
    }
    cursor = hit.start + hit.length;
  }
  if (cursor < text.length) {
    parts.push({ text: text.slice(cursor), matched: false });
  }
  return parts;
}

export function resolveJumpSelectionRange(
  content: string,
  targetLine: number,
  rawQuery: string,
  matchCase = false,
): { start: number; end: number } {
  const normalized = content.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const lineIndex = Math.max(0, Math.min(lines.length - 1, targetLine - 1));
  let offset = 0;
  for (let i = 0; i < lineIndex; i += 1) {
    offset += lines[i].length + 1;
  }
  const lineText = lines[lineIndex] ?? "";
  const query = rawQuery.trim();
  if (query) {
    const hit = findMatches(lineText, query, matchCase)[0];
    if (hit) {
      return { start: offset + hit.start, end: offset + hit.start + hit.length };
    }
  }
  return { start: offset, end: offset + lineText.length };
}

export function collectVaultFolders(entries: readonly VaultEntry[]): string[] {
  const out: string[] = [];
  const walk = (list: readonly VaultEntry[]) => {
    for (const item of list) {
      if (item.isDir) {
        out.push(item.path);
        walk(item.children);
      }
    }
  };
  walk(entries);
  return out.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

export function collectVaultNotes(entries: readonly VaultEntry[]): VaultEntry[] {
  const out: VaultEntry[] = [];
  const walk = (list: readonly VaultEntry[]) => {
    for (const item of list) {
      if (item.isDir) {
        walk(item.children);
      } else {
        out.push(item);
      }
    }
  };
  walk(entries);
  return out.sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" }));
}
