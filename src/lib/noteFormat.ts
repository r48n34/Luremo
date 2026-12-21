export type NoteExtension = "md" | "mdx";

const NOTE_EXT_RE = /\.mdx?$/i;

export function hasNoteExtension(path: string): boolean {
  return NOTE_EXT_RE.test(path.trim());
}

export function isMdxPath(path: string): boolean {
  return /\.mdx$/i.test(path.trim());
}

export function getNoteExtension(path: string): NoteExtension {
  return isMdxPath(path) ? "mdx" : "md";
}

export function stripNoteExtension(path: string): string {
  return path.trim().replace(NOTE_EXT_RE, "");
}

export function ensureNoteExtension(path: string, fallback: NoteExtension = "md"): string {
  const trimmed = path.trim();
  if (!trimmed || hasNoteExtension(trimmed)) return trimmed;
  return `${trimmed}.${fallback}`;
}
