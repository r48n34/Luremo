import DOMPurify from "dompurify";
import { marked } from "marked";

marked.setOptions({
  gfm: true,
  breaks: true,
});

let sanitizeHooksInstalled = false;
function ensureSanitizeHooks() {
  if (sanitizeHooksInstalled) return;
  sanitizeHooksInstalled = true;

  DOMPurify.addHook("uponSanitizeElement", (node, data) => {
    if (data.tagName === "input") {
      const el = node as Element;
      const type = el.getAttribute("type")?.toLowerCase();
      if (type !== "checkbox") {
        el.parentNode?.removeChild(el);
      } else {
        el.setAttribute("disabled", "");
      }
    }
  });

  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") {
      const target = node.getAttribute("target");
      if (target) {
        if (target === "_blank") {
          node.setAttribute("rel", "noopener noreferrer");
        } else {
          node.removeAttribute("target");
        }
      }
    }
  });
}

function isOpenFenceLine(line: string): { char: string; len: number; rest: string } | null {
  const m = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
  if (!m) return null;
  return { char: m[1][0], len: m[1].length, rest: m[2] };
}

export interface FrontmatterEntry {
  key: string;
  value: string;
}

export interface ParsedMdxDocument {
  frontmatter: FrontmatterEntry[];
  imports: string[];
  body: string;
}

/**
 * Extracts optional YAML frontmatter and top-level MDX import/export lines
 * without executing any JavaScript code.
 */
export function parseMdxDocument(source: string): ParsedMdxDocument {
  const frontmatter: FrontmatterEntry[] = [];
  const imports: string[] = [];
  let rest = source;

  // Extract YAML frontmatter only when starting at line 1
  const fmMatch = rest.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (fmMatch) {
    for (const rawLine of fmMatch[1].split(/\r?\n/)) {
      const idx = rawLine.indexOf(":");
      if (idx > 0) {
        const key = rawLine.slice(0, idx).trim();
        const value = rawLine.slice(idx + 1).trim();
        if (key) frontmatter.push({ key, value });
      }
    }
    rest = rest.slice(fmMatch[0].length);
  }

  // Extract top-level MDX import/export declarations outside code fences
  const lines = rest.split("\n");
  const bodyLines: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  for (const line of lines) {
    const fence = isOpenFenceLine(line);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceChar = fence.char;
        fenceLen = fence.len;
      } else if (fence.char === fenceChar && fence.len >= fenceLen && fence.rest.trim() === "") {
        inFence = false;
      }
      bodyLines.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (
      !inFence &&
      /^(?:import\s+.+\s+from\s+["'][^"']+["'];?|export\s+(?:const|let|var|default)\s+.+)$/.test(
        trimmed,
      )
    ) {
      imports.push(trimmed);
      continue;
    }
    bodyLines.push(line);
  }

  return {
    frontmatter,
    imports,
    body: bodyLines.join("\n"),
  };
}

/**
 * Renders Obsidian-compatible Markdown (.md) and safe MDX (.mdx) into sanitized HTML.
 * Never evaluates arbitrary JavaScript or JSX expressions inside the desktop webview.
 */
