import { parseMdxDocument, renderMarkdown } from "./markdown";
import { stripNoteExtension } from "./noteFormat";

export type NoteExportFormat = "pdf" | "txt" | "docx";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Derives a clean default filename with the requested export extension from a vault note path.
 */
export function suggestNoteExportFileName(notePath: string, format: NoteExportFormat): string {
  const leaf = notePath.split(/[/\\]/).pop() ?? notePath;
  const stem = stripNoteExtension(leaf)
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_")
    .trim();
  const base = stem || "note";
  const ext = `.${format}`;
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

/**
 * Derives a clean default `.pdf` filename from a vault note path.
 */
export function suggestNotePdfFileName(notePath: string): string {
  return suggestNoteExportFileName(notePath, "pdf");
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) =>
      alt.trim() ? `[Image: ${alt.trim()}]` : "[Image]",
    )
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => {
      const cleanLabel = label.trim();
      const cleanUrl = url.trim();
      if (!cleanUrl || cleanLabel === cleanUrl) return cleanLabel || cleanUrl;
      return `${cleanLabel} (${cleanUrl})`;
    })
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) =>
      (alias ?? target).trim(),
    )
    .replace(/`([^`]+)`/g, "$1")
    .replace(/<\/?u>/gi, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/==([^=]+)==/g, "$1")
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?!\*)/g, "$1$2")
    .replace(/<\/?(?:Callout|Note|Tip|Warning|Danger|Info|Details|Badge)\b[^>]*>/gi, "");
}

/**
 * Converts Markdown/MDX note content into clean, readable plain text for `.txt` export.
 */
export function renderNotePlainText(source: string): string {
  const normalized = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const doc = parseMdxDocument(normalized);
  const sections: string[] = [];

  if (doc.frontmatter.length > 0) {
    sections.push(doc.frontmatter.map(({ key, value }) => `${key}: ${value}`).join("\n"));
  }

  const lines = doc.body.split("\n");
  const outLines: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const rawLine of lines) {
    const fenceMatch = rawLine.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      const len = fenceMatch[1].length;
      const rest = fenceMatch[2].trim();
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
        fenceLen = len;
        continue;
      } else if (ch === fenceChar && len >= fenceLen && rest === "") {
        inFence = false;
        continue;
      }
    }

    if (inFence) {
      outLines.push(rawLine);
      continue;
    }

    let line = rawLine;
    // Strip heading markers
    line = line.replace(/^ {0,3}#{1,6}\s+/, "");
    // Strip blockquote prefixes
    line = line.replace(/^ {0,3}(?:>\s?)+/, "");
    // Normalize task checkboxes
    line = line.replace(/^(\s*)[-*+]\s+\[([ xX])\]\s+/, (_m, indent: string, check: string) => {
      return `${indent}[${check.toLowerCase() === "x" ? "x" : " "}] `;
    });
    // Normalize unordered list markers
    line = line.replace(/^(\s*)[*+]\s+/, "$1- ");
    // Strip inline markdown syntax
    line = stripInlineMarkdown(line);
    outLines.push(line.replace(/[ \t]+$/, ""));
  }

  const bodyText = outLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (bodyText) {
    sections.push(bodyText);
  }

  return sections.join("\n\n") + (sections.length > 0 ? "\n" : "");
}

/**
 * Builds a standalone, print-styled HTML document from Markdown/MDX note content
 * suitable for headless WebView2 PDF rendering.
 */
export function buildNotePdfHtml(options: {
  title: string;
  content: string;
  renderBody?: (source: string) => string;
}): string {
  const safeTitle = escapeHtml(options.title.trim() || "Note");
  const bodyHtml = (options.renderBody ?? renderMarkdown)(options.content);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline';" />
  <title>${safeTitle}</title>
  <style>
    @page {
      size: A4;
      margin: 18mm 16mm;
    }

    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #18181b;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans", sans-serif;
      font-size: 13.5px;
      line-height: 1.68;
    }

    .md-prose {
      width: 100%;
      max-width: 100%;
      word-wrap: break-word;
    }

    .md-prose > :first-child {
      margin-top: 0;
    }

    .md-prose h1,
    .md-prose h2,
    .md-prose h3,
    .md-prose h4,
    .md-prose h5,
    .md-prose h6 {
      color: #09090b;
      line-height: 1.3;
      break-after: avoid;
      page-break-after: avoid;
    }

    .md-prose h1 {
      font-size: 1.85em;
      font-weight: 700;
      margin: 0.4em 0 0.6em;
      padding-bottom: 0.25em;
      border-bottom: 1px solid #e4e4e7;
    }

    .md-prose h2 {
      font-size: 1.4em;
      font-weight: 600;
      margin: 1.25em 0 0.5em;
      padding-bottom: 0.2em;
      border-bottom: 1px solid #f4f4f5;
    }

    .md-prose h3 {
      font-size: 1.15em;
      font-weight: 600;
      margin: 1.05em 0 0.4em;
    }

    .md-prose h4,
    .md-prose h5,
    .md-prose h6 {
      font-size: 1em;
      font-weight: 600;
      margin: 0.9em 0 0.35em;
    }

    .md-prose p {
      margin: 0.65em 0;
    }

    .md-prose ul,
    .md-prose ol {
      padding-left: 1.55em;
      margin: 0.6em 0;
    }

    .md-prose li {
      margin: 0.25em 0;
    }

    .md-prose li input[type="checkbox"] {
      margin-right: 6px;
      vertical-align: middle;
    }

    .md-prose code {
      font-family: "Cascadia Code", "JetBrains Mono", Consolas, "Courier New", monospace;
      font-size: 0.87em;
      background: #f4f4f5;
      border: 1px solid #e4e4e7;
      border-radius: 4px;
      padding: 1px 5px;
      overflow-wrap: anywhere;
    }

    .md-prose pre {
      background: #f4f4f5;
      border: 1px solid #e4e4e7;
      border-radius: 6px;
      padding: 11px 14px;
      margin: 0.9em 0;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .md-prose pre code {
      background: transparent;
      border: none;
      padding: 0;
      font-size: 0.86em;
      line-height: 1.55;
    }

    .md-prose blockquote {
      margin: 0.9em 0;
      padding: 6px 14px;
      border-left: 3px solid #2563eb;
      background: #f8fafc;
      color: #3f3f46;
      border-radius: 0 4px 4px 0;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .md-prose blockquote > :first-child {
      margin-top: 0;
    }

    .md-prose blockquote > :last-child {
      margin-bottom: 0;
    }

    .md-prose table {
      width: 100%;
      border-collapse: collapse;
      margin: 0.9em 0;
      font-size: 0.94em;
    }

    .md-prose tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .md-prose th,
    .md-prose td {
      border: 1px solid #d4d4d8;
      padding: 6px 10px;
      text-align: left;
      vertical-align: top;
    }

    .md-prose th {
      background: #f4f4f5;
      font-weight: 600;
      color: #09090b;
    }

    .md-prose hr {
      border: none;
      border-top: 1px solid #d4d4d8;
      margin: 1.4em 0;
    }

    .md-prose img {
      max-width: 100%;
      height: auto;
      border-radius: 4px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .md-prose a {
      color: #2563eb;
      text-decoration: none;
      overflow-wrap: anywhere;
    }

    .md-prose a.wikilink {
      background: #eff6ff;
      color: #1d4ed8;
      padding: 1px 5px;
      border-radius: 4px;
    }

    .md-prose mark {
      background: #fef08a;
      color: #18181b;
      padding: 1px 3px;
      border-radius: 3px;
    }

    .mdx-frontmatter {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-bottom: 1em;
      padding: 10px 12px;
      background: #f8fafc;
      border: 1px solid #e4e4e7;
      border-radius: 6px;
      font-size: 0.9em;
      break-inside: avoid;
    }

    .mdx-fm-row {
      display: flex;
      gap: 10px;
    }

    .mdx-fm-key {
      font-weight: 600;
      color: #52525b;
      min-width: 90px;
    }

    .mdx-fm-val {
      color: #18181b;
    }

    .mdx-imports {
      margin-bottom: 1em;
      padding: 8px 10px;
      background: #f4f4f5;
      border: 1px solid #e4e4e7;
      border-radius: 6px;
      font-size: 0.85em;
      break-inside: avoid;
    }

    .mdx-callout {
      margin: 1em 0;
      padding: 10px 14px;
      border-left: 3px solid #2563eb;
      background: #f8fafc;
      border-radius: 0 6px 6px 0;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .mdx-callout.is-tip {
      border-left-color: #16a34a;
      background: #f0fdf4;
    }

    .mdx-callout.is-warning {
      border-left-color: #d97706;
      background: #fffbeb;
    }

    .mdx-callout.is-danger {
      border-left-color: #dc2626;
      background: #fef2f2;
    }

    .mdx-callout-title {
      font-weight: 600;
      font-size: 0.95em;
      margin-bottom: 4px;
    }

    .mdx-callout-body > :first-child {
      margin-top: 0;
    }

    .mdx-callout-body > :last-child {
      margin-bottom: 0;
    }

    .mdx-badge {
      display: inline-block;
      padding: 1px 7px;
      border-radius: 999px;
      font-size: 0.82em;
      font-weight: 600;
      background: #eff6ff;
      color: #1d4ed8;
      border: 1px solid #bfdbfe;
    }

    .mdx-details {
      margin: 0.9em 0;
      padding: 8px 12px;
      border: 1px solid #e4e4e7;
      border-radius: 6px;
      background: #fafafa;
      break-inside: avoid;
    }

    .mdx-details summary {
      font-weight: 600;
    }

    .mdx-component {
      margin: 0.9em 0;
      border: 1px solid #e4e4e7;
      border-radius: 6px;
      overflow: hidden;
      break-inside: avoid;
    }

    .mdx-component-head {
      padding: 5px 10px;
      background: #f4f4f5;
      font-family: "Cascadia Code", "JetBrains Mono", Consolas, monospace;
      font-size: 0.82em;
      color: #52525b;
      border-bottom: 1px solid #e4e4e7;
    }

    .mdx-component-body {
      padding: 8px 12px;
    }
  </style>
</head>
<body>
  <article class="md-prose">${bodyHtml}</article>
</body>
</html>`;
}
