import type { IBufferLine, ILink, Terminal } from "@xterm/xterm";
import { api } from "./tauri";
import { findTerminalFileLinks, normalizeRelativeLinkPath } from "./terminalLinks";
import { findTerminalUrls, isTerminalLinkClick } from "./workbench";

interface WrappedRowSlice {
  y: number;
  charStart: number;
  charEnd: number;
  line: IBufferLine;
}

function offsetToBufferPos(
  rows: WrappedRowSlice[],
  charOffset: number,
  isEnd: boolean,
): { x: number; y: number } {
  const target = isEnd ? Math.max(0, charOffset - 1) : charOffset;
  const entry =
    rows.find((r) => target >= r.charStart && target < r.charEnd) ?? rows[rows.length - 1];
  const localIndex = Math.max(0, target - entry.charStart);
  let consumed = 0;
  for (let col = 0; col < entry.line.length; col += 1) {
    const cell = entry.line.getCell(col);
    const width = cell?.getWidth() ?? 1;
    if (width === 0) continue;
    const chars = cell?.getChars() || " ";
    const nextConsumed = consumed + chars.length;
    if (localIndex < nextConsumed) {
      return { x: col + (isEnd ? width : 1), y: entry.y };
    }
    consumed = nextConsumed;
  }
  return { x: localIndex + 1, y: entry.y };
}

function readWrappedLine(term: Terminal, bufferLineNumber: number) {
  const buffer = term.buffer.active;
  const lineIndex = bufferLineNumber - 1;
  // Skip enormous wrapped log entries instead of rescanning the scrollback on hover.
  const maxRows = Math.ceil(16384 / term.cols);
  if (!buffer.getLine(lineIndex)) return null;
  let startLine = lineIndex;
  while (startLine > 0 && buffer.getLine(startLine)?.isWrapped) {
    if (lineIndex - startLine >= maxRows) return null;
    startLine -= 1;
  }
  let endLine = lineIndex;
  while (endLine + 1 < buffer.length && buffer.getLine(endLine + 1)?.isWrapped) {
    if (endLine - startLine >= maxRows) return null;
    endLine += 1;
  }
  const parts: string[] = [];
  const rows: WrappedRowSlice[] = [];
  let offset = 0;
  for (let i = startLine; i <= endLine; i += 1) {
    const row = buffer.getLine(i);
    if (!row) continue;
    const text = row.translateToString(i === endLine);
    parts.push(text);
    rows.push({ y: i + 1, charStart: offset, charEnd: offset + text.length, line: row });
    offset += text.length;
  }
  return { text: parts.join(""), rows };
}

export function openTerminalUrl(event: MouseEvent, url: string) {
  if (!isTerminalLinkClick(event)) return;
  event.preventDefault();
  event.stopPropagation();
  void api.openExternalUrl(url).catch(() => undefined);
}

export function registerTerminalLinks(
  term: Terminal,
  root: string,
  cwd: string,
  openFile: (path: string, line: number, col?: number) => void,
  hints?: {
    hover: (event: MouseEvent, link: ILink, location?: string) => void;
    leave: () => void;
  },
) {
  return term.registerLinkProvider({
    provideLinks(line, callback) {
      const wrapped = readWrappedLine(term, line);
      if (!wrapped) return callback(undefined);

      const links: ILink[] = [];
      const add = (
        start: number,
        end: number,
        text: string,
        activate: ILink["activate"],
        location?: string,
      ) => {
        const link: ILink = {
          range: {
            start: offsetToBufferPos(wrapped.rows, start, false),
            end: offsetToBufferPos(wrapped.rows, end, true),
          },
          text,
          decorations: { pointerCursor: !hints, underline: true },
          activate,
          hover: (event) => hints?.hover(event, link, location),
          leave: hints?.leave,
        };
        links.push(link);
      };
      for (const match of findTerminalUrls(wrapped.text)) {
        add(match.start, match.end, match.url, openTerminalUrl);
      }
      if (root) {
        for (const match of findTerminalFileLinks(wrapped.text)) {
          const path = normalizeRelativeLinkPath(root, match.path, cwd);
          if (!path) continue;
          add(
            match.start,
            match.end,
            match.raw,
            (event) => {
              if (!isTerminalLinkClick(event)) return;
              event.preventDefault();
              event.stopPropagation();
              openFile(path, match.line, match.col);
            },
            `${path}:${match.line}`,
          );
        }
      }
      callback(links.length ? links : undefined);
    },
  });
}
