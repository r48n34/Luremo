import { Copy, FolderOpen, Link, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatBytes } from "../../lib/mediaTools";
import { formatScreenshotTimestamp, getScreenshotModeLabel } from "../../lib/screenshot";
import { api } from "../../lib/tauri";
import type { ScreenshotHistoryItem } from "../../types";

interface ScreenshotLightboxProps {
  item: ScreenshotHistoryItem;
  onClose: () => void;
  onCopyImage: (item: ScreenshotHistoryItem) => void;
  onCopyPath: (item: ScreenshotHistoryItem) => void;
  onReveal: (item: ScreenshotHistoryItem) => void;
  onDelete: (item: ScreenshotHistoryItem, deleteFile: boolean) => Promise<void>;
}

export function ScreenshotLightbox({
  item,
  onClose,
  onCopyImage,
  onCopyPath,
  onReveal,
  onDelete,
}: ScreenshotLightboxProps) {
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteFile, setDeleteFile] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setSrc(null);

    async function load() {
      let failure: unknown = item.filePath
        ? "Screenshot file no longer exists on disk."
        : "No saved file or thumbnail is available.";
      if (item.filePath && item.fileExists) {
        try {
          return await api.getScreenshotPreview(item.id);
        } catch (err) {
          if (!active || !item.hasThumbnail) throw err;
          failure = err;
          setError(String(err));
        }
      }
      const thumb = await api.getScreenshotThumbnail(item.id);
      if (!thumb) throw failure;
      return thumb;
    }

    void load()
      .then((url) => {
        if (active) {
          setSrc(url);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(String(err));
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [item.fileExists, item.filePath, item.hasThumbnail, item.id]);

  useEffect(() => {
    const previous = document.activeElement;
    closeButton.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  return (
    <div
      className="ss-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={item.fileName}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === "Tab") {
          const controls = e.currentTarget.querySelectorAll<HTMLElement>(
            "button:enabled, input:enabled",
          );
          if (!controls?.length) return;
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (document.activeElement === (e.shiftKey ? first : last)) {
            e.preventDefault();
            (e.shiftKey ? last : first).focus();
          }
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ss-lightbox">
        <header className="ss-lightbox-head">
          <div className="ss-lightbox-title">
            <strong title={item.fileName}>{item.fileName}</strong>
            <span>
              {getScreenshotModeLabel(item.mode)} · {item.width} × {item.height} ·{" "}
              {item.format.toUpperCase()}
              {item.sizeBytes > 0 ? ` · ${formatBytes(item.sizeBytes)}` : ""}
            </span>
          </div>
          <button
            ref={closeButton}
            type="button"
            className="aui-icon-btn"
            aria-label="Close preview"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>

        <div className="ss-lightbox-stage">
          {loading && <div className="ss-lightbox-status">Loading preview…</div>}
          {!loading && !src && error && <div className="ss-lightbox-status is-error">{error}</div>}
          {!loading && src && (
            <img
              src={src}
              alt={item.fileName}
              className="ss-lightbox-img"
              onError={() => {
                setSrc(null);
                setError("Could not display this screenshot.");
              }}
            />
          )}
        </div>

        <footer className="ss-lightbox-foot">
          <div className="ss-lightbox-meta">
            <span>{formatScreenshotTimestamp(item.createdAt)}</span>
            {src && error && <span className="ss-missing-badge">Showing thumbnail · {error}</span>}
            {src && !item.filePath && <span>Thumbnail only · No saved file</span>}
            {item.filePath && (
              <code className="ss-lightbox-path" title={item.filePath}>
                {item.filePath}
              </code>
            )}
            {item.filePath && !item.fileExists && (
              <span className="ss-missing-badge">File missing on disk</span>
            )}
          </div>

          <div className="ss-lightbox-actions">
            {item.filePath && item.fileExists && (
              <>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => onCopyImage(item)}
                >
                  <Copy size={13} /> Copy image
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => onCopyPath(item)}
                >
                  <Link size={13} /> Copy path
                </button>
                <button type="button" className="aui-btn aui-btn-sm" onClick={() => onReveal(item)}>
                  <FolderOpen size={13} /> Reveal
                </button>
              </>
            )}

            {!confirmDelete ? (
              <button
                type="button"
                className="aui-btn aui-btn-sm aui-btn-danger"
                onClick={() => {
                  closeButton.current?.focus();
                  setConfirmDelete(true);
                }}
              >
                <Trash2 size={13} /> Delete
              </button>
            ) : (
              <div className="ss-inline-confirm">
                {item.filePath && item.fileExists && (
                  <label className="ss-check-inline">
                    <input
                      type="checkbox"
                      checked={deleteFile}
                      disabled={deleting}
                      onChange={(e) => setDeleteFile(e.target.checked)}
                    />
                    <span>Also delete file</span>
                  </label>
                )}
                <button
                  type="button"
                  className="aui-btn aui-btn-sm aui-btn-danger"
                  disabled={deleting}
                  onClick={async () => {
                    closeButton.current?.focus();
                    setDeleting(true);
                    await onDelete(item, deleteFile && item.fileExists);
                    setDeleting(false);
                  }}
                >
                  Confirm
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={deleting}
                  onClick={() => {
                    closeButton.current?.focus();
                    setDeleteFile(false);
                    setConfirmDelete(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
