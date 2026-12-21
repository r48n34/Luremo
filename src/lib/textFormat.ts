export type InlineFormatKind =
  | "bold"
  | "italic"
  | "underline"
  | "strike"
  | "highlight"
  | "code"
  | "wikilink";

export type LineBlockKind = "h1" | "h2" | "h3" | "quote" | "bullet" | "task";

export type TextCaseMode = "upper" | "lower" | "title";

export interface TextEditResult {
  replaceStart: number;
  replaceEnd: number;
  insert: string;
  selectStart: number;
  selectEnd: number;
}

interface Delimiter {
  open: string;
  close: string;
}

export const INLINE_DELIMITERS: Record<InlineFormatKind, Delimiter> = {
  bold: { open: "**", close: "**" },
  italic: { open: "*", close: "*" },
  underline: { open: "<u>", close: "</u>" },
  strike: { open: "~~", close: "~~" },
  highlight: { open: "==", close: "==" },
  code: { open: "`", close: "`" },
  wikilink: { open: "[[", close: "]]" },
};

const PEEL_ORDER: InlineFormatKind[] = [
  "underline",
  "wikilink",
  "highlight",
  "strike",
  "bold",
  "italic",
  "code",
];

function trimSelectionBounds(
  text: string,
  start: number,
  end: number,
): { start: number; end: number } {
  let s = start;
  let e = end;
  while (s < e && (text[s] === " " || text[s] === "\t")) s++;
  while (e > s && (text[e - 1] === " " || text[e - 1] === "\t")) e--;
  return s < e ? { start: s, end: e } : { start, end };
}

interface WrappedSpan {
  kind: InlineFormatKind;
  openStart: number;
  openEnd: number;
  closeStart: number;
  closeEnd: number;
  side: "inner" | "outer";
}

function isSingleStar(text: string, idx: number): boolean {
  if (text[idx] !== "*") return false;
  return text[idx - 1] !== "*" && text[idx + 1] !== "*";
}

function matchesAround(
  text: string,
  innerStart: number,
  innerEnd: number,
  kind: InlineFormatKind,
): { openStart: number; closeEnd: number } | null {
  const { open, close } = INLINE_DELIMITERS[kind];
  const openStart = innerStart - open.length;
  const closeEnd = innerEnd + close.length;
  if (openStart < 0 || closeEnd > text.length) return null;
  if (text.slice(openStart, innerStart) !== open) return null;
  if (text.slice(innerEnd, closeEnd) !== close) return null;

  if (kind === "italic") {
    const prev = text[openStart - 1];
    const next = text[closeEnd];
    const insideFirst = text[innerStart];
    const insideLast = text[innerEnd - 1];
    // Treat single `*...*` or triple `***...***` as italic, but not plain `**...**`.
    const outerIsBold = prev === "*" && next === "*";
    const outerIsDouble = outerIsBold && text[openStart - 2] !== "*" && text[closeEnd + 1] !== "*";
    if (outerIsDouble && insideFirst !== "*" && insideLast !== "*") return null;
    if (outerIsBold && !outerIsDouble) return null;
    if (prev === "*" && next !== "*") return null;
    if (next === "*" && prev !== "*") return null;
  }

  return { openStart, closeEnd };
}

function matchesInside(
  text: string,
  outerStart: number,
  outerEnd: number,
  kind: InlineFormatKind,
): { innerStart: number; innerEnd: number } | null {
  const { open, close } = INLINE_DELIMITERS[kind];
  if (outerEnd - outerStart <= open.length + close.length) return null;
  if (text.slice(outerStart, outerStart + open.length) !== open) return null;
  if (text.slice(outerEnd - close.length, outerEnd) !== close) return null;

  if (kind === "italic") {
    if (!isSingleStar(text, outerStart) || !isSingleStar(text, outerEnd - 1)) {
      const triple =
        text.slice(outerStart, outerStart + 3) === "***" &&
        text.slice(outerEnd - 3, outerEnd) === "***";
      if (!triple) return null;
    }
  }

  return { innerStart: outerStart + open.length, innerEnd: outerEnd - close.length };
}

