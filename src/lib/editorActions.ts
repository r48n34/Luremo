import { literalPattern } from "./search";
import { formatJson } from "./devUtils";
import { findTerminalFileLinks, normalizeRelativeLinkPath } from "./terminalLinks";

export function editorPath(root: string, path: string) {
  const clean = path.replace(/\\/g, "/");
  return root ? (normalizeRelativeLinkPath(root, clean) ?? clean) : clean;
}

export function fileKey(path: string, root = "") {
  return /^[a-z]:/i.test(root) || /^[a-z]:/i.test(path) ? path.toLowerCase() : path;
}
export function sameFile(a: string, b: string, root = "") {
  return fileKey(a, root) === fileKey(b, root);
}

export function quickLocation(query: string, root: string) {
  const value = query.trim();
  const link = findTerminalFileLinks(value).find((item) => item.raw === value);
  const suffix = /^(.+?):(\d+)(?::(\d+))?$/.exec(value);
  const path = link?.path ?? suffix?.[1] ?? value;
  return {
    path: editorPath(root, path),
    line: link?.line ?? (suffix ? Number(suffix[2]) : undefined),
    col: link?.col ?? (suffix?.[3] ? Number(suffix[3]) : undefined),
  };
}

export function rememberFile(list: string[], path: string, root = "") {
  return [path, ...list.filter((item) => !sameFile(item, path, root))].slice(0, 30);
}

// JSON.parse can round integers, drop duplicate keys and reorder properties.
// Only use its pretty output when every non-whitespace token is unchanged.
export function formatEditorJson(input: string) {
  const result = formatJson(input);
  if (!result.ok) return result;
  const tokens = (s: string) =>
    s.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (part) => (part.startsWith('"') ? part : ""));
  if (tokens(input) !== tokens(result.value))
    return {
      ok: false as const,
      error: "Formatting would change JSON tokens. Original text kept.",
    };
  return { ok: true as const, value: result.value + (input.endsWith("\n") ? "\n" : "") };
}

export function fileText(content: string) {
  const bom = content.startsWith("\uFEFF") ? "\uFEFF" : "";
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  return { bom, eol, text: content.slice(bom.length).replace(/\r\n/g, "\n") };
}

// Project search reports Unicode character columns relative to the trimmed snippet.
// CodeMirror uses UTF-16 offsets in the full line.
export function snippetOffset(text: string, column: number) {
  let offset = text.length - text.trimStart().length;
  for (let i = 1; i < column && offset < text.length; i++)
    offset += text.codePointAt(offset)! > 0xffff ? 2 : 1;
  return offset;
}

// A common query can match millions of times. Store only UTF-16 offsets.
export function matchOffsets(text: string, query: string) {
  if (!query) return new Uint32Array();
  const pattern = literalPattern(query, false);
  let offsets = new Uint32Array(128);
  let count = 0;
  while (pattern.test(text)) {
    if (count === offsets.length) {
      const expanded = new Uint32Array(count * 2);
      expanded.set(offsets);
      offsets = expanded;
    }
    offsets[count++] = pattern.lastIndex - query.length;
  }
  return offsets.subarray(0, count);
}

export function replaceAllLiteral(text: string, query: string, replacement: string, count: number) {
  if (!query || !count) return text;
  // Check the minimum size before allocating a potentially huge expanded string.
  const limit = 4 * 1024 * 1024;
  const error = "Replace All would exceed the editor’s 4 MiB limit.";
  if (text.length + count * (replacement.length - query.length) > Math.max(text.length, limit))
    throw new Error(error);
  const result = text.replace(literalPattern(query, false), replacement.replaceAll("$", "$$$$"));
  if (result.length > limit / 3) {
    const encoder = new TextEncoder();
    const size = encoder.encode(result).length;
    if (size > limit && size > encoder.encode(text).length) throw new Error(error);
  }
  return result;
}

export function scratchLanguage(text: string) {
  if (/^\s*[[{]/.test(text)) return "json";
  if (/^\s*(?:def |from \S+ import |print\()/.test(text)) return "py";
  if (/^\s*</.test(text)) return "html";
  return "ts";
}
