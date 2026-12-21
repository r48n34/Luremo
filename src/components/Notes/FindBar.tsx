import { useMemo, useState, type RefObject } from "react";
import { ChevronUp, ChevronDown, X } from "lucide-react";
import { findMatches, replaceMatches } from "../../lib/search";

export function FindBar({
  editor,
  content,
  close,
  insert,
}: {
  editor: RefObject<HTMLTextAreaElement | null>;
  content: string;
  close: () => void;
  insert: (el: HTMLTextAreaElement, text: string) => void;
}) {
  const [query, set] = useState("");
  const [replacement, change] = useState("");
  const [exact, toggle] = useState(false);
  const [index, select] = useState(0);
  const text = content.replace(/\r\n?/g, "\n");
  const hits = useMemo(() => findMatches(text, query, exact), [text, query, exact]);
  const current = index < hits.length ? index : 0;
  function show(next: number, focusEditor = true) {
    const el = editor.current;
    if (!el || !hits.length) return;
    const i = (next + hits.length) % hits.length;
    select(i);
    const match = hits[i];
    el.setSelectionRange(match.start, match.start + match.length);
    if (focusEditor) {
      el.focus();
      // Bring the active line into view even when the match is far off-screen.
      el.blur();
      el.focus();
    }
  }
  function replace(all: boolean) {
    const el = editor.current;
    if (!el || !hits.length) return;
    el.focus();
    if (all) {
      el.select();
      insert(el, replaceMatches(text, hits, replacement));
      select(0);
    } else {
      show(current, true);
      insert(el, replacement);
    }
  }
  return (
    <div className="find-bar">
      <input
        autoFocus
        placeholder="Find"
        aria-label="Find text"
        value={query}
        onChange={(e) => {
          set(e.target.value);
          select(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            show(e.shiftKey ? current - 1 : current + 1, false);
          }
        }}
      />
      <span>
        {hits.length ? current + 1 : 0}/{hits.length}
      </span>
      <button
        type="button"
        className={"aui-btn aui-btn-sm " + (exact ? "aui-btn-primary" : "")}
        title="Match case"
        aria-label="Match case"
        aria-pressed={exact}
        onClick={() => {
          toggle(!exact);
          select(0);
        }}
      >
        Aa
      </button>
      <button
        type="button"
        className="aui-icon-btn"
        title="Previous match"
        aria-label="Previous match"
        onClick={() => show(current - 1)}
      >
        <ChevronUp size={15} />
      </button>
      <button
        type="button"
        className="aui-icon-btn"
        title="Next match"
        aria-label="Next match"
        onClick={() => show(current + 1)}
      >
        <ChevronDown size={15} />
      </button>
      <input
        placeholder="Replace with"
        aria-label="Replace with"
        value={replacement}
        onChange={(e) => change(e.target.value)}
      />
      <button
        type="button"
        className="aui-btn aui-btn-sm"
        disabled={!hits.length}
        onClick={() => replace(false)}
      >
        Replace
      </button>
      <button
        type="button"
        className="aui-btn aui-btn-sm"
        disabled={!hits.length}
        onClick={() => replace(true)}
      >
        All
      </button>
      <button
        type="button"
        className="aui-icon-btn"
        title="Close find"
        aria-label="Close find"
        onClick={close}
      >
        <X size={15} />
      </button>
    </div>
  );
}
