import DOMPurify from "dompurify";
import { marked } from "marked";

marked.setOptions({
  gfm: true,
  breaks: true,
});

/**
 * Renders Obsidian-compatible Markdown (including [[WikiLinks]]) into sanitized HTML.
 */
export function renderMarkdown(source: string): string {
  // Replace [[Note Name]] or [[path/Note|Alias]] outside fenced code blocks
  const withWikilinks = replaceWikilinks(source);
  const rawHtml = marked.parse(withWikilinks, { async: false }) as string;

  return DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ["data-wikilink", "target", "rel"],
  });
}

function replaceWikilinks(md: string): string {
  const lines = md.split("\n");
  let inFence = false;
  return lines
    .map((line) => {
      if (line.trim().startsWith("```")) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return line.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => {
        const cleanTarget = target.trim();
        const label = (alias ?? cleanTarget).trim();
        const escapedTarget = escapeAttr(cleanTarget);
        const escapedLabel = escapeHtml(label);
        return `<a href="#wikilink" class="wikilink" data-wikilink="${escapedTarget}">${escapedLabel}</a>`;
      });
    })
    .join("\n");
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function countWords(text: string): { words: number; lines: number; chars: number } {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const lines = text ? text.split(/\r?\n/).length : 0;
  return { words, lines, chars: text.length };
}
