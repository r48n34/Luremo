import "../../styles/app.css";
import { listen } from "@tauri-apps/api/event";
import { createWriter } from "../../lib/writer";
import type { ThemeMode } from "../../types";
import { useMemo, useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Braces, Copy, FilePlus, Pin, Trash2, X } from "lucide-react";
import { decodeBase64Utf8, formatJson } from "../../lib/devUtils";
import {
  applyRadiusToRoot,
  applyThemeToRoot,
  readStoredBorderRadius,
  syncNativeWindowRadius,
  useWindowMaximizedAttr,
} from "../../lib/appearance";
import { api } from "../../lib/tauri";
import { AppContextMenu } from "../Layout/AppContextMenu";
import { DialogHost } from "../Layout/DialogHost";
import { WindowControls } from "../Layout/WindowControls";
import { confirmDialog, getActiveDialog } from "../../lib/dialogs";
import { localWindowControlsSide } from "../../lib/platform";
import { formatAcceleratorForDisplay } from "../../lib/screenshot";

export function ScratchpadWindow() {
  const [content, setContent] = useState("");
  const [pinned, setPinned] = useState(true);
  const [status, setStatus] = useState("Local only");
  const [shortcutLabel, setShortcutLabel] = useState("Esc to hide");
  const sequence = useRef(0);
  const pinPending = useRef(false);
  const writer = useMemo(
    () =>
      createWriter(
        async ({ text, seq }: { text: string; seq: number }) => {
          try {
            await api.saveScratchpad(text);
            if (seq === sequence.current) setStatus("Saved locally");
          } catch (error) {
            if (seq === sequence.current) setStatus("Save failed: " + String(error));
            throw error;
          }
        },
        () => {},
      ),
    [],
  );
  const hide = useCallback(() => {
    void writer
      .flush()
      .then(() => getCurrentWindow().hide())
      .catch(() => undefined);
  }, [writer]);
  useEffect(() => {
    const flush = () => void writer.flush().catch(() => undefined);
    const listeners = [
      listen<ThemeMode>("rbox-theme-updated", (event) =>
        applyThemeToRoot(document.documentElement, event.payload),
      ),
      listen("scratchpad-hide", hide),
    ];
    window.addEventListener("blur", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      for (const listener of listeners) void listener.then((unlisten) => unlisten());
      window.removeEventListener("blur", flush);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [writer, hide]);
  const [loaded, setLoaded] = useState(false);
  useWindowMaximizedAttr();

  useEffect(() => {
    let active = true;
    const refreshShortcut = () => {
      void api
        .getScratchpadShortcutStatus()
        .then(([key]) => {
          if (active)
            setShortcutLabel(key ? `${formatAcceleratorForDisplay(key)} to toggle` : "Esc to hide");
        })
        .catch(() => undefined);
    };
    refreshShortcut();
    const initialRadius = readStoredBorderRadius();
    applyRadiusToRoot(document.documentElement, initialRadius);
    syncNativeWindowRadius(initialRadius);
    const onStorage = (event: StorageEvent) => {
      if (event.key === "rbox.look") {
        const nextRadius = readStoredBorderRadius();
        applyRadiusToRoot(document.documentElement, nextRadius);
        syncNativeWindowRadius(nextRadius);
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", refreshShortcut);
    void api
      .getSettings()
      .then((s) => {
        applyThemeToRoot(document.documentElement, s.theme);
      })
      .catch(() => undefined);

    void api
      .readScratchpad()
      .then((text) => {
        if (!active) return;
        setContent(text);
        setLoaded(true);
      })
      .catch((err) => {
        if (active) setStatus(`Load error: ${String(err)}`);
      });

    return () => {
      active = false;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", refreshShortcut);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !getActiveDialog()) {
        e.preventDefault();
        hide();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const scheduleSave = (next: string) => {
    if (!loaded) return;
    setContent(next);
    setStatus("Saving…");
    writer.schedule({ text: next, seq: ++sequence.current });
  };

  const clearScratchpad = async () => {
    const confirmed = await confirmDialog({
      title: "Clear scratchpad?",
      message: "This removes all text from your local scratchpad.",
      confirmLabel: "Clear",
      tone: "danger",
    });
    if (confirmed) scheduleSave("");
  };

  const togglePin = () => {
    if (pinPending.current) return;
    pinPending.current = true;
    const next = !pinned;
    setPinned(next);
    void api
      .setScratchpadPin(next)
      .catch(() => setPinned(!next))
      .finally(() => {
        pinPending.current = false;
      });
  };

  const handleFormatJson = () => {
    const res = formatJson(content, 2);
    if (res.ok) {
      scheduleSave(res.value);
      setStatus("Formatted JSON");
    } else {
      setStatus(res.error);
    }
  };

  const handleDecodeB64 = () => {
    const res = decodeBase64Utf8(content.trim());
    if (res.ok) {
      scheduleSave(res.value);
      setStatus("Decoded Base64");
    } else {
      setStatus(res.error);
    }
  };

  const handleSendToVault = () => {
    const trimmed = content.trim();
    if (!trimmed) return;
    const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
    void api
      .sendScratchpadToVault(`Scratchpad-${stamp}`, content)
      .then((doc) => {
        setStatus(`Saved to Vault: ${doc.name}`);
      })
      .catch((err) => setStatus(`Vault error: ${String(err)}`));
  };

  const words = content.trim() ? content.trim().split(/\s+/).length : 0;

  return (
    <div className="scratchpad-shell">
      <DialogHost />
      <AppContextMenu
        actions={[
          { label: "Format JSON", icon: Braces, run: handleFormatJson },
          { label: "Save as Vault note", icon: FilePlus, run: handleSendToVault },
          { label: pinned ? "Unpin window" : "Pin window", icon: Pin, run: togglePin },
        ]}
      />
      <header
        className="scratchpad-header"
        data-controls-side={localWindowControlsSide}
        onMouseDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
          void getCurrentWindow()
            .startDragging()
            .catch(() => undefined);
        }}
      >
        {localWindowControlsSide === "left" && (
          <WindowControls
            side="left"
            showMinimize={false}
            showMaximize={false}
            closeLabel="Hide scratchpad"
            closeTitle="Hide (Esc)"
            onClose={() => hide()}
          />
        )}
        <strong>Scratchpad</strong>
        <span className="scratchpad-meta">
          {words}w · {content.length}c
        </span>
        <div className="scratchpad-actions">
          <button
            type="button"
            className="aui-icon-btn"
            title="Format JSON"
            onClick={handleFormatJson}
          >
            <Braces size={13} />
          </button>
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            title="Decode Base64"
            onClick={handleDecodeB64}
          >
            B64
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title="Copy all"
            onClick={() =>
              void navigator.clipboard
                .writeText(content)
                .then(() => setStatus("Copied"))
                .catch(() => setStatus("Copy failed"))
            }
          >
            <Copy size={13} />
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title="Save as Vault note"
            onClick={handleSendToVault}
          >
            <FilePlus size={13} />
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title="Clear scratchpad"
            disabled={!loaded || !content}
            onClick={() => void clearScratchpad()}
          >
            <Trash2 size={13} />
          </button>
          <button
            type="button"
            className={`aui-icon-btn ${pinned ? "is-active" : ""}`}
            title={pinned ? "Unpin always on top" : "Pin always on top"}
            aria-pressed={pinned}
            onClick={togglePin}
          >
            <Pin size={13} />
          </button>
          {localWindowControlsSide === "right" && (
            <button
              type="button"
              className="aui-icon-btn"
              title="Hide (Esc)"
              onClick={() => hide()}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </header>
      <textarea
        className="scratchpad-editor"
        readOnly={!loaded}
        autoFocus
        spellCheck={false}
        placeholder="Jot down notes, paste JSON, snippets, or AI responses… (Esc to hide)"
        value={content}
        onChange={(e) => scheduleSave(e.target.value)}
      />
      <footer className="scratchpad-footer">
        <span>{status}</span>
        <span>{shortcutLabel}</span>
      </footer>
    </div>
  );
}
