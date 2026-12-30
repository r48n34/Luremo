import { describe, expect, test } from "bun:test";
import {
  buildNotePdfHtml,
  renderNotePlainText,
  suggestNoteExportFileName,
  suggestNotePdfFileName,
} from "../src/lib/notePdf";

describe("notePdf & note export helpers", () => {
  test("suggestNoteExportFileName supports pdf, txt, and docx extensions and sanitizes names", () => {
    expect(suggestNotePdfFileName("Journal/Daily Log.md")).toBe("Daily Log.pdf");
    expect(suggestNoteExportFileName("guides/intro.mdx", "txt")).toBe("intro.txt");
    expect(suggestNoteExportFileName("folder/Q1: Plan *draft*.md", "docx")).toBe(
      "Q1_ Plan _draft_.docx",
    );
    expect(suggestNoteExportFileName("   .md", "txt")).toBe("note.txt");
  });

  test("buildNotePdfHtml wraps rendered note body in a print-styled HTML document", () => {
    const html = buildNotePdfHtml({
      title: 'Project <Spec> & "Plan"',
      content: "# Hello PDF",
      renderBody: () => "<h1>Hello PDF</h1><p>Some <mark>highlighted</mark> text.</p>",
    });

    expect(html).toContain("<!doctype html>");
    expect(html).toContain("<title>Project &lt;Spec&gt; &amp; &quot;Plan&quot;</title>");
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("img-src data:;");
    expect(html).not.toMatch(/Content-Security-Policy[^>]*https?:/i);
    expect(html).toContain("@page");
    expect(html).toContain("<h1>Hello PDF</h1>");
    expect(html).toContain("<mark>highlighted</mark>");
    expect(html).toContain('class="md-prose"');
  });

  test("renderNotePlainText converts Markdown and MDX into readable plain text", () => {
    const md = [
      "---",
      "author: Luremo",
      "---",
      "",
      "# Weekly Plan",
      "",
      "Check **bold**, *italic*, `code`, ==important==, and [Docs](https://example.com).",
      "Link to [[Roadmap|Q4 Roadmap]].",
      "",
      "- [x] Ship PDF export",
      "- [ ] Add Word export",
      "",
      "> Keep things fast.",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");

    const plain = renderNotePlainText(md);
    expect(plain).toContain("author: Luremo");
    expect(plain).toContain("Weekly Plan");
    expect(plain).toContain("Check bold, italic, code, important, and Docs (https://example.com).");
    expect(plain).toContain("Link to Q4 Roadmap.");
    expect(plain).toContain("[x] Ship PDF export");
    expect(plain).toContain("[ ] Add Word export");
    expect(plain).toContain("Keep things fast.");
    expect(plain).toContain("const x = 1;");
    expect(plain).not.toContain("```");
    expect(plain).not.toContain("**bold**");
  });
});
