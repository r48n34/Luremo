import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  ExternalLink,
  FolderOpen,
  Link,
  Loader2,
  Minus,
  Pencil,
  Pin,
  Plus,
  QrCode,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatBytes } from "../../lib/mediaTools";
import {
  clampLightboxZoom,
  formatExt,
  formatHistoryFormatsSummary,
  formatScreenshotTimestamp,
  getFormatLabel,
  getScreenshotModeLabel,
  stepLightboxIndex,
  stripFileExtension,
  totalHistoryItemBytes,
} from "../../lib/screenshot";
import { api, isSafeHttpUrl } from "../../lib/tauri";
import type { QrDecodedItem, ScreenshotFormat, ScreenshotHistoryItem } from "../../types";

interface ScreenshotLightboxProps {
  item: ScreenshotHistoryItem;
  items: readonly ScreenshotHistoryItem[];
  activeIndex: number;
  onNavigate: (id: string) => void;
  onClose: () => void;
  onCopyImage: (item: ScreenshotHistoryItem) => void;
  onCopyBeautified?: (item: ScreenshotHistoryItem) => void;
  beautifying?: boolean;
  onCopyPath: (item: ScreenshotHistoryItem, format?: ScreenshotFormat) => void;
  onReveal: (item: ScreenshotHistoryItem, format?: ScreenshotFormat) => void;
  onPinToScreen: (item: ScreenshotHistoryItem) => void;
  onToggleFavorite: (item: ScreenshotHistoryItem) => void;
  onRename: (item: ScreenshotHistoryItem, newStem: string) => Promise<boolean>;
  onEditImage?: (filePath: string) => void;
  onDelete: (item: ScreenshotHistoryItem, deleteFile: boolean) => Promise<void>;
  onNotify?: (kind: "info" | "success" | "error", text: string) => void;
}

