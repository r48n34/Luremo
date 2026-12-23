export interface Bookmark {
  id: string;
  title: string;
  url: string;
  group: string;
  note?: string;
  pinned: boolean;
  createdAt: number;
}

export interface BookmarkDraft {
  id?: string;
  title?: string;
  url: string;
  group?: string;
  note?: string;
  pinned?: boolean;
}

export const MAX_BOOKMARKS = 500;
export const MAX_BOOKMARK_URL_LEN = 2048;
export const DEFAULT_BOOKMARK_GROUP = "General";

const HAS_SCHEME_RE = /^[a-zA-Z][a-zA-Z\d+\-.]*:/;

export function normalizeBookmarkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const candidate = HAS_SCHEME_RE.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (candidate.length > MAX_BOOKMARK_URL_LEN) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    // Require a dot, localhost, or IPv6 literal for bare hostnames so typos like "foo" are rejected
    const host = parsed.hostname;
    const isLocal = host === "localhost" || host.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
    if (!isLocal && !host.includes(".")) return null;
    const href = parsed.toString();
    return href.length <= MAX_BOOKMARK_URL_LEN ? href : null;
  } catch {
    return null;
  }
}

export function bookmarkKey(url: string): string {
  const normalized = normalizeBookmarkUrl(url);
  if (!normalized) return url.trim().toLowerCase().replace(/\/+$/, "");
  try {
    const parsed = new URL(normalized);
    const path = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${path}${parsed.search}${parsed.hash}`;
  } catch {
    return normalized.toLowerCase().replace(/\/+$/, "");
  }
}

export function getBookmarkHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, "");
  } catch {
    return url;
  }
}

export function deriveBookmarkTitle(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, "");
    const path = parsed.pathname.replace(/^\/+|\/+$/g, "");
    if (!path) return host;
    const last = path.split("/").filter(Boolean).pop() ?? "";
    if (!last || last.length > 36) return host;
    return `${host} / ${last}`;
  } catch {
    return url;
  }
}

export function getBookmarkLetter(title: string): string {
  const first = title.trim().charAt(0).toUpperCase();
  return first >= "A" && first <= "Z" ? first : "#";
}

export function getBookmarkInitials(title: string, url = ""): string {
  const source = title.trim() || getBookmarkHost(url);
  const words = source
    .replace(/[()[\]{}]/g, " ")
    .split(/[\s\-_.\/]+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
  return (Array.from(words[0])[0] + Array.from(words[1])[0]).toUpperCase();
}

export function normalizeBookmarks(raw: unknown): Bookmark[] {
  if (!Array.isArray(raw)) return [];
  const out: Bookmark[] = [];
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_BOOKMARKS) break;
    if (!item || typeof item !== "object") continue;
    const entry = item as Partial<Bookmark>;
    if (typeof entry.id !== "string" || !entry.id.trim()) continue;
    const id = entry.id.trim();
    if (seenIds.has(id)) continue;
    if (typeof entry.url !== "string") continue;
    const url = normalizeBookmarkUrl(entry.url);
    if (!url) continue;
    const key = bookmarkKey(url);
    if (seenUrls.has(key)) continue;
    seenIds.add(id);
    seenUrls.add(key);
    const title =
      typeof entry.title === "string" && entry.title.trim()
        ? entry.title.trim()
        : deriveBookmarkTitle(url);
    const group =
      typeof entry.group === "string" && entry.group.trim()
        ? entry.group.trim()
        : DEFAULT_BOOKMARK_GROUP;
    const note = typeof entry.note === "string" && entry.note.trim() ? entry.note.trim() : undefined;
    const createdAt =
      typeof entry.createdAt === "number" && Number.isFinite(entry.createdAt)
        ? entry.createdAt
        : 0;
    out.push({
      id,
      title,
      url,
      group,
      ...(note ? { note } : {}),
      pinned: Boolean(entry.pinned),
      createdAt,
    });
  }
  return out;
}

export function sortBookmarksPinnedFirst(items: readonly Bookmark[]): Bookmark[] {
  const pinned: Bookmark[] = [];
  const rest: Bookmark[] = [];
  for (const item of items) {
    if (item.pinned) pinned.push(item);
    else rest.push(item);
  }
  return [...pinned, ...rest];
}

export function filterBookmarks(
  items: readonly Bookmark[],
  query: string,
  group: string | null,
  letter: string | null,
): Bookmark[] {
  const term = query.trim().toLowerCase();
  const tokens = term ? term.split(/\s+/).filter(Boolean) : [];
  return items.filter((item) => {
    if (group && item.group !== group) return false;
    if (letter && getBookmarkLetter(item.title) !== letter) return false;
    if (tokens.length === 0) return true;
    const haystack = `${item.title} ${item.url} ${item.group} ${item.note ?? ""}`.toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

export function getBookmarkGroups(items: readonly Bookmark[]): { group: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item.group, (counts.get(item.group) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([group, count]) => ({ group, count }))
    .sort((a, b) => {
      if (a.group === DEFAULT_BOOKMARK_GROUP) return -1;
      if (b.group === DEFAULT_BOOKMARK_GROUP) return 1;
      return b.count - a.count || a.group.localeCompare(b.group);
    });
}

export function getBookmarkLetters(items: readonly Bookmark[]): string[] {
  const set = new Set<string>();
  for (const item of items) set.add(getBookmarkLetter(item.title));
  return Array.from(set).sort((a, b) => {
    if (a === "#") return 1;
    if (b === "#") return -1;
    return a.localeCompare(b);
  });
}

export function groupBookmarksByFolder(
  items: readonly Bookmark[],
): { group: string; items: Bookmark[] }[] {
  const map = new Map<string, Bookmark[]>();
  for (const item of items) {
    const list = map.get(item.group);
    if (list) list.push(item);
    else map.set(item.group, [item]);
  }
  return Array.from(map.entries())
    .map(([group, groupItems]) => ({
      group,
      items: [...groupItems].sort((a, b) =>
        a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
      ),
    }))
    .sort((a, b) => {
      if (a.group === DEFAULT_BOOKMARK_GROUP) return -1;
      if (b.group === DEFAULT_BOOKMARK_GROUP) return 1;
      return a.group.localeCompare(b.group);
    });
}

export function upsertBookmark(
  items: readonly Bookmark[],
  draft: BookmarkDraft,
  generateId: () => string = () => crypto.randomUUID(),
  now: number = Date.now(),
): { bookmarks: Bookmark[]; error: string | null; saved: Bookmark | null } {
  const url = normalizeBookmarkUrl(draft.url);
  if (!url) {
    return {
      bookmarks: [...items],
      error: "Please enter a valid http:// or https:// website URL.",
      saved: null,
    };
  }
  const key = bookmarkKey(url);
  const existing = draft.id ? items.find((b) => b.id === draft.id) : undefined;
  const duplicate = items.find((b) => b.id !== existing?.id && bookmarkKey(b.url) === key);
  if (duplicate) {
    return {
      bookmarks: [...items],
      error: `This URL is already saved as "${duplicate.title}".`,
      saved: null,
    };
  }
  if (!existing && items.length >= MAX_BOOKMARKS) {
    return {
      bookmarks: [...items],
      error: `You have reached the maximum of ${MAX_BOOKMARKS} bookmarks.`,
      saved: null,
    };
  }
  const title = draft.title?.trim() || deriveBookmarkTitle(url);
  const group = draft.group?.trim() || DEFAULT_BOOKMARK_GROUP;
  const note = draft.note?.trim() || undefined;
  const saved: Bookmark = {
    id: existing?.id ?? generateId(),
    title,
    url,
    group,
    ...(note ? { note } : {}),
    pinned: draft.pinned ?? existing?.pinned ?? false,
    createdAt: existing?.createdAt ?? now,
  };
  if (existing) {
    return {
      bookmarks: items.map((b) => (b.id === existing.id ? saved : b)),
      error: null,
      saved,
    };
  }
  return {
    bookmarks: [saved, ...items],
    error: null,
    saved,
  };
}

export function toggleBookmarkPinned(items: readonly Bookmark[], id: string): Bookmark[] {
  return items.map((b) => (b.id === id ? { ...b, pinned: !b.pinned } : b));
}

export function removeBookmark(items: readonly Bookmark[], id: string): Bookmark[] {
  return items.filter((b) => b.id !== id);
}
