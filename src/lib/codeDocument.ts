import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, redo } from "@codemirror/commands";
import {
  Annotation,
  Compartment,
  EditorState,
  EditorSelection,
  Transaction,
  type Text,
} from "@codemirror/state";

const syncAnnotation = Annotation.define<boolean>();
import {
  Decoration,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { tokenizeCodeLine } from "./codeHighlight";
import { fileText, snippetOffset } from "./editorActions";

export interface FileTarget {
  path: string;
  version: string | null;
  language: string;
}

function colors(view: EditorView, language: string) {
  const marks = [];
  const doc = view.state.doc;
  let previous = 0;
  for (const range of view.visibleRanges) {
    const last = doc.lineAt(range.to).number;
    for (let n = Math.max(previous + 1, doc.lineAt(range.from).number); n <= last; n++) {
      previous = n;
      const line = doc.line(n);
      // Avoid feeding a minified megabyte-long line into the tokenizer.
      if (line.length > 16000) continue;
      let pos = line.from;
      for (const token of tokenizeCodeLine(line.text, language)) {
        const end = pos + token.text.length;
        if (token.kind !== "plain" && end > pos)
          marks.push(Decoration.mark({ class: "tok-" + token.kind }).range(pos, end));
        pos = end;
      }
    }
  }
  return Decoration.set(marks);
}

function syntax(language: string) {
  return ViewPlugin.fromClass(
    class {
      decorations: ReturnType<typeof colors>;
      constructor(view: EditorView) {
        this.decorations = colors(view, language);
      }
      update(change: ViewUpdate) {
        if (change.docChanged || change.viewportChanged)
          this.decorations = colors(change.view, language);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}

interface Position {
  selection: EditorSelection;
  top: number;
  left: number;
  jump: number;
}

// One immutable editor state owns the text and undo stack. Only mounted views
// need to render it. The saved snapshot shares unchanged text with that state.
export class CodeDocument {
  state: EditorState;
  saved: Text;
  readonly views = new Map<string, EditorView>();
  readonly positions = new Map<string, Position>();
  readonly wrapping = new Compartment();
  readonly highlighting = new Compartment();
  readonly bom: string;
  readonly eol: string;
  saving = false;
  needsRefresh = false;
  constructor(
    public name: string,
    content: string,
    public target: FileTarget | null,
    public language: string,
    public readonly preview?: { reason: string; size: number },
  ) {
    const { text, bom, eol } = fileText(content);
    this.bom = bom;
    this.eol = eol;
    this.state = EditorState.create({
      doc: text,
      extensions: [
        preview
          ? [
              EditorState.readOnly.of(true),
              EditorView.editable.of(false),
              EditorView.contentAttributes.of({ tabindex: "0", "aria-readonly": "true" }),
              EditorState.changeFilter.of(() => false),
            ]
          : [history(), closeBrackets()],
        lineNumbers(),
        highlightActiveLine(),
        keymap.of([
          ...closeBracketsKeymap,
          ...historyKeymap,
          { key: "Ctrl-Shift-z", run: redo },
          indentWithTab,
          ...defaultKeymap,
        ]),
        this.highlighting.of(syntax(language)),
        this.wrapping.of([]),
        EditorView.contentAttributes.of({
          "aria-label": "Code editor",
          spellcheck: "false",
          autocapitalize: "off",
          autocorrect: "off",
        }),
      ],
    });
    this.saved = target ? this.state.doc : EditorState.create().doc;
  }

  get dirty() {
    return !this.saved.eq(this.state.doc);
  }
  serialize(snapshot: Text) {
    return this.bom + snapshot.sliceString(0, snapshot.length, this.eol);
  }

  setLanguage(language: string) {
    this.language = language;
    const effects = this.highlighting.reconfigure(syntax(language));
    this.state = this.state.update({ effects }).state;
    for (const view of this.views.values()) view.dispatch({ effects });
  }

  attach(parent: HTMLElement, pane: string, onUpdate: (dirtyChanged: boolean) => void) {
    const pos = this.positions.get(pane);
    const state = pos
      ? this.state.update({
          selection: pos.selection,
          annotations: Transaction.addToHistory.of(false),
        }).state
      : this.state;
    const view = new EditorView({
      parent,
      state,
      dispatchTransactions: (transactions, source) => {
        const isSync = transactions.some((tr) => tr.annotation(syncAnnotation));
        const changed = transactions.some((tr) => tr.docChanged);
        const dirty = changed && this.dirty;
        source.update(transactions);
        this.state = source.state;
        if (isSync || !changed) return;
        this.needsRefresh = false;
        for (const [key, other] of this.views) {
          if (key === pane) continue;
          const mappedSel = transactions.reduce(
            (sel, tr) => sel.map(tr.changes),
            other.state.selection,
          );
          const { scrollTop, scrollLeft } = other.scrollDOM;
          other.dispatch(
            ...transactions.map((tr) => ({
              changes: tr.changes,
              annotations: [Transaction.addToHistory.of(false), syncAnnotation.of(true)],
            })),
            {
              selection: mappedSel,
              annotations: [Transaction.addToHistory.of(false), syncAnnotation.of(true)],
            },
          );
          other.scrollDOM.scrollTo(scrollLeft, scrollTop);
        }
        for (const [key, old] of this.positions) {
          if (!this.views.has(key))
            old.selection = transactions.reduce((sel, tr) => sel.map(tr.changes), old.selection);
        }
        onUpdate(dirty !== this.dirty);
      },
    });
    this.views.set(pane, view);
    if (pos) view.scrollDOM.scrollTo(pos.left, pos.top);
    return view;
  }

  detach(pane: string, jump: number) {
    const view = this.views.get(pane);
    if (!view) return;
    this.positions.set(pane, {
      selection: view.state.selection,
      top: view.scrollDOM.scrollTop,
      left: view.scrollDOM.scrollLeft,
      jump,
    });
    this.views.delete(pane);
    view.destroy();
  }
}

export function gotoLine(view: EditorView, number: number, column = 1, query?: string) {
  const line = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, number)));
  const anchor = query
    ? line.from + snippetOffset(line.text, column)
    : Math.min(line.to, line.from + Math.max(0, column - 1));
  const found =
    query &&
    view.state.sliceDoc(anchor, Math.min(line.to, anchor + query.length)).toLowerCase() ===
      query.toLowerCase();
  view.dispatch({
    selection: { anchor, head: found ? anchor + query.length : anchor },
    effects: EditorView.scrollIntoView(anchor, { y: "center" }),
  });
  view.focus();
}