/**
 * Finds all symmetrical inline formatting wrappers enclosing `[start, end]`,
 * checking both directly inside the selection and directly outside it.
 */
function findWrappedSpans(text: string, rawStart: number, rawEnd: number): WrappedSpan[] {
  const { start, end } = trimSelectionBounds(text, rawStart, rawEnd);
  const found: WrappedSpan[] = [];

  // Peel wrappers surrounding the selection outwards.
  let outStart = start;
  let outEnd = end;
  let progress = true;
  while (progress) {
    progress = false;
    for (const kind of PEEL_ORDER) {
      if (found.some((f) => f.kind === kind)) continue;
      const around = matchesAround(text, outStart, outEnd, kind);
      if (around) {
        found.push({
          kind,
          openStart: around.openStart,
          openEnd: outStart,
          closeStart: outEnd,
          closeEnd: around.closeEnd,
          side: "outer",
        });
        outStart = around.openStart;
        outEnd = around.closeEnd;
        progress = true;
        break;
      }
    }
  }

  // Peel wrappers contained inside the selection inwards.
  let inStart = start;
  let inEnd = end;
  progress = true;
  while (progress) {
    progress = false;
    for (const kind of PEEL_ORDER) {
      if (found.some((f) => f.kind === kind)) continue;
      const inside = matchesInside(text, inStart, inEnd, kind);
      if (inside) {
        found.push({
          kind,
          openStart: inStart,
          openEnd: inside.innerStart,
          closeStart: inside.innerEnd,
          closeEnd: inEnd,
          side: "inner",
        });
        inStart = inside.innerStart;
        inEnd = inside.innerEnd;
        progress = true;
        break;
      }
    }
  }

  return found;
}

export function getActiveInlineFormats(
  text: string,
  start: number,
  end: number,
): Record<InlineFormatKind, boolean> {
  const active: Record<InlineFormatKind, boolean> = {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    highlight: false,
    code: false,
    wikilink: false,
  };
  if (start === end) return active;
  for (const span of findWrappedSpans(text, start, end)) {
    active[span.kind] = true;
  }
  return active;
}

export function applyInlineFormat(
  text: string,
  rawStart: number,
  rawEnd: number,
  kind: InlineFormatKind,
): TextEditResult {
  const { open, close } = INLINE_DELIMITERS[kind];
  const { start, end } = trimSelectionBounds(text, rawStart, rawEnd);

  const existing = findWrappedSpans(text, rawStart, rawEnd).find((s) => s.kind === kind);
  if (existing) {
    const openLen = existing.openEnd - existing.openStart;
    const inner = text.slice(existing.openEnd, existing.closeStart);
    const innerLen = inner.length;
    // Preserve the user's original inner selection when removing an outer wrapper.
    const nextStart =
      existing.side === "outer"
        ? Math.max(existing.openStart, Math.min(existing.openStart + innerLen, start - openLen))
        : existing.openStart;
    const nextEnd =
      existing.side === "outer"
        ? Math.max(nextStart, Math.min(existing.openStart + innerLen, end - openLen))
        : existing.openStart + innerLen;
    return {
      replaceStart: existing.openStart,
      replaceEnd: existing.closeEnd,
      insert: inner,
      selectStart: nextStart,
      selectEnd: nextEnd,
    };
  }

  const selected = text.slice(start, end);
  return {
    replaceStart: start,
    replaceEnd: end,
    insert: open + selected + close,
    selectStart: start + open.length,
    selectEnd: start + open.length + selected.length,
  };
}

