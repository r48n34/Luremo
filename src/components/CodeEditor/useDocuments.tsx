import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";
import { CodeDocument, type FileTarget } from "../../lib/codeDocument";
import { sameFile } from "../../lib/editorActions";
import { pathBaseName } from "../../lib/workbench";

type Choice = "save" | "discard" | "cancel";
type Question = { name: string; resolve: (choice: Choice) => void };

function ClosePrompt({ question }: { question: Question }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>(".aui-btn-primary")?.focus();
    return () => dialog.close();
  }, [question]);
  return (
    <dialog
      ref={ref}
      className="ce-confirm"
      aria-labelledby="save-heading"
      onCancel={(e) => {
        e.preventDefault();
        question.resolve("cancel");
      }}
    >
      <h3 id="save-heading">Save changes to {question.name}?</h3>
      <p>Discarding will lose your unsaved edits.</p>
      <div>
        <button className="aui-btn" onClick={() => question.resolve("discard")}>
          Discard
        </button>
        <button className="aui-btn" onClick={() => question.resolve("cancel")}>
          Cancel
        </button>
        <button
          className="aui-btn aui-btn-primary"
          autoFocus
          onClick={() => question.resolve("save")}
        >
          Save
        </button>
      </div>
    </dialog>
  );
}

function mark(path: string, dirty: boolean) {
  void invoke("editor_set_dirty", { path, dirty }).catch(console.error);
}

export function useDocuments(
  renamed: (id: string, path: string) => void,
  notify: (kind: "error" | "info", message: string) => void,
  isOpenElsewhere: (id: string, path: string) => boolean,
) {
  const [docs] = useState(() => new Map<string, CodeDocument>());
  const [question, setQuestion] = useState<Question | null>(null);
  const closing = useRef(false);
  const [, refresh] = useState(0);
  const update = useCallback((doc: CodeDocument) => {
    if (doc.target) mark(doc.target.path, doc.dirty);
    refresh((n) => n + 1);
  }, []);

  const save = useCallback(
    async (id: string, as = false) => {
      const doc = docs.get(id);
      if (!doc || doc.preview || doc.saving) return false;
      if (!as && doc.target && !doc.dirty) return true;
      doc.needsRefresh = false;
      doc.saving = true;
      try {
        const target =
          as || !doc.target
            ? await invoke<FileTarget | null>("editor_pick_save", { name: doc.name })
            : doc.target;
        if (!target) return false;
        if (
          isOpenElsewhere(id, target.path) ||
          [...docs.values()].some(
            (other) => other !== doc && other.target && sameFile(other.target.path, target.path),
          )
        ) {
          throw new Error(
            "This file is already open. Switch to its tab or choose a different name.",
          );
        }
        if (doc.target && sameFile(doc.target.path, target.path))
          target.version = doc.target.version;
        const snapshot = doc.state.doc;
        const result = await invoke<FileTarget>("save_editor_file", {
          path: target.path,
          version: target.version,
          content: doc.serialize(snapshot),
        });
        const changedPath = doc.target?.path !== result.path;
        if (doc.target && changedPath) mark(doc.target.path, false);
        doc.target = result;
        doc.name = pathBaseName(result.path);
        doc.saved = snapshot;
        if (result.language !== doc.language) doc.setLanguage(result.language);
        if (changedPath) renamed(id, result.path);
        update(doc);
        return !doc.dirty;
      } catch (error) {
        notify("error", String(error));
        return false;
      } finally {
        doc.saving = false;
      }
    },
    [docs, renamed, update, notify, isOpenElsewhere],
  );

  const confirm = useCallback(
    async (ids: string[]) => {
      if (closing.current) return false;
      closing.current = true;
      try {
        const discarded = new Map<string, CodeDocument["state"]["doc"]>();
        for (const id of ids) {
          const doc = docs.get(id);
          if (!doc) continue;
          if (doc.saving) {
            notify("info", "Wait for the save to finish.");
            return false;
          }
          if (!doc.dirty) continue;
          const choice = await new Promise<Choice>((resolve) =>
            setQuestion({ name: doc.name, resolve }),
          );
          setQuestion(null);
          if (choice === "cancel") return false;
          if (choice === "save" && !(await save(id))) return false;
          if (choice === "discard") discarded.set(id, doc.state.doc);
        }
        return ids.every((id) => {
          const doc = docs.get(id);
          return !doc || (!doc.saving && (!doc.dirty || discarded.get(id) === doc.state.doc));
        });
      } finally {
        closing.current = false;
      }
    },
    [docs, save, notify],
  );

  useEffect(() => {
    const win = getCurrentWindow();
    let active = true;
    const off = win.onCloseRequested(async (event) => {
      event.preventDefault();
      if (!active) return;
      if ([...docs.values()].some((doc) => doc.dirty)) {
        await win.unminimize().catch(() => {});
        await win.setFocus().catch(() => {});
      }
      const ids = new Set(docs.keys());
      if ((await confirm([...ids])) && [...docs.keys()].every((id) => ids.has(id))) {
        try {
          await win.destroy();
          return;
        } catch (error) {
          notify("error", String(error));
        }
      }
      await invoke("editor_cancel_quit");
    });
    return () => {
      active = false;
      void off.then((stop) => stop());
    };
  }, [confirm, docs, notify]);

  const retain = useCallback(
    (ids: Set<string>) => {
      for (const [id, doc] of docs) {
        if (ids.has(id)) continue;
        if (doc.target && doc.dirty) mark(doc.target.path, false);
        docs.delete(id);
      }
    },
    [docs],
  );

  return {
    docs,
    save,
    update,
    confirm,
    retain,
    prompt: question ? <ClosePrompt question={question} /> : null,
  };
}