export function ScreenshotLightbox({
  item,
  items,
  activeIndex,
  onNavigate,
  onClose,
  onCopyImage,
  onCopyBeautified,
  beautifying = false,
  onCopyPath,
  onReveal,
  onPinToScreen,
  onToggleFavorite,
  onRename,
  onEditImage,
  onDelete,
  onNotify,
}: ScreenshotLightboxProps) {
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteFile, setDeleteFile] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Zoom & pan state
  const [zoom, setZoom] = useState<number>(1);
  const [fitMode, setFitMode] = useState(true);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; px: number; py: number; pointerId: number } | null>(
    null,
  );
  const wheelStateRef = useRef({ src: null as string | null, fitMode: true, zoom: 1 });
  useEffect(() => {
    wheelStateRef.current = { src, fitMode, zoom };
  }, [fitMode, src, zoom]);

  // Inline rename state
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const renameInputRef = useRef<HTMLInputElement>(null);

  // QR scan state
  const [scanningQr, setScanningQr] = useState(false);
  const [qrResults, setQrResults] = useState<QrDecodedItem[] | null>(null);

  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setSrc(null);
    setConfirmDelete(false);
    setDeleteFile(false);
    setRenaming(false);
    setQrResults(null);
    setZoom(1);
    setFitMode(true);
    setPan({ x: 0, y: 0 });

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

  useEffect(() => {
    if (renaming) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renaming]);

  const extraFiles = item.extraFiles ?? [];
  const allSavedFiles = [
    ...(item.filePath
      ? [
          {
            filePath: item.filePath,
            fileName: item.fileName,
            format: item.format,
            sizeBytes: item.sizeBytes,
            fileExists: item.fileExists,
            isPrimary: true,
          },
        ]
      : []),
    ...extraFiles.map((ef) => ({ ...ef, isPrimary: false })),
  ];
  const anyExistingFile = allSavedFiles.some((f) => f.fileExists);
  const totalBytes = totalHistoryItemBytes(item);
  const formatSummary = formatHistoryFormatsSummary(item);
  const canNavigate = items.length > 1 && activeIndex >= 0;

  const setZoomLevel = (next: number) => {
    const clamped = clampLightboxZoom(next);
    setFitMode(false);
    setZoom(clamped);
  };

  const resetFit = () => {
    setFitMode(true);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const cur = wheelStateRef.current;
      if (!cur.src) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      const base = cur.fitMode ? 1 : cur.zoom;
      const clamped = clampLightboxZoom(base * factor);
      setFitMode(false);
      setZoom(clamped);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const navigateStep = (delta: -1 | 1) => {
    if (!canNavigate) return;
    const nextIdx = stepLightboxIndex(items.length, activeIndex, delta);
    if (nextIdx >= 0 && items[nextIdx]) {
      onNavigate(items[nextIdx].id);
    }
  };

  const handleScanQr = () => {
    if (scanningQr) return;
    setScanningQr(true);
    void api
      .scanScreenshotQr(item.id)
      .then((codes) => {
        setQrResults(codes);
        if (codes.length === 0) {
          onNotify?.("info", "No QR code found in this screenshot.");
        } else {
          onNotify?.("success", `Found ${codes.length} QR code${codes.length === 1 ? "" : "s"}`);
        }
      })
      .catch((err) => onNotify?.("error", String(err)))
      .finally(() => setScanningQr(false));
  };

  const submitRename = async () => {
    const trimmed = renameDraft.trim();
    if (!trimmed || renameBusy) {
      setRenaming(false);
      return;
    }
    setRenameBusy(true);
    const ok = await onRename(item, trimmed);
    setRenameBusy(false);
    if (ok) setRenaming(false);
  };

  return (
    <div
      className="ss-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={item.fileName}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement) {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setRenaming(false);
          }
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          navigateStep(-1);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          navigateStep(1);
        } else if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          setZoomLevel(zoom * 1.25);
        } else if (e.key === "-") {
          e.preventDefault();
          setZoomLevel(zoom / 1.25);
        } else if (e.key === "0") {
          e.preventDefault();
          resetFit();
        } else if (e.key === "1") {
          e.preventDefault();
          setZoomLevel(1);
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
            {renaming ? (
              <form
                className="ss-rename-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitRename();
                }}
              >
                <input
                  ref={renameInputRef}
                  className="aui-input ss-rename-input"
                  value={renameDraft}
                  disabled={renameBusy}
                  aria-label="New filename"
                  onChange={(e) => setRenameDraft(e.target.value)}
                />
                <span className="ss-rename-ext">.{formatExt(item.format)}</span>
                <button type="submit" className="aui-btn aui-btn-sm aui-btn-primary" disabled={renameBusy}>
                  Save
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={renameBusy}
                  onClick={() => setRenaming(false)}
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div className="ss-lightbox-title-row">
                <strong title={item.fileName}>{item.fileName}</strong>
                {canNavigate && (
                  <span className="ss-lightbox-counter">
                    {activeIndex + 1} / {items.length}
                  </span>
                )}
              </div>
            )}
            <span>
              {getScreenshotModeLabel(item.mode)} · {item.width} × {item.height} · {formatSummary}
              {totalBytes > 0 ? ` · ${formatBytes(totalBytes)}` : ""}
            </span>
          </div>

          <div className="ss-lightbox-head-actions">
            <button
              type="button"
              className={`aui-icon-btn ${item.pinned ? "is-starred" : ""}`}
              title={item.pinned ? "Remove from favorites" : "Add to favorites"}
              aria-label={item.pinned ? "Remove from favorites" : "Add to favorites"}
              aria-pressed={Boolean(item.pinned)}
              onClick={() => onToggleFavorite(item)}
            >
              <Star size={15} fill={item.pinned ? "currentColor" : "none"} />
            </button>
            <button
              type="button"
              className="aui-icon-btn"
              title="Rename screenshot"
              aria-label="Rename screenshot"
              onClick={() => {
                setRenameDraft(stripFileExtension(item.fileName));
                setRenaming(true);
              }}
            >
              <Pencil size={14} />
            </button>
            <button
              ref={closeButton}
              type="button"
              className="aui-icon-btn"
              aria-label="Close preview"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {qrResults && (
          <div className="ss-qr-banner" role="region" aria-label="Scanned QR codes">
            <div className="ss-qr-banner-head">
              <QrCode size={14} />
              <strong>
                {qrResults.length === 0
                  ? "No QR code detected"
                  : `${qrResults.length} QR code${qrResults.length === 1 ? "" : "s"} found`}
              </strong>
              <button
                type="button"
                className="aui-icon-btn"
                aria-label="Close QR results"
                onClick={() => setQrResults(null)}
              >
                <X size={13} />
              </button>
            </div>
            {qrResults.length > 0 && (
              <div className="ss-qr-list">
                {qrResults.map((code, idx) => (
                  <div key={`${idx}-${code.text}`} className="ss-qr-item">
                    <code className="ss-qr-text" title={code.text}>
                      {code.text}
                    </code>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => {
                        void api
                          .copyScreenshotText(code.text)
                          .then(() => onNotify?.("success", "QR text copied"))
                          .catch(() => {
                            void navigator.clipboard
                              ?.writeText(code.text)
                              .then(() => onNotify?.("success", "QR text copied"))
                              .catch(() => onNotify?.("error", "Could not copy QR text"));
                          });
                      }}
                    >
                      <Copy size={12} /> Copy
                    </button>
                    {isSafeHttpUrl(code.text) && (
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        onClick={() => void api.openExternalUrl(code.text)}
                      >
                        <ExternalLink size={12} /> Open
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div
          ref={stageRef}
          className={`ss-lightbox-stage ${!fitMode ? "is-pannable" : ""}`}
          onPointerDown={(e) => {
            if (fitMode || e.button !== 0) return;
            if ((e.target as HTMLElement).closest("button")) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            dragRef.current = {
              x: e.clientX,
              y: e.clientY,
              px: pan.x,
              py: pan.y,
              pointerId: e.pointerId,
            };
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d || d.pointerId !== e.pointerId) return;
            setPan({ x: d.px + (e.clientX - d.x), y: d.py + (e.clientY - d.y) });
          }}
          onPointerUp={(e) => {
            if (dragRef.current?.pointerId === e.pointerId) {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
              dragRef.current = null;
            }
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          onDoubleClick={(e) => {
            if (!src) return;
            if ((e.target as HTMLElement).closest("button")) return;
            if (fitMode) {
              setZoomLevel(1);
            } else {
              resetFit();
            }
          }}
        >
          {loading && <div className="ss-lightbox-status">Loading preview…</div>}
          {!loading && !src && error && <div className="ss-lightbox-status is-error">{error}</div>}
          {!loading && src && (
            <img
              src={src}
              alt={item.fileName}
              draggable={false}
              className={`ss-lightbox-img ${fitMode ? "is-fit" : "is-zoomed"}`}
              style={
                fitMode
                  ? undefined
                  : {
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    }
              }
              onError={() => {
                setSrc(null);
                setError("Could not display this screenshot.");
              }}
            />
          )}

          {canNavigate && (
            <>
              <button
                type="button"
                className="ss-lightbox-nav is-prev"
                aria-label="Previous screenshot"
                title="Previous (←)"
                onClick={(e) => {
                  e.stopPropagation();
                  navigateStep(-1);
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <ChevronLeft size={20} />
              </button>
              <button
                type="button"
                className="ss-lightbox-nav is-next"
                aria-label="Next screenshot"
                title="Next (→)"
                onClick={(e) => {
                  e.stopPropagation();
                  navigateStep(1);
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <ChevronRight size={20} />
              </button>
            </>
          )}

          {src && (
            <div
              className="ss-lightbox-zoom-hud"
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="ss-zoom-btn"
                title="Zoom out (-)"
                aria-label="Zoom out"
                onClick={() => setZoomLevel((fitMode ? 1 : zoom) / 1.25)}
              >
                <Minus size={12} />
              </button>
              <button
                type="button"
                className={`ss-zoom-btn ${fitMode ? "is-active" : ""}`}
                title="Fit to window (0)"
                onClick={resetFit}
              >
                Fit
              </button>
              <button
                type="button"
                className={`ss-zoom-btn ${!fitMode && Math.abs(zoom - 1) < 0.01 ? "is-active" : ""}`}
                title="Actual size (100%)"
                onClick={() => setZoomLevel(1)}
              >
                {fitMode ? "100%" : `${Math.round(zoom * 100)}%`}
              </button>
              <button
                type="button"
                className="ss-zoom-btn"
                title="Zoom in (+)"
                aria-label="Zoom in"
                onClick={() => setZoomLevel((fitMode ? 1 : zoom) * 1.25)}
              >
                <Plus size={12} />
              </button>
            </div>
          )}
        </div>

        <footer className="ss-lightbox-foot">
          <div className="ss-lightbox-meta">
            <span>{formatScreenshotTimestamp(item.createdAt)}</span>
            {src && error && <span className="ss-missing-badge">Showing thumbnail · {error}</span>}
            {src && !item.filePath && <span>Thumbnail only · No saved file</span>}
            {extraFiles.length === 0 && item.filePath && (
              <code className="ss-lightbox-path" title={item.filePath}>
                {item.filePath}
              </code>
            )}
            {extraFiles.length === 0 && item.filePath && !item.fileExists && (
              <span className="ss-missing-badge">File missing on disk</span>
            )}
            {extraFiles.length > 0 && (
              <div className="ss-lightbox-files" aria-label="Saved image formats">
                {allSavedFiles.map((file) => (
                  <div key={`${file.format}-${file.filePath}`} className="ss-lightbox-file-row">
                    <span className="ss-fmt-badge">{getFormatLabel(file.format)}</span>
                    <code className="ss-lightbox-file-name" title={file.filePath}>
                      {file.fileName}
                    </code>
                    <span className="ss-lightbox-file-size">
                      {file.fileExists ? formatBytes(file.sizeBytes) : "Missing"}
                    </span>
                    {file.fileExists && (
                      <div className="ss-lightbox-file-actions">
                        <button
                          type="button"
                          className="aui-icon-btn"
                          title={`Copy ${getFormatLabel(file.format)} file path`}
                          aria-label={`Copy ${getFormatLabel(file.format)} file path`}
                          onClick={() => onCopyPath(item, file.format)}
                        >
                          <Link size={12} />
                        </button>
                        <button
                          type="button"
                          className="aui-icon-btn"
                          title={`Reveal ${getFormatLabel(file.format)} file in folder`}
                          aria-label={`Reveal ${getFormatLabel(file.format)} file in folder`}
                          onClick={() => onReveal(item, file.format)}
                        >
                          <FolderOpen size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="ss-lightbox-actions">
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              onClick={() => onPinToScreen(item)}
            >
              <Pin size={13} /> Pin
            </button>
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              disabled={scanningQr}
              onClick={handleScanQr}
            >
              <QrCode size={13} /> {scanningQr ? "Scanning…" : "Scan QR"}
            </button>
            {item.filePath && item.fileExists && (
              <>
                {onEditImage && (
                  <button
                    type="button"
                    className="aui-btn aui-btn-primary aui-btn-sm"
                    onClick={() => {
                      const path = item.filePath!;
                      onClose();
                      onEditImage(path);
                    }}
                  >
                    <Crop size={13} /> Edit
                  </button>
                )}
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => onCopyImage(item)}
                >
                  <Copy size={13} /> Copy image
                </button>
                {onCopyBeautified && (
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    disabled={beautifying}
                    onClick={() => onCopyBeautified(item)}
                  >
                    {beautifying ? (
                      <Loader2 size={13} className="spin" aria-hidden="true" />
                    ) : (
                      <Sparkles size={13} />
                    )}{" "}
                    {beautifying ? "Beautifying…" : "Copy beautified"}
                  </button>
                )}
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
                {anyExistingFile && (
                  <label className="ss-check-inline">
                    <input
                      type="checkbox"
                      checked={deleteFile}
                      disabled={deleting}
                      onChange={(e) => setDeleteFile(e.target.checked)}
                    />
                    <span>
                      {allSavedFiles.length > 1
                        ? `Also delete ${allSavedFiles.filter((f) => f.fileExists).length} files`
                        : "Also delete file"}
                    </span>
                  </label>
                )}
                <button
                  type="button"
                  className="aui-btn aui-btn-sm aui-btn-danger"
                  disabled={deleting}
                  onClick={async () => {
                    closeButton.current?.focus();
                    setDeleting(true);
                    await onDelete(item, deleteFile && anyExistingFile);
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