export function clearInlineFormatting(
  text: string,
  rawStart: number,
  rawEnd: number,
): TextEditResult {
  if (rawStart === rawEnd) {
    return {
      replaceStart: rawStart,
      replaceEnd: rawEnd,
      insert: "",
      selectStart: rawStart,
      selectEnd: rawEnd,
    };
  }
  const { start, end } = trimSelectionBounds(text, rawStart, rawEnd);
  const spans = findWrappedSpans(text, rawStart, rawEnd);

  let replaceStart = start;
  let replaceEnd = end;
  for (const span of spans) {
    if (span.openStart < replaceStart) replaceStart = span.openStart;
    if (span.closeEnd > replaceEnd) replaceEnd = span.closeEnd;
  }

  let cleaned = text.slice(replaceStart, replaceEnd);
  // Strip symmetric wrapping markers cleanly, repeating for nested wrappers.
  let prev: string;
  do {
    prev = cleaned;
    cleaned = cleaned
      .replace(/<u>([\s\S]*?)<\/u>/gi, "$1")
      .replace(/\*\*([\s\S]+?)\*\*/g, "$1")
      .replace(/__([\s\S]+?)__/g, "$1")
      .replace(/~~([\s\S]+?)~~/g, "$1")
      .replace(/==([\s\S]+?)==/g, "$1")
      .replace(/`([^`\n]+)`/g, "$1")
      .replace(/\[\[([^\]|\n]+)\|([^\]\n]+)\]\]/g, "$2")
      .replace(/\[\[([^\]\n]+)\]\]/g, "$1")
      .replace(/(^|[^*])\*([^*\s][^*\n]*?|[^*\s])\*(?!\*)/g, "$1$2");
  } while (cleaned !== prev);

  return {
    replaceStart,
    replaceEnd,
    insert: cleaned,
    selectStart: replaceStart,
    selectEnd: replaceStart + cleaned.length,
  };
}

const LINE_PREFIX_MAP: Record<LineBlockKind, string> = {
  h1: "# ",
  h2: "## ",
  h3: "### ",
  quote: "> ",
  bullet: "- ",
  task: "- [ ] ",
};

const HEADING_RE = /^(\s*)#{1,6}[ \t]+/;
const QUOTE_RE = /^(\s*)>[ \t]?/;
const TASK_RE = /^(\s*)[-*+][ \t]+\[[ xX]\]([ \t]+|$)/;
const BULLET_RE = /^(\s*)[-*+][ \t]+/;

export function applyLineBlock(
  text: string,
  start: number,
  end: number,
  kind: LineBlockKind,
): TextEditResult {
  const lineStart = start <= 0 ? 0 : text.lastIndexOf("\n", start - 1) + 1;
  // If selection ends right at column 0 of the next line, exclude that trailing line.
  const effectiveEnd = end > start && text[end - 1] === "\n" ? end - 1 : end;
  const nextNewline = text.indexOf("\n", effectiveEnd);
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;

  const block = text.slice(lineStart, lineEnd);
  const lines = block.split("\n");
  const prefix = LINE_PREFIX_MAP[kind];

  const isHeading = kind === "h1" || kind === "h2" || kind === "h3";
  const allMatch = lines.every((line) => {
    if (!line.trim()) return true;
    const trimmedStart = line.trimStart();
    if (isHeading) return trimmedStart.startsWith(prefix);
    if (kind === "quote") return QUOTE_RE.test(line);
    if (kind === "task") return TASK_RE.test(line);
    return BULLET_RE.test(line) && !TASK_RE.test(line);
  });

  const nonEmptyCount = lines.filter((l) => l.trim().length > 0).length;
  const shouldRemove = nonEmptyCount > 0 && allMatch;

  const updated = lines.map((line) => {
    if (!line.trim()) return line;
    if (isHeading) {
      const m = HEADING_RE.exec(line);
      if (shouldRemove) return m ? m[1] + line.slice(m[0].length) : line;
      return m ? m[1] + prefix + line.slice(m[0].length) : prefix + line;
    }
    if (kind === "quote") {
      const m = QUOTE_RE.exec(line);
      if (shouldRemove) return m ? m[1] + line.slice(m[0].length) : line;
      return m ? line : prefix + line;
    }
    if (kind === "task") {
      const tm = TASK_RE.exec(line);
      if (shouldRemove) return tm ? tm[1] + line.slice(tm[0].length) : line;
      if (tm) return line;
      const bm = BULLET_RE.exec(line);
      return bm ? bm[1] + prefix + line.slice(bm[0].length) : prefix + line;
    }
    // bullet
    const tm = TASK_RE.exec(line);
    const bm = BULLET_RE.exec(line);
    if (shouldRemove) return bm ? bm[1] + line.slice(bm[0].length) : line;
    if (tm) return tm[1] + prefix + line.slice(tm[0].length);
    return bm ? line : prefix + line;
  });

  const insert = updated.join("\n");
  return {
    replaceStart: lineStart,
    replaceEnd: lineEnd,
    insert,
    selectStart: lineStart,
    selectEnd: lineStart + insert.length,
  };
}

export function applyLinkFormat(
  text: string,
  rawStart: number,
  rawEnd: number,
): TextEditResult {
  const { start, end } = trimSelectionBounds(text, rawStart, rawEnd);
  const selected = text.slice(start, end);
  const placeholder = "https://";
  const insert = `[${selected}](${placeholder})`;
  const urlStart = start + 1 + selected.length + 2;
  return {
    replaceStart: start,
    replaceEnd: end,
    insert,
    selectStart: urlStart,
    selectEnd: urlStart + placeholder.length,
  };
}

export function applyCodeBlockFormat(
  text: string,
  rawStart: number,
  rawEnd: number,
): TextEditResult {
  const { start, end } = trimSelectionBounds(text, rawStart, rawEnd);
  const selected = text.slice(start, end);
  const fenceOpen = "```\n";
  const fenceClose = "\n```";

  // Toggle off if selection is already fenced (supports optional language tag and CRLF).
  const openBefore = /```[^\r\n]*\r?\n$/.exec(text.slice(0, start));
  const closeAfter = /^\r?\n```/.exec(text.slice(end));
  if (openBefore && closeAfter) {
    const replaceStart = start - openBefore[0].length;
    const replaceEnd = end + closeAfter[0].length;
    return {
      replaceStart,
      replaceEnd,
      insert: selected,
      selectStart: replaceStart,
      selectEnd: replaceStart + selected.length,
    };
  }
  const innerMatch = /^```[^\r\n]*\r?\n([\s\S]*?)\r?\n```$/.exec(selected);
  if (innerMatch) {
    const inner = innerMatch[1];
    return {
      replaceStart: start,
      replaceEnd: end,
      insert: inner,
      selectStart: start,
      selectEnd: start + inner.length,
    };
  }

  return {
    replaceStart: start,
    replaceEnd: end,
    insert: fenceOpen + selected + fenceClose,
    selectStart: start + fenceOpen.length,
    selectEnd: start + fenceOpen.length + selected.length,
  };
}

export function transformTextCase(
  text: string,
  start: number,
  end: number,
  mode: TextCaseMode,
): TextEditResult {
  const selected = text.slice(start, end);
  let insert: string;
  if (mode === "upper") {
    insert = selected.toUpperCase();
  } else if (mode === "lower") {
    insert = selected.toLowerCase();
  } else {
    insert = selected
      .toLowerCase()
      .replace(/(^|[\s\-_/(\[])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
  }
  return {
    replaceStart: start,
    replaceEnd: end,
    insert,
    selectStart: start,
    selectEnd: start + insert.length,
  };
}

export function computeContextMenuPosition(
  anchorX: number,
  anchorY: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
): { left: number; top: number } {
  let left = anchorX;
  let top = anchorY;

  if (left + menuWidth + margin > viewportWidth) {
    left = Math.max(margin, viewportWidth - menuWidth - margin);
  }
  if (top + menuHeight + margin > viewportHeight) {
    top = Math.max(margin, anchorY - menuHeight - 6);
    if (top + menuHeight + margin > viewportHeight) {
      top = Math.max(margin, viewportHeight - menuHeight - margin);
    }
  }
  return {
    left: Math.max(margin, Math.round(left)),
    top: Math.max(margin, Math.round(top)),
  };
}
