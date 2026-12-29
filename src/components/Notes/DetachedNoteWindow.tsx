import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Columns2, Eye, FileText, FolderOpen, PencilLine, Save, X } from "lucide-react";
import { AppContextMenu } from "../Layout/AppContextMenu";
import { NoteEditor } from "./NoteEditor";
import {
  handleTitleBarDoubleClick,
  handleTitleBarMouseDown,
  WindowControls,
} from "../Layout/WindowControls";
import { useLook } from "../../lib/appearance";
import { useAppOpacity } from "../../lib/opacity";
import { localWindowControlsSide } from "../../lib/platform";
import { findNoteByTarget } from "../../lib/noteDrag";
import { createNoteCloseHandler, createNoteSaves } from "../../lib/noteSaves";
import { api } from "../../lib/tauri";
import { resolveZoomAction, useAppZoom } from "../../lib/zoom";
import type { EditorMode, OpenTab, ThemeMode, ToastMessage } from "../../types";

interface DetachedNoteWindowProps {
  notePath: string;
}

export function DetachedNoteWindow({ notePath }: DetachedNoteWindowProps) {
  const [tab, setTab] = useState<OpenTab | null>(null);
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [editorMode, setEditorMode] = useState<EditorMode>("split");
  const [fontSize, setFontSize] = useState(15);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useLook(theme);
  useAppOpacity();
  const { zoom, applyAction: applyZoomAction } = useAppZoom();

  const toastTimersRef = useRef<Set<number>>(new Set());
  const revision = useRef(0);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const notify = useCallback((kind: "info" | "success" | "error", text: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-2), { id, kind, text }]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(timer);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
    toastTimersRef.current.add(timer);
  }, []);

  const saves = useMemo(
    () =>
      createNoteSaves(
        async (path, content, version) => {
          const saved = await api.saveNote(path, content, version);
          setTab((prev) =>
            prev && prev.path === path
              ? {
                  ...prev,
                  savedContent: content,
                  version: saved.version,
                  modifiedAt: saved.modifiedAt,
                  saveFailed: false,
                }
              : prev,
          );
          return saved.version;
        },
        (path, err) => {
          setTab((prev) => (prev && prev.path === path ? { ...prev, saveFailed: true } : prev));
          notify("error", `Could not save ${path}: ${String(err)}`);
        },
        api.markNoteDirty,
      ),
    [notify],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        await saves.flushAll();
        const [settings, doc] = await Promise.all([api.getSettings(), api.readNote(notePath)]);
        if (!active) return;
        setTheme(settings.theme);
        setEditorMode(settings.editorMode);
        setFontSize(settings.fontSize);
        setTab({
          path: doc.path,
          name: doc.name,
          content: doc.content,
          savedContent: doc.content,
          version: doc.version,
          modifiedAt: doc.modifiedAt,
        });
        document.title = `${doc.name} — Luremo`;
      } catch (err) {
        if (active) setError(String(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [notePath, saves]);

  useEffect(() => {
    let active = true;
    const unlisteners: (() => void)[] = [];
    const register = (p: Promise<() => void>) => {
      void p.then((fn) => {
        if (!active) {
          fn();
          return;
        }
        unlisteners.push(fn);
      });
    };

    register(
      listen<ThemeMode>("rbox-theme-updated", (e) => {
        setTheme(e.payload);
      }),
    );

    register(
      listen("rbox-quit-pending", () => {
        void saves.flushAll().then((ok) => {
          if (ok) notify("info", "Note saved. You can quit now.");
        });
      }),
    );
    register(
      listen<string[]>("vault-files-updated", ({ payload }) => {
        if (!payload.includes("notes/" + notePath) || saves.has(notePath)) return;
        const request = ++revision.current;
        void api
          .readNote(notePath)
          .then((doc) => {
            if (!active || revision.current !== request || saves.has(notePath)) return;
            setTab((prev) =>
              prev && prev.content === prev.savedContent
                ? { ...doc, savedContent: doc.content }
                : prev,
            );
          })
          .catch((err) => notify("error", String(err)));
      }),
    );
    const win = getCurrentWindow();
    const closeAfterSave = createNoteCloseHandler(
      saves.flushAll,
      async () => {
        if (active) await win.destroy();
      },
      (message) => notify("error", message),
    );
    register(
      win.onCloseRequested(async (event) => {
        event.preventDefault();
        if (active) await closeAfterSave();
      }),
    );

    return () => {
      active = false;
      for (const fn of unlisteners) fn();
    };
  }, [notePath, notify, saves]);

  useEffect(() => {
    const flush = () => void saves.flushAll();
    window.addEventListener("blur", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("blur", flush);
      window.removeEventListener("beforeunload", flush);
    };
  }, [saves]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.defaultPrevented || e.isComposing) return;
      const zoomAction = resolveZoomAction(e);
      if (zoomAction) {
        e.preventDefault();
        applyZoomAction(zoomAction);
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "s" && tab) {
        e.preventDefault();
        void saves.flush(tab.path);
      } else if (key === "e") {
        e.preventDefault();
        const order: EditorMode[] = ["edit", "split", "preview"];
        setEditorMode((prev) => order[(order.indexOf(prev) + 1) % order.length]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applyZoomAction, saves, tab]);

  const handleChangeContent = useCallback(
    (path: string, content: string) => {
      revision.current++;
      saves.schedule(path, content, tab?.version);
      setTab((prev) =>
        prev && prev.path === path ? { ...prev, content, saveFailed: false } : prev,
      );
    },
    [saves, tab?.version],
  );

  const isDirty = Boolean(tab && tab.content !== tab.savedContent);
  const closeWindow = () => {
    void getCurrentWindow()
      .close()
      .catch((err) => notify("error", `Could not close the note window: ${String(err)}`));
  };

  return (
    <div className="detached-shell">
      <AppContextMenu
        zoom={zoom}
        onZoom={applyZoomAction}
        actions={[
          ...(tab
            ? [
                {
                  label: "Save note",
                  icon: Save,
                  shortcut: "Ctrl+S",
                  run: () => saves.flush(tab.path),
                },
                {
                  label: "Show in folder",
                  icon: FolderOpen,
                  run: () => api.revealNoteInOs(tab.path),
                },
              ]
            : []),
          { label: "Close", icon: X, run: closeWindow },
        ]}
      />
      <header className="detached-header" data-controls-side={localWindowControlsSide}>
        {localWindowControlsSide === "left" && <WindowControls side="left" />}
        <div
          className="detached-title"
          onMouseDown={handleTitleBarMouseDown}
          onDoubleClick={handleTitleBarDoubleClick}
        >
          <FileText size={14} className="detached-icon" />
          <span className="detached-name">{tab?.name ?? notePath}</span>
          {isDirty && <span className="tab-dirty-dot" title="Unsaved changes" />}
          {tab && (
            <span className="detached-status">
              {tab.saveFailed ? "Save failed" : isDirty ? "Saving…" : "Saved"}
            </span>
          )}
        </div>

        <div className="detached-header-right">
          <div className="segmented" role="group" aria-label="Editor view mode">
            <button
              type="button"
              className={`segmented-btn ${editorMode === "edit" ? "is-active" : ""}`}
              onClick={() => setEditorMode("edit")}
              aria-label="Edit"
              title="Edit mode (Ctrl+E)"
            >
              <PencilLine size={12} />
              <span>Edit</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${editorMode === "split" ? "is-active" : ""}`}
              onClick={() => setEditorMode("split")}
              aria-label="Split"
              title="Split view (Ctrl+E)"
            >
              <Columns2 size={12} />
              <span>Split</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${editorMode === "preview" ? "is-active" : ""}`}
              onClick={() => setEditorMode("preview")}
              aria-label="Read"
              title="Reading preview (Ctrl+E)"
            >
              <Eye size={12} />
              <span>Read</span>
            </button>
          </div>
          {localWindowControlsSide === "right" && <WindowControls side="right" />}
        </div>
      </header>

      <main className="main-pane">
        {loading ? (
          <div className="empty-state">
            <p>Loading note…</p>
          </div>
        ) : error ? (
          <div className="empty-state">
            <p role="alert">Could not open note: {error}</p>
          </div>
        ) : (
          <NoteEditor
            onCloseWindow={closeWindow}
            tab={tab}
            editorMode={editorMode}
            fontSize={fontSize}
            onChangeContent={handleChangeContent}
            onSaveNow={(p) => void saves.flush(p)}
            onWikilinkClick={(target) => {
              void (async () => {
                try {
                  const tree = await api.getVaultTree();
                  const match = findNoteByTarget(tree, target);
                  if (!match) {
                    notify("info", `Note "${target}" not found in vault.`);
                    return;
                  }
                  await api.openNoteWindow(match.path);
                } catch (err) {
                  notify("error", String(err));
                }
              })();
            }}
            onExternalLinkClick={(url) =>
              void api.openExternalUrl(url).catch((err) => notify("error", String(err)))
            }
            onRevealInOs={(p) =>
              void api.revealNoteInOs(p).catch((err) => notify("error", String(err)))
            }
            onCreateFirstNote={() => undefined}
            onOpenCommandPalette={() => undefined}
          />
        )}
      </main>

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.kind}`}>
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