export function renderMarkdown(source: string): string {
  const doc = parseMdxDocument(source);
  const parts: string[] = [];

  if (doc.frontmatter.length > 0) {
    const rows = doc.frontmatter
      .map(
        ({ key, value }) =>
          `<div class="mdx-fm-row"><span class="mdx-fm-key">${escapeHtml(key)}</span><span class="mdx-fm-val">${escapeHtml(value)}</span></div>`,
      )
      .join("");
    parts.push(`<div class="mdx-frontmatter" data-mdx-frontmatter="true">${rows}</div>`);
  }

  if (doc.imports.length > 0) {
    const items = doc.imports
      .map((stmt) => `<div class="mdx-import-line"><code>${escapeHtml(stmt)}</code></div>`)
      .join("");
    parts.push(`<div class="mdx-imports" data-mdx-imports="true">${items}</div>`);
  }

  ensureSanitizeHooks();
  const tokenPrefix = `RBOXMDX${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
  const blocks: { token: string; html: string }[] = [];
  const inlines: { token: string; html: string }[] = [];

  const withPlaceholders = transformMdxBlocks(doc.body, tokenPrefix, blocks, inlines);
  const enhanced = enhanceInline(withPlaceholders);
  let bodyHtml = marked.parse(enhanced, { async: false }) as string;

  for (const { token, html } of blocks) {
    bodyHtml = bodyHtml.replace(new RegExp(`<p>\\s*${token}\\s*</p>`, "g"), () => html);
    bodyHtml = bodyHtml.replaceAll(token, () => html);
  }
  for (const { token, html } of inlines) {
    bodyHtml = bodyHtml.replaceAll(token, () => html);
  }
  parts.push(bodyHtml);

  return DOMPurify.sanitize(parts.join("\n"), {
    ADD_TAGS: ["details", "summary", "mark"],
    ADD_ATTR: [
      "data-wikilink",
      "data-mdx-frontmatter",
      "data-mdx-imports",
      "data-mdx-component",
      "open",
      "target",
      "rel",
    ],
    FORBID_TAGS: ["style", "form", "button", "textarea", "select", "dialog", "svg", "math"],
    FORBID_ATTR: ["style"],
  });
}

function parseProps(attrText: string): Record<string, string> {
  const props: Record<string, string> = {};
  const attrRe = /([a-zA-Z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]*)\})/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(attrText)) !== null) {
    props[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return props;
}

const CALLOUT_TAGS = new Set(["callout", "note", "tip", "warning", "danger", "info"]);

function renderInnerMd(raw: string): string {
  return marked.parse(enhanceInline(raw.trim()), { async: false }) as string;
}

function transformMdxBlocks(
  md: string,
  tokenPrefix: string,
  blocks: { token: string; html: string }[],
  inlines: { token: string; html: string }[],
): string {
  const pushBlock = (html: string) => {
    const token = `${tokenPrefix}BLOCK${blocks.length}END`;
    blocks.push({ token, html });
    return `\n\n${token}\n\n`;
  };
  const pushInline = (html: string) => {
    const token = `${tokenPrefix}INLINE${inlines.length}END`;
    inlines.push({ token, html });
    return token;
  };

  // Handle paired JSX-style components outside fenced code blocks
  const segments = splitByCodeFences(md);
  return segments
    .map(({ isCode, text }) => {
      if (isCode) return text;

      // Paired components: <Callout type="tip" title="Note">...</Callout>
      let out = text.replace(
        /<([A-Z][A-Za-z0-9]*)(\s[^>]*)?>([\s\S]*?)<\/\1>/g,
        (_m, tag: string, rawAttrs = "", inner: string) => {
          const lower = tag.toLowerCase();
          const props = parseProps(rawAttrs);

          if (CALLOUT_TAGS.has(lower)) {
            const rawKind = (props.type || (lower === "callout" ? "info" : lower)).toLowerCase();
            const kind =
              rawKind === "tip" || rawKind === "warning" || rawKind === "danger" ? rawKind : "info";
            const title = props.title || tag;
            return pushBlock(
              `<aside class="mdx-callout is-${kind}" data-mdx-component="${escapeAttr(tag)}"><div class="mdx-callout-title">${escapeHtml(title)}</div><div class="mdx-callout-body">${renderInnerMd(inner)}</div></aside>`,
            );
          }

          if (lower === "details") {
            const title = props.title || "Details";
            const isOpen =
              /(?:^|\s)open(?:\s*=\s*(?:\{\s*true\s*\}|"true"|'true'|""|''))?(?=\s|$)/i.test(
                rawAttrs,
              );
            const openAttr = isOpen ? " open" : "";
            return pushBlock(
              `<details class="mdx-details" data-mdx-component="Details"${openAttr}><summary>${escapeHtml(title)}</summary><div class="mdx-details-body">${renderInnerMd(inner)}</div></details>`,
            );
          }

          if (lower === "badge") {
            return pushInline(
              `<span class="mdx-badge" data-mdx-component="Badge">${escapeHtml(inner.trim())}</span>`,
            );
          }

          const propSummary = Object.entries(props)
            .map(([k, v]) => `${k}="${v}"`)
            .join(" ");
          const label = propSummary ? `<${tag} ${propSummary}>` : `<${tag}>`;
          return pushBlock(
            `<div class="mdx-component" data-mdx-component="${escapeAttr(tag)}"><div class="mdx-component-head">${escapeHtml(label)}</div><div class="mdx-component-body">${renderInnerMd(inner)}</div></div>`,
          );
        },
      );

      // Self-closing JSX components: <Chart data={...} />
      out = out.replace(/<([A-Z][A-Za-z0-9]*)(\s[^>]*)?\/>/g, (_m, tag: string, rawAttrs = "") => {
        const display = `<${tag}${rawAttrs.trimEnd()} />`;
        return pushInline(
          `<code class="mdx-self-closing" data-mdx-component="${escapeAttr(tag)}">${escapeHtml(display)}</code>`,
        );
      });

      return out;
    })
    .join("");
}

function splitByCodeFences(md: string): { isCode: boolean; text: string }[] {
  const lines = md.split("\n");
  const segments: { isCode: boolean; text: string }[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let buf: string[] = [];

  const flush = (isCode: boolean) => {
    if (buf.length > 0) {
      segments.push({ isCode, text: buf.join("\n") + "\n" });
      buf = [];
    }
  };

  for (const line of lines) {
    const fence = isOpenFenceLine(line);
    if (fence) {
      if (!inFence) {
        flush(false);
        inFence = true;
        fenceChar = fence.char;
        fenceLen = fence.len;
        buf.push(line);
      } else if (fence.char === fenceChar && fence.len >= fenceLen && fence.rest.trim() === "") {
        buf.push(line);
        flush(true);
        inFence = false;
      } else {
        buf.push(line);
      }
    } else {
      buf.push(line);
    }
  }
  if (buf.length > 0) {
    segments.push({ isCode: inFence, text: buf.join("\n") });
  }
  return segments;
}

function enhanceInline(md: string): string {
  return splitByCodeFences(md)
    .map(({ isCode, text }) => {
      if (isCode) return text;
      return text
        .split("\n")
        .map((line) =>
          line.replace(
            /(`[^`]+`)|\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|==([^=\n]+)==|\{([^{}\n]+)\}/g,
            (
              full,
              code?: string,
              target?: string,
              alias?: string,
              mark?: string,
              expr?: string,
            ) => {
              if (code) return code;
              if (mark) return `<mark>${escapeHtml(mark)}</mark>`;
              if (target) {
                const cleanTarget = target.trim();
                const label = alias?.trim() || cleanTarget;
                const escapedTarget = escapeAttr(cleanTarget);
                const escapedLabel = escapeHtml(label);
                return `<a href="#wikilink" class="wikilink" data-wikilink="${escapedTarget}">${escapedLabel}</a>`;
              }
              if (expr && !line.trimStart().startsWith("<")) {
                return `<code class="mdx-expr">{${escapeHtml(expr)}}</code>`;
              }
              return full;
            },
          ),
        )
        .join("\n");
    })
    .join("");
}

function escapeAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function countWords(text: string): { words: number; lines: number; chars: number } {
  const len = text.length;
  if (len === 0) return { words: 0, lines: 0, chars: 0 };
  let words = 0;
  let inWord = false;
  let lines = 1;
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    if (code === 13 /* \r */) {
      lines++;
      if (i + 1 < len && text.charCodeAt(i + 1) === 10 /* \n */) i++;
      inWord = false;
    } else if (code === 10 /* \n */) {
      lines++;
      inWord = false;
    } else if (
      code === 32 ||
      code === 9 ||
      code === 11 ||
      code === 12 ||
      code === 160 ||
      (code >= 0x2000 && code <= 0x200a) ||
      code === 0x2028 ||
      code === 0x2029 ||
      code === 0x3000 ||
      code === 0xfeff
    ) {
      inWord = false;
    } else if (!inWord) {
      words++;
      inWord = true;
    }
  }
  return { words, lines, chars: len };
}
