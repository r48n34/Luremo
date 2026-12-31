import "../../styles/screenshot.css";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Crop, Download, Eye, Loader2, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { applyRadiusToRoot, readStoredBorderRadius } from "../../lib/appearance";
import { stripFileExtension } from "../../lib/screenshot";
import { localWindowControlsSide } from "../../lib/platform";
import { api } from "../../lib/tauri";
import { AppContextMenu } from "../Layout/AppContextMenu";
import type { PinnedScreenshotPayload, ThemeMode } from "../../types";

interface PinnedScreenshotWindowProps {
  pinId: string;
}

export function PinnedScreenshotWindow({ pinId }: PinnedScreenshotWindowProps) {
  const [payload, setPayload] = useState<PinnedScreenshotPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [opacity, setOpacity] = useState(1);
  const [hud, setHud] = useState<string | null>(null);
  const [opacityOpen, setOpacityOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const baseSizeRef = useRef<{ w: number; h: number }>({ w: 480, h: 320 });
  const zoomRef = useRef(1);
  const opacityRef = useRef(1);
  const hudTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    opacityRef.current = opacity;
  }, [opacity]);

  const flashHud = useCallback((text: string) => {
    setHud(text);
    window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => setHud(null), 1100);
  }, []);

  useEffect(() => {
    applyRadiusToRoot(document.documentElement, readStoredBorderRadius());
    const onStorage = (event: StorageEvent) => {
      if (event.key === "rbox.look") {
        applyRadiusToRoot(document.documentElement, readStoredBorderRadius());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    let active = true;
    let unlistenTheme: (() => void) | undefined;

    const applyTheme = (theme: ThemeMode) => {
      document.documentElement.dataset.theme = theme === "paper" ? "light" : theme;
      document.documentElement.dataset.palette = theme;
    };

    void api
      .getSettings()
      .then((s) => {
        if (active) applyTheme(s.theme);
      })
      .catch(() => undefined);

    void listen<ThemeMode>("rbox-theme-updated", (e) => {
      if (active) applyTheme(e.payload);
    }).then((fn) => {
      if (!active) return fn();
      unlistenTheme = fn;
    });

    void api
      .getPinnedScreenshot(pinId)
      .then((data) => {
        if (!active) return;
        setPayload(data);
        baseSizeRef.current = {
          w: data.initialWidth || Math.max(1, data.width),
          h: data.initialHeight || Math.max(1, data.height),
        };
      })
      .catch((err) => {
        if (active) setError(String(err));
      });

    return () => {
      active = false;
      unlistenTheme?.();
      window.clearTimeout(hudTimerRef.current);
    };
  }, [pinId]);

  const handleClose = useCallback(() => {
    void getCurrentWindow().close();
  }, []);

  const handleCopy = useCallback(() => {
    void api
      .copyPinnedScreenshot(pinId)
      .then(() => flashHud("Copied"))
      .catch((err) => flashHud(String(err)));
  }, [flashHud, pinId]);

  const [beautifying, setBeautifying] = useState(false);
  const beautifyingRef = useRef(false);

  const handleCopyBeautified = useCallback(() => {
    if (beautifyingRef.current) return;
    beautifyingRef.current = true;
    setBeautifying(true);
    void api
      .copyPinnedScreenshotBeautified(pinId)
      .then(() => flashHud("Beautified copied"))
      .catch((err) => flashHud(String(err)))
      .finally(() => {
        beautifyingRef.current = false;
        setBeautifying(false);
      });
  }, [flashHud, pinId]);

  const handleSaveAs = useCallback(async () => {
    if (!payload) return;
    try {
      const defaultName = `${stripFileExtension(payload.title)}.png`;
      const dest = await api.pickSaveFile("Save Pinned Screenshot", defaultName, [
        { name: "PNG Image", extensions: ["png"] },
      ]);
      if (!dest) return;
      await api.savePinnedScreenshotAs(pinId, dest);
      flashHud("Saved");
    } catch (err) {
      flashHud(String(err));
    }
  }, [flashHud, payload, pinId]);

  const handleEdit = useCallback(() => {
    void api
      .editPinnedScreenshot(pinId)
      .then(() => flashHud("Opened in editor"))
      .catch((err) => flashHud(String(err)));
  }, [flashHud, pinId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleClose();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        handleCopyBeautified();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        e.preventDefault();
        handleCopy();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveAs();
      } else if (e.key === "0") {
        e.preventDefault();
        setZoom(1);
        setOpacity(1);
        void api.resizePinnedWindow(baseSizeRef.current.w, baseSizeRef.current.h);
        flashHud("100%");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flashHud, handleClose, handleCopy, handleCopyBeautified, handleSaveAs]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.target instanceof Element && e.target.closest('[role="menu"]')) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 1 : -1;
      if (e.ctrlKey) {
        const next = Math.min(
          1,
          Math.max(0.2, Math.round((opacityRef.current + delta * 0.1) * 10) / 10),
        );
        opacityRef.current = next;
        setOpacity(next);
        flashHud(`Opacity ${Math.round(next * 100)}%`);
        return;
      }
      const factor = delta > 0 ? 1.12 : 1 / 1.12;
      const nextZoom = Math.min(4, Math.max(0.25, Math.round(zoomRef.current * factor * 100) / 100));
      zoomRef.current = nextZoom;
      setZoom(nextZoom);
      const w = baseSizeRef.current.w * nextZoom;
      const h = baseSizeRef.current.h * nextZoom;
      void api.resizePinnedWindow(w, h);
      flashHud(`${Math.round(nextZoom * 100)}%`);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [flashHud]);

  const handleDragStart = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest(".ss-pin-bar, .ss-pin-opacity")) return;
    void getCurrentWindow().startDragging();
  };

  return (
    <div
      ref={rootRef}
      className="ss-pin-root"
      style={{ opacity }}
      onMouseDown={handleDragStart}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest(".ss-pin-bar, .ss-pin-opacity")) return;
        handleClose();
      }}
      title="Drag to move · Scroll to zoom · Ctrl+Scroll for opacity · 0 to reset · Double-click or Esc to close"
    >
      <AppContextMenu
        actions={[
          { label: "Copy image", icon: Copy, shortcut: "Ctrl+C", run: handleCopy },
          {
            label: "Copy beautified",
            icon: Sparkles,
            shortcut: "Ctrl+Shift+C",
            run: handleCopyBeautified,
          },
          { label: "Save as PNG", icon: Download, shortcut: "Ctrl+S", run: handleSaveAs },
          { label: "Edit image", icon: Crop, run: handleEdit },
        ]}
      />
      {payload ? (
        <img
          src={payload.dataUrl}
          alt={payload.title}
          className="ss-pin-img"
          draggable={false}
        />
      ) : error ? (
        <div className="ss-pin-status">{error}</div>
      ) : (
        <div className="ss-pin-status">Loading…</div>
      )}

      <div
        className="ss-pin-bar"
        data-controls-side={localWindowControlsSide}
        role="toolbar"
        aria-label="Pinned screenshot actions"
      >
        {localWindowControlsSide === "left" && (
          <button
            type="button"
            className="ss-pin-btn is-danger"
            title="Close (Esc / double-click)"
            aria-label="Close pinned screenshot"
            onClick={handleClose}
          >
            <X size={13} />
          </button>
        )}
        <button
          type="button"
          className="ss-pin-btn"
          title="Copy image (Ctrl+C)"
          aria-label="Copy image"
          onClick={handleCopy}
        >
          <Copy size={13} />
        </button>
        <button
          type="button"
          className="ss-pin-btn"
          title="Copy beautified (Ctrl+Shift+C)"
          aria-label="Copy beautified"
          disabled={beautifying}
          onClick={handleCopyBeautified}
        >
          {beautifying ? (
            <Loader2 size={13} className="spin" aria-hidden="true" />
          ) : (
            <Sparkles size={13} />
          )}
        </button>
        <button
          type="button"
          className="ss-pin-btn"
          title="Save as PNG (Ctrl+S)"
          aria-label="Save as PNG"
          onClick={() => void handleSaveAs()}
        >
          <Download size={13} />
        </button>
        <button
          type="button"
          className="ss-pin-btn"
          title="Edit in Fast Image Editor"
          aria-label="Edit in Fast Image Editor"
          onClick={handleEdit}
        >
          <Crop size={13} />
        </button>
        <button
          type="button"
          className={`ss-pin-btn ${opacityOpen ? "is-active" : ""}`}
          title="Adjust opacity (or Ctrl+Scroll)"
          aria-label="Adjust opacity"
          onClick={() => setOpacityOpen((v) => !v)}
        >
          <Eye size={13} />
        </button>
        {localWindowControlsSide === "right" && (
          <button
            type="button"
            className="ss-pin-btn is-danger"
            title="Close (Esc / double-click)"
            aria-label="Close pinned screenshot"
            onClick={handleClose}
          >
            <X size={13} />
          </button>
        )}
      </div>

      {opacityOpen && (
        <div
          className="ss-pin-opacity"
          data-controls-side={localWindowControlsSide}
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <input
            type="range"
            min={20}
            max={100}
            step={5}
            value={Math.round(opacity * 100)}
            aria-label="Pinned window opacity"
            onChange={(e) => {
              const next = Number(e.target.value) / 100;
              setOpacity(next);
              flashHud(`Opacity ${Math.round(next * 100)}%`);
            }}
          />
          <span>{Math.round(opacity * 100)}%</span>
        </div>
      )}

      {hud && <div className="ss-pin-hud">{hud}</div>}
    </div>
  );
}
