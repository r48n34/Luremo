export interface TerminalFileLink {
  raw: string;
  path: string;
  line: number;
  col?: number;
  start: number;
  end: number;
}

const HTTP_URL_RE = /https?:\/\/[^\s"'<>]+/gi;

// Matches:
//  - C:\foo\bar.ts:42:10 or D:/foo/bar.rs:12
//  - ./src/App.tsx:42:10, ../pkg/a.go:5, src/App.tsx:42:10, src-tauri/src/lib.rs:215:5
//  - /abs/path/file.py:88
//  - file.ts(42,10) (TypeScript/MSBuild style)
const FILE_LINE_RE =
  /(?<![A-Za-z0-9_:/\\])((?:[A-Za-z]:[\\/]|[./\\]{0,2})(?:[\w.@+-]+[\\/])*[\w.@+-]+\.[A-Za-z0-9]{1,10})(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\))/g;

// Matches Python tracebacks: File "src/app.py", line 42
const PY_TRACE_RE = /File\s+"([^"\r\n]+\.[A-Za-z0-9]{1,10})",\s+line\s+(\d+)/g;

function overlapsAny(start: number, end: number, spans: { start: number; end: number }[]): boolean {
  return spans.some((s) => start < s.end && end > s.start);
}

function isLikelyFalsePositive(rawPath: string): boolean {
  const lower = rawPath.toLowerCase();
  if (
    lower.startsWith("http:") ||
    lower.startsWith("https:") ||
    lower.startsWith("ws:") ||
    lower.startsWith("wss:")
  ) {
    return true;
  }
  // Ignore pure numeric dotted tokens like "12.34:56" or "1.0.2:8080"
  if (/^\d+(?:\.\d+)+$/.test(rawPath)) {
    return true;
  }
  // Ignore bare domain:port like "localhost:5173" or "127.0.0.1:3000"
  if (/^(?:localhost|[\d.]+)$/.test(lower)) {
    return true;
  }
  // Ignore common TLD:port matches without directory separators (e.g. "example.com:443")
  if (!rawPath.includes("/") && !rawPath.includes("\\")) {
    const ext = rawPath.split(".").pop()?.toLowerCase() ?? "";
    if (
      ["com", "org", "net", "io", "dev", "app", "local", "internal", "exe", "dll"].includes(ext)
    ) {
      return true;
    }
  }
  return false;
}

export function findTerminalFileLinks(text: string): TerminalFileLink[] {
  if (!text.includes(":") && !text.includes("(") && !text.includes("File")) return [];

  const blocked: { start: number; end: number }[] = [];
  for (const m of text.matchAll(HTTP_URL_RE)) {
    if (m.index !== undefined) {
      blocked.push({ start: m.index, end: m.index + m[0].length });
    }
  }

  const results: TerminalFileLink[] = [];

  for (const m of text.matchAll(PY_TRACE_RE)) {
    if (m.index === undefined) continue;
    const raw = m[0];
    const start = m.index;
    const end = start + raw.length;
    if (overlapsAny(start, end, blocked)) continue;
    const filePath = m[1].trim();
    const line = Number.parseInt(m[2], 10);
    if (!Number.isFinite(line) || line < 1) continue;
    results.push({ raw, path: filePath, line, start, end });
    blocked.push({ start, end });
  }

  for (const m of text.matchAll(FILE_LINE_RE)) {
    if (m.index === undefined) continue;
    const raw = m[0];
    const start = m.index;
    const end = start + raw.length;
    if (overlapsAny(start, end, blocked)) continue;
    const filePath = m[1].trim();
    if (isLikelyFalsePositive(filePath)) continue;
    const lineStr = m[2] ?? m[4];
    const colStr = m[3] ?? m[5];
    const line = Number.parseInt(lineStr, 10);
    const col = colStr ? Number.parseInt(colStr, 10) : undefined;
    if (!Number.isFinite(line) || line < 1) continue;
    results.push({
      raw,
      path: filePath,
      line,
      ...(col && Number.isFinite(col) && col > 0 ? { col } : {}),
      start,
      end,
    });
  }

  results.sort((a, b) => a.start - b.start);
  return results;
}

export function normalizeRelativeLinkPath(
  root: string,
  linkPath: string,
  cwd = root,
): string | null {
  const base = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const link = linkPath.trim().replace(/\\/g, "/");
  if (!root.trim() || !link || link.includes("\0")) return null;

  const absolute = /^(?:[a-z]:)?\//i.test(link);
  const full = absolute ? link : cwd.replace(/\\/g, "/").replace(/\/+$/, "") + "/" + link;
  const prefix = base + "/";
  const windows = /^[a-z]:/i.test(base) || base.startsWith("//");
  const contained = windows
    ? full.toLowerCase().startsWith(prefix.toLowerCase())
    : full.startsWith(prefix);
  if (!contained) return null;

  const parts = full
    .slice(prefix.length)
    .split("/")
    .filter((part) => part && part !== ".");
  if (!parts.length || parts.some((part) => part === ".." || part.includes(":"))) return null;
  return parts.join("/");
}

export function isTerminalCopyShortcut(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "key" | "isComposing">,
): boolean {
  if (e.altKey || e.isComposing || e.key.toLowerCase() !== "c") return false;
  return (e.ctrlKey && e.shiftKey && !e.metaKey) || (e.metaKey && !e.ctrlKey && !e.shiftKey);
}

export function isTerminalPasteShortcut(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "key" | "isComposing">,
): boolean {
  if (e.altKey || e.isComposing || e.key.toLowerCase() !== "v") return false;
  return (e.ctrlKey && !e.metaKey) || (e.metaKey && !e.ctrlKey && !e.shiftKey);
}

export function isTerminalInterruptShortcut(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "key" | "code">,
): boolean {
  if (!e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  return e.key.toLowerCase() === "c" || e.code === "KeyC";
}

export interface TerminalUrlMatch {
  url: string;
  start: number;
  end: number;
}

const TERMINAL_URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

function trimTrailingUrlPunctuation(raw: string): string {
  let end = raw.length;
  const excess: Record<string, number> = {};
  while (end > 0) {
    const ch = raw[end - 1];
    if (".,;:!?'\"".includes(ch)) {
      end -= 1;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      if (excess[ch] === undefined) {
        const open = ch === ")" ? "(" : ch === "]" ? "[" : "{";
        excess[ch] = 0;
        for (let i = 0; i < end; i++) {
          if (raw[i] === ch) excess[ch]++;
          else if (raw[i] === open) excess[ch]--;
        }
      }
      if (excess[ch] > 0) {
        excess[ch]--;
        end -= 1;
        continue;
      }
    }
    break;
  }
  return raw.slice(0, end);
}

export function findTerminalUrls(text: string): TerminalUrlMatch[] {
  const matches: TerminalUrlMatch[] = [];
  TERMINAL_URL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TERMINAL_URL_RE.exec(text)) !== null) {
    const url = trimTrailingUrlPunctuation(m[0]);
    if (!url) continue;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      if (!parsed.hostname) continue;
    } catch {
      continue;
    }
    matches.push({ url, start: m.index, end: m.index + url.length });
  }
  return matches;
}

export function isTerminalLinkClick(
  e: Pick<MouseEvent, "button" | "ctrlKey" | "metaKey">,
): boolean {
  return e.button === 0 && (e.ctrlKey || e.metaKey);
}
