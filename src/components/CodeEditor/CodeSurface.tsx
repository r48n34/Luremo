import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { ChevronUp, ChevronDown, X } from "lucide-react";
import { gotoLine, type CodeDocument } from "../../lib/codeDocument";
import { formatEditorJson, matchOffsets, replaceAllLiteral } from "../../lib/editorActions";

export type Tool = "find" | "replace" | "line" | null;

export function formatSelection(view: EditorView, fail: (message: string) => void) {
  if (view.state.readOnly) return;
  const { from, to, empty } = view.state.selection.main;
  const result = formatEditorJson(
    empty ? view.state.doc.toString() : view.state.sliceDoc(from, to),
  );
  if (!result.ok) {
    fail(result.error);
    return;
  }
  view.dispatch({
    changes: {
      from: empty ? 0 : from,
      to: empty ? view.state.doc.length : to,
      insert: result.value,
    },
    annotations: isolateHistory.of("full"),
  });
  view.focus();
}

interface Props {
  doc: CodeDocument;
  pane: string;
  wrap: boolean;
  focused: boolean;
  line?: number;
  col?: number;
  targetQuery?: string;
  jump: number;
  tool: Tool;
  closeTool: () => void;
  changed: (dirtyChanged: boolean) => void;
  scratch: (text: string) => void;
  fail: (message: string) => void;
  onLine: (line: number) => void;
}

