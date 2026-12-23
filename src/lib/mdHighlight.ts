export type MdTokenKind =
  | "plain"
  | "heading-mark"
  | "heading"
  | "bold"
  | "italic"
  | "underline"
  | "strike"
  | "highlight"
  | "code"
  | "code-fence"
  | "code-block"
  | "wikilink"
  | "link-text"
  | "link-url"
  | "quote-mark"
  | "quote-text"
  | "list-mark"
  | "task-open"
  | "task-done"
  | "hr"
  | "tag"
  | "frontmatter"
  | "mdx-import"
  | "mdx-tag"
  | "mdx-expr";

export interface MdToken {
  kind: MdTokenKind;
  text: string;
}

function tokenizeInline(text: string, defaultKind: MdTokenKind = "plain"): MdToken[] {
  if (!text) return [];
  const out: MdToken[] = [];
  let lastIndex = 0;
  const inlineRe =
    /(`[^`\n]+`)|(\[\[[^\]\n]+\]\])|(\[[^\]\n]+\]\([^)\n]+\))|(==[^=\n]+==)|(~~[^~\n]+~~)|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(\*[^*\s][^*\n]*\*|\*[^*\s]\*)|(<u>[^<\n]+<\/u>)|(<\/?[A-Z][A-Za-z0-9]*(?:\s[^>\n]*)?\/?>)|(\{[^{}\n]+\})|(^|\s)(#[a-zA-Z][\w/-]*)/g;
  let match: RegExpExecArray | null;

  while ((match = inlineRe.exec(text)) !== null) {
    const start = match.index;
    if (start > lastIndex) {
      out.push({ kind: defaultKind, text: text.slice(lastIndex, start) });
    }

    if (match[1]) {
      out.push({ kind: "code", text: match[1] });
    } else if (match[2]) {
      out.push({ kind: "wikilink", text: match[2] });
    } else if (match[3]) {
      const link = match[3];
      const split = link.indexOf("](");
      if (split !== -1) {
        out.push({ kind: "link-text", text: link.slice(0, split + 1) });
        out.push({ kind: "link-url", text: link.slice(split + 1) });
      } else {
        out.push({ kind: "link-text", text: link });
      }
    } else if (match[4]) {
      out.push({ kind: "highlight", text: match[4] });
    } else if (match[5]) {
      out.push({ kind: "strike", text: match[5] });
    } else if (match[6]) {
      out.push({ kind: "bold", text: match[6] });
    } else if (match[7]) {
      out.push({ kind: "italic", text: match[7] });
    } else if (match[8]) {
      out.push({ kind: "underline", text: match[8] });
    } else if (match[9]) {
      out.push({ kind: "mdx-tag", text: match[9] });
    } else if (match[10]) {
      out.push({ kind: "mdx-expr", text: match[10] });
    } else if (match[12]) {
      const lead = match[11] ?? "";
      if (lead) out.push({ kind: defaultKind, text: lead });
      out.push({ kind: "tag", text: match[12] });
    }

    lastIndex = inlineRe.lastIndex;
  }

  if (lastIndex < text.length) {
    out.push({ kind: defaultKind, text: text.slice(lastIndex) });
  }
  return out;
}

/**
 * Tokenizes Markdown (.md) and MDX (.mdx) text losslessly for overlay syntax highlighting.
 * Invariant: joining all token `.text` values equals `source` exactly.
 */
export function tokenizeMarkdown(source: string): MdToken[] {
  if (!source) return [];
  const lines = source.split("\n");
  const tokens: MdToken[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  // Detect optional YAML frontmatter block at start of file
  let startLine = 0;
  if (lines[0]?.replace(/\r$/, "") === "---") {
    const closeIdx = lines.findIndex((l, idx) => idx > 0 && l.replace(/\r$/, "") === "---");
    if (closeIdx !== -1) {
      for (let i = 0; i <= closeIdx; i++) {
        tokens.push({ kind: "frontmatter", text: lines[i] });
        if (i < lines.length - 1) tokens.push({ kind: "plain", text: "\n" });
      }
      startLine = closeIdx + 1;
    }
  }

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i];

    const fenceMatch = line.match(/^( {0,3})(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const [, indent, ticks, rest] = fenceMatch;
      if (!inFence) {
        inFence = true;
        fenceChar = ticks[0];
        fenceLen = ticks.length;
        if (indent) tokens.push({ kind: "plain", text: indent });
        tokens.push({ kind: "code-fence", text: ticks + rest });
      } else if (ticks[0] === fenceChar && ticks.length >= fenceLen && rest.trim() === "") {
        inFence = false;
        if (indent) tokens.push({ kind: "plain", text: indent });
        tokens.push({ kind: "code-fence", text: ticks + rest });
      } else {
        tokens.push({ kind: "code-block", text: line });
      }
    } else if (inFence) {
      tokens.push({ kind: "code-block", text: line });
    } else {
      const mdxImportMatch = line.match(
        /^(?:import\s+.+\s+from\s+["'][^"']+["'];?|export\s+(?:const|let|var|default)\s+.+)\r?$/,
      );
      const headingMatch = line.match(/^(\s*#{1,6}\s+)(.*)$/);
      const hrMatch = line.match(/^\s*(?:---+|\*\*\*+|___+)\s*$/);
      const quoteMatch = line.match(/^(\s*(?:>\s*)+)(.*)$/);
      const taskMatch = line.match(/^(\s*[-*+]\s+)(\[[ xX]\])([ \t]+.*|\r?)$/);
      const listMatch = line.match(/^(\s*(?:[-*+]|\d+[.)])\s+)(.*)$/);

      if (mdxImportMatch) {
        tokens.push({ kind: "mdx-import", text: line });
      } else if (headingMatch) {
        tokens.push({ kind: "heading-mark", text: headingMatch[1] });
        tokens.push(...tokenizeInline(headingMatch[2], "heading"));
      } else if (hrMatch) {
        tokens.push({ kind: "hr", text: line });
      } else if (quoteMatch) {
        tokens.push({ kind: "quote-mark", text: quoteMatch[1] });
        tokens.push(...tokenizeInline(quoteMatch[2], "quote-text"));
      } else if (taskMatch) {
        tokens.push({ kind: "list-mark", text: taskMatch[1] });
        const done = /x/i.test(taskMatch[2]);
        tokens.push({ kind: done ? "task-done" : "task-open", text: taskMatch[2] });
        tokens.push(...tokenizeInline(taskMatch[3], done ? "strike" : "plain"));
      } else if (listMatch) {
        tokens.push({ kind: "list-mark", text: listMatch[1] });
        tokens.push(...tokenizeInline(listMatch[2], "plain"));
      } else {
        tokens.push(...tokenizeInline(line, "plain"));
      }
    }

    if (i < lines.length - 1) {
      tokens.push({ kind: "plain", text: "\n" });
    }
  }

  return tokens;
}
