import { memo, useDeferredValue, useEffect, useMemo, useState } from "react";
import { renderMarkdown } from "../../lib/markdown";

interface Props {
  content: string;
  width: string;
  fontSize: number;
  editing: boolean;
}

// Rebuilding a large preview on each keystroke can take multiple frames.
// Tab changes remount this component so another note can never flash here.
export const MarkdownPreview = memo(function MarkdownPreview({
  content,
  width,
  fontSize,
  editing,
}: Props) {
  const delay = editing && content.length >= 16_384;
  const [settled, setSettled] = useState(content);
  useEffect(() => {
    if (!delay) return;
    const timer = window.setTimeout(() => setSettled(content), 120);
    return () => window.clearTimeout(timer);
  }, [content, delay]);
  const deferred = useDeferredValue(delay ? settled : content);
  const html = useMemo(() => ({ __html: renderMarkdown(deferred) }), [deferred]);
  return (
    <article
      className={`md-prose is-width-${width}`}
      style={{ fontSize }}
      dangerouslySetInnerHTML={html}
    />
  );
});