export function CodeSurface(props: Props) {
  const { doc, pane, wrap, line, col, targetQuery, jump, tool } = props;
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [index, setIndex] = useState(0);
  const [, bump] = useState(0);
  const get = () => doc.views.get(pane)!;
  const applied = useRef(0);

  useLayoutEffect(() => {
    const view = doc.attach(root.current!, pane, (dirty) => {
      latest.current.changed(dirty);
      if (latest.current.tool) bump((i) => i + 1);
    });
    applied.current = doc.positions.get(pane)?.jump ?? 0;
    if (latest.current.focused) view.focus();
    return () => doc.detach(pane, applied.current);
  }, [doc, pane]);

  useLayoutEffect(() => {
    const view = doc.views.get(pane)!;
    view.dispatch({ effects: doc.wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) });
  }, [wrap, doc, pane]);

  useLayoutEffect(() => {
    if (line && applied.current !== jump) gotoLine(doc.views.get(pane)!, line, col, targetQuery);
    applied.current = jump;
  }, [doc, pane, jump, line, col, targetQuery]);

  const searching = tool === "find" || tool === "replace";
  const pending = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!searching) {
      pending.current = null;
      if (!latest.current.tool) setQuery("");
      return;
    }
    const view = doc.views.get(pane)!;
    const selected = view.state.selection.main;
    const initial =
      !selected.empty && selected.to - selected.from < 256
        ? view.state.sliceDoc(selected.from, selected.to)
        : "";
    setQuery(initial.includes("\n") ? "" : initial);
    setIndex(0);
    pending.current = initial && !initial.includes("\n") ? selected.from : null;
  }, [searching, doc, pane]);

  useLayoutEffect(() => {
    if (!tool) return;
    const view = doc.views.get(pane)!;
    if (tool === "line")
      setQuery(String(view.state.doc.lineAt(view.state.selection.main.head).number));
    input.current?.focus();
  }, [tool, doc, pane]);
  useEffect(() => {
    input.current?.select();
  }, [tool, doc, pane]);

  const text = doc.state.doc;
  const hasQuery = searching && query.length > 0;
  const content = useMemo(() => (hasQuery ? text.toString() : ""), [text, hasQuery]);
  const deferredContent = useDeferredValue(content);
  const matches = useMemo(() => matchOffsets(deferredContent, query), [deferredContent, query]);
  const current = matches.length ? Math.min(index, matches.length - 1) : 0;
  const match = matches[current];

  function selectMatch(i: number) {
    const anchor = matches[i];
    if (anchor === undefined) return;
    setIndex(i);
    get().dispatch({ selection: { anchor, head: anchor + query.length }, scrollIntoView: true });
    report();
  }

  // Recount on edits, but move the selection only for an explicit search or replacement.
  useLayoutEffect(() => {
    const start = pending.current;
    if (start !== null && !query && searching) return;
    pending.current = null;
    if (start === null || !matches.length) return;
    const next = start ? matches.findIndex((offset) => offset >= start) : 0;
    selectMatch(Math.max(next, 0));
  }, [matches, searching, doc, pane, query]);

  const next = (step: number) => {
    if (matches.length) selectMatch((current + matches.length + step) % matches.length);
  };
  const replace = (all: boolean) => {
    const view = get();
    if (match === undefined || view.state.readOnly || text !== view.state.doc) return;
    try {
      const insert = all
        ? replaceAllLiteral(content, query, replacement, matches.length)
        : replacement;
      if (all && content === insert) return;
      if (!all && content.slice(match, match + query.length) === insert) return next(1);
      pending.current = all ? null : match + insert.length;
      view.dispatch({
        changes: { from: all ? 0 : match, to: all ? text.length : match + query.length, insert },
        annotations: isolateHistory.of("full"),
      });
    } catch (error) {
      pending.current = null;
      props.fail(String(error));
    }
  };
  const close = () => {
    props.closeTool();
    get().focus();
  };
  const selection = () => {
    const v = get(),
      s = v.state.selection.main;
    return v.state.sliceDoc(s.from, s.to);
  };
  const report = () => {
    const v = get();
    props.onLine(v.state.doc.lineAt(v.state.selection.main.head).number);
  };
  return (
    <div className="ce-edit">
      {tool && (
        <div className="pfv-find-bar ce-tools">
          <input
            ref={input}
            className="aui-input"
            aria-label={tool === "line" ? "Go to line" : "Find"}
            placeholder={tool === "line" ? "Line number" : "Find"}
            value={query}
            onChange={(e) => {
              pending.current = searching && e.target.value ? 0 : null;
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (tool === "line") {
                  if (/^[1-9]\d*$/.test(query)) {
                    gotoLine(get(), Number(query));
                    report();
                    close();
                  }
                } else next(e.shiftKey ? -1 : 1);
              }
            }}
          />
          {tool === "line" ? (
            <span>of {doc.state.doc.lines}</span>
          ) : (
            <>
              <span>
                {matches.length ? current + 1 : 0} / {matches.length}
              </span>
              <button className="aui-icon-btn" aria-label="Previous match" onClick={() => next(-1)}>
                <ChevronUp size={14} />
              </button>
              <button className="aui-icon-btn" aria-label="Next match" onClick={() => next(1)}>
                <ChevronDown size={14} />
              </button>
              {tool === "replace" && (
                <>
                  <input
                    className="aui-input"
                    aria-label="Replace with"
                    placeholder="Replace with"
                    value={replacement}
                    onChange={(e) => setReplacement(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) replace(false);
                    }}
                  />
                  <button
                    className="aui-btn aui-btn-sm"
                    disabled={!matches.length}
                    onClick={() => replace(false)}
                  >
                    Replace
                  </button>
                  <button
                    className="aui-btn aui-btn-sm"
                    disabled={!matches.length}
                    onClick={() => replace(true)}
                  >
                    All
                  </button>
                </>
              )}
            </>
          )}
          <button className="aui-icon-btn" aria-label="Close search" onClick={close}>
            <X size={14} />
          </button>
        </div>
      )}
      <div
        ref={root}
        className="ce-edit-host"
        onMouseUp={report}
        onKeyUp={report}
        onFocus={() => {
          if (!props.focused) report();
        }}
        onContextMenu={(e) => {
          if (!selection()) return;
          e.preventDefault();
          setMenu({
            x: Math.max(4, Math.min(e.clientX, window.innerWidth - 238)),
            y: Math.max(4, Math.min(e.clientY, window.innerHeight - 180)),
          });
        }}
      />
      {menu && (
        <div
          className="ce-menu-cover"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMenu(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setMenu(null);
              get().focus();
            }
          }}
        >
          <div
            className="ce-selection-menu"
            role="menu"
            style={{ left: menu.x, top: menu.y }}
            onClick={() => setMenu(null)}
          >
            <button autoFocus role="menuitem" onClick={() => props.scratch(selection())}>
              Open Selection in Scratch Tab
            </button>
            {!doc.preview && (
              <button role="menuitem" onClick={() => formatSelection(get(), props.fail)}>
                Format JSON
              </button>
            )}
            <button role="menuitem" onClick={() => void navigator.clipboard.writeText(selection())}>
              Copy
            </button>
            {!doc.preview && (
              <>
                <button
                  role="menuitem"
                  onClick={() => {
                    const v = get();
                    const before = v.state;
                    void navigator.clipboard
                      .writeText(selection())
                      .then(() => {
                        if (v.state === before && v.dom.isConnected)
                          v.dispatch(v.state.replaceSelection(""));
                      })
                      .catch(() => props.fail("Could not cut text."));
                  }}
                >
                  Cut
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    const v = get();
                    const before = v.state;
                    void navigator.clipboard
                      .readText()
                      .then((text) => {
                        if (v.state === before && v.dom.isConnected)
                          v.dispatch(v.state.replaceSelection(text));
                      })
                      .catch(() => props.fail("Use Ctrl+V to paste."));
                  }}
                >
                  Paste
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
