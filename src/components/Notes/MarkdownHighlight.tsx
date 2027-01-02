import { memo, useDeferredValue, useMemo } from "react";
import { tokenizeMarkdown, type MdToken } from "../../lib/mdHighlight";

// Keep whole-document fence and frontmatter parsing, but only reconcile changed
// groups of lines when typing near the beginning of a long note.
const HighlightLines = memo(
  function HighlightLines({ tokens }: { tokens: MdToken[] }) {
    return tokens.map((tok, i) =>
      tok.kind === "plain" ? (
        tok.text
      ) : (
        <span key={i} className={`md-tok-${tok.kind}`}>
          {tok.text}
        </span>
      ),
    );
  },
  ({ tokens: a }, { tokens: b }) =>
    a.length === b.length && a.every((t, i) => t.kind === b[i].kind && t.text === b[i].text),
);

export const MarkdownHighlight = memo(function MarkdownHighlight({ content }: { content: string }) {
  const deferred = useDeferredValue(content);
  return useMemo(() => {
    const tokens = tokenizeMarkdown(deferred);
    const groups = [];
    let start = 0;
    let lines = 0;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].text === "\n") lines++;
      if (lines === 64 || i === tokens.length - 1) {
        groups.push(<HighlightLines key={groups.length} tokens={tokens.slice(start, i + 1)} />);
        start = i + 1;
        lines = 0;
      }
    }
    return groups;
  }, [deferred]);
});
