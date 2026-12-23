import { Copy, FolderOpen, Link, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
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
  onDelete: (item: ScreenshotHistoryItem, deleteFile: boolean) => void;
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

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setSrc(null);

    const load = item.filePath && item.fileExists
      ? api.getScreenshotPreview(item.id)
      : api.getScreenshotThumbnail(item.id).then((thumb) => {
          if (!thumb) {
            throw new Error(
              item.filePath
                ? "Screenshot file no longer exists on disk."
                : "Clipboard-only capture (no saved file).",
            );
          }
          return thumb;
        });

    void load
      .then((url) => {
        if (active) {
          setSrc(url);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(String(err));
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [item.fileExists, item.filePath, item.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="ss-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={item.fileName}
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
          {!loading && error && (
            <div className="ss-lightbox-status is-error">{error}</div>
          )}
          {!loading && src && (
            <img src={src} alt={item.fileName} className="ss-lightbox-img" />
          )}
        </div>

        <footer className="ss-lightbox-foot">
          <div className="ss-lightbox-meta">
            <span>{formatScreenshotTimestamp(item.createdAt)}</span>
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
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => onReveal(item)}
                >
                  <FolderOpen size={13} /> Reveal
                </button>
              </>
            )}

            {!confirmDelete ? (
              <button
                type="button"
                className="aui-btn aui-btn-sm aui-btn-danger"
                onClick={() => setConfirmDelete(true)}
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
                      onChange={(e) => setDeleteFile(e.target.checked)}
                    />
                    <span>Also delete file</span>
                  </label>
                )}
                <button
                  type="button"
                  className="aui-btn aui-btn-sm aui-btn-danger"
                  onClick={() => {
                    onDelete(item, deleteFile);
                    onClose();
                  }}
                >
                  Confirm
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => setConfirmDelete(false)}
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
