import { listen } from "@tauri-apps/api/event";
import { FolderOpen, Plus, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { filterSupportedPaths, formatBytes } from "../../lib/mediaTools";
import { api } from "../../lib/tauri";
import { useLocal } from "../../lib/workbench";
import type { MediaFileInfo, MediaJobProgressEvent, MediaKind } from "../../types";

export interface QueuedMediaItem extends MediaFileInfo {
  status: "ready" | "running" | "done" | "error" | "cancelled";
  progress: number;
  outputPath: string | null;
  outputSize: number | null;
  jobError: string | null;
}

interface UseMediaQueueOptions {
  kind: MediaKind;
  acceptedExts: readonly string[];
  acceptedLabel: string;
  customFfmpegPath?: string;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
  onBusyChange?: (busy: boolean) => void;
}

export function useMediaQueue({
  kind,
  acceptedExts,
  acceptedLabel,
  customFfmpegPath,
  onNotify,
  onBusyChange,
}: UseMediaQueueOptions) {
  const [queue, setQueue] = useState<QueuedMediaItem[]>([]);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const isBusy = Boolean(runningJobId);

  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<MediaJobProgressEvent>("media-job-progress", (event) => {
      const payload = event.payload;
      if (payload.jobId !== activeJobIdRef.current) return;
      setQueue((prev) =>
        prev.map((item) =>
          item.path === payload.path
            ? {
                ...item,
                status: payload.status,
                progress: payload.progress,
                outputPath: payload.outputPath ?? item.outputPath,
                outputSize: payload.outputSize ?? item.outputSize,
                jobError: payload.error,
              }
            : item,
        ),
      );
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlisten = fn;
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const addPaths = useCallback(
    async (rawPaths: string[]) => {
      if (rawPaths.length === 0) return;
      if (activeJobIdRef.current) {
        onNotify("info", "Wait for the active batch to finish or cancel it before adding files.");
        return;
      }
      const { valid, rejected } = filterSupportedPaths(rawPaths, acceptedExts);
      if (rejected.length > 0) {
        onNotify(
          "error",
          `Skipped ${rejected.length} unsupported file(s). Accepted: ${acceptedLabel}.`,
        );
      }
      if (valid.length === 0) return;

      try {
        const probed = await api.probeMediaFiles(valid, kind, customFfmpegPath);
        setQueue((prev) => {
          const existing = new Set(prev.map((item) => item.path.toLowerCase()));
          const additions: QueuedMediaItem[] = [];
          for (const info of probed) {
            const key = info.path.toLowerCase();
            if (existing.has(key)) continue;
            existing.add(key);
            additions.push({
              ...info,
              status: info.error ? "error" : "ready",
              progress: 0,
              outputPath: null,
              outputSize: null,
              jobError: info.error,
            });
          }
          return [...prev, ...additions];
        });
      } catch (err) {
        onNotify("error", String(err));
      }
    },
    [acceptedExts, acceptedLabel, customFfmpegPath, kind, onNotify],
  );

  const resetForRun = useCallback((jobId: string) => {
    activeJobIdRef.current = jobId;
    setRunningJobId(jobId);
    setQueue((prev) =>
      prev.map((item) =>
        item.error
          ? item
          : {
              ...item,
              status: "ready",
              progress: 0,
              outputPath: null,
              outputSize: null,
              jobError: null,
            },
      ),
    );
  }, []);

  const finishRun = useCallback(() => {
    activeJobIdRef.current = null;
    setRunningJobId(null);
  }, []);

  const cancelJob = useCallback(async () => {
    const id = activeJobIdRef.current;
    if (!id) return;
    try {
      await api.cancelMediaJob(id);
    } catch (err) {
      onNotify("error", String(err));
    }
  }, [onNotify]);

  const removeItem = useCallback((path: string) => {
    setQueue((prev) => prev.filter((item) => item.path !== path));
  }, []);

  const clearQueue = useCallback(() => {
    setQueue([]);
  }, []);

  const readyItems = queue.filter((item) => !item.error);

  return {
    queue,
    readyItems,
    runningJobId,
    isBusy,
    addPaths,
    resetForRun,
    finishRun,
    cancelJob,
    removeItem,
    clearQueue,
  };
}

export function getFolderDisplayName(path: string | null, isCustom: boolean): string {
  if (!path) return "Downloads";
  const normalized = path.replace(/[\\/]+$/, "");
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  const tail = parts[parts.length - 1] ?? path;
  if (!isCustom) return `${tail} (default)`;
  return tail;
}

export function summarizeQueue(items: QueuedMediaItem[]): string {
  if (items.length === 0) return "No files added yet";
  const done = items.filter((item) => item.status === "done").length;
  const failed = items.filter((item) => item.status === "error").length;
  const cancelled = items.filter((item) => item.status === "cancelled").length;
  const running = items.filter((item) => item.status === "running").length;
  const ready = items.filter((item) => item.status === "ready").length;

  const parts: string[] = [];
  if (running > 0) parts.push(`${running} processing`);
  if (done > 0) parts.push(`${done} done`);
  if (failed > 0) parts.push(`${failed} failed`);
  if (cancelled > 0) parts.push(`${cancelled} cancelled`);
  if (ready > 0) parts.push(`${ready} ready`);
  return parts.join(" · ");
}

interface MediaFilesStageProps {
  ariaLabel: string;
  emptyIcon: ReactNode;
  emptyTitle: string;
  emptyFormats: string;
  isDragOver: boolean;
  items: QueuedMediaItem[];
  isBusy: boolean;
  revealTitle: string;
  minProgressBarWidth: number;
  renderDetail: (item: QueuedMediaItem) => string;
  renderRunningLabel: (item: QueuedMediaItem) => string;
  onBrowse: () => void;
  onClear: () => void;
  onRemove: (path: string) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

export function MediaFilesStage({
  ariaLabel,
  emptyIcon,
  emptyTitle,
  emptyFormats,
  isDragOver,
  items,
  isBusy,
  revealTitle,
  minProgressBarWidth,
  renderDetail,
  renderRunningLabel,
  onBrowse,
  onClear,
  onRemove,
  onNotify,
}: MediaFilesStageProps) {
  if (items.length === 0) {
    return (
      <button
        type="button"
        className={`media-dropzone ${isDragOver ? "is-drag-over" : ""}`}
        onClick={onBrowse}
        disabled={isBusy}
      >
        <span className="media-dropzone-icon" aria-hidden="true">
          {emptyIcon}
        </span>
        <span className="media-dropzone-copy">
          <strong>{emptyTitle}</strong>
          <small>{emptyFormats}</small>
          <small className="media-dropzone-sub">Local processing with no file size limit</small>
        </span>
        <span className="media-dropzone-btn" aria-hidden="true">
          <Upload size={13} /> Browse files
        </span>
      </button>
    );
  }

  const totalBytes = items.reduce((sum, item) => sum + (item.sizeBytes || 0), 0);

  return (
    <section
      className={`media-queue-panel ${isDragOver ? "is-drag-over" : ""}`}
      aria-label={ariaLabel}
    >
      <div className="media-queue-head">
        <div className="media-queue-summary">
          <strong>
            {items.length} {items.length === 1 ? "file" : "files"}
          </strong>
          {totalBytes > 0 && <span>{formatBytes(totalBytes)}</span>}
        </div>
        <div className="media-queue-head-actions">
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            disabled={isBusy}
            onClick={onBrowse}
          >
            <Plus size={13} /> Add files
          </button>
          <button
            type="button"
            className="media-text-btn"
            disabled={isBusy}
            onClick={onClear}
          >
            Clear
          </button>
        </div>
      </div>

      <div className="media-queue-list">
        {items.map((item) => (
          <div className={`media-queue-row is-${item.status}`} key={item.path}>
            <div className="media-queue-meta">
              <strong title={item.path}>{item.name}</strong>
              <small>{renderDetail(item)}</small>
              {item.jobError && item.status !== "cancelled" && (
                <span className="media-queue-error">{item.jobError}</span>
              )}
            </div>

            <div className="media-queue-right">
              <span className={`media-status-text is-${item.status}`}>
                {item.status === "ready"
                  ? "Ready"
                  : item.status === "running"
                    ? renderRunningLabel(item)
                    : item.status === "done"
                      ? "Done"
                      : item.status === "cancelled"
                        ? "Cancelled"
                        : "Error"}
              </span>
              {item.outputPath && (
                <button
                  type="button"
                  className="aui-icon-btn"
                  title={revealTitle}
                  aria-label={revealTitle}
                  onClick={() =>
                    void api
                      .revealMediaInOs(item.outputPath!)
                      .catch((err) => onNotify("error", String(err)))
                  }
                >
                  <FolderOpen size={14} />
                </button>
              )}
              <button
                type="button"
                className="aui-icon-btn"
                title="Remove from queue"
                aria-label={`Remove ${item.name}`}
                disabled={isBusy}
                onClick={() => onRemove(item.path)}
              >
                <X size={14} />
              </button>
            </div>

            {item.status === "running" && (
              <div className="media-row-progress" aria-hidden="true">
                <div style={{ width: `${Math.max(minProgressBarWidth, item.progress)}%` }} />
              </div>
            )}
          </div>
        ))}
      </div>

      {isDragOver && (
        <div className="media-drop-hint-bar">Release to add files to queue</div>
      )}
    </section>
  );
}

export function useMediaOutputDir(
  storageKey: string,
  onNotify: (kind: "info" | "success" | "error", text: string) => void,
) {
  const [customDir, setCustomDir] = useLocal<string>(storageKey, "");
  const [defaultDir, setDefaultDir] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void api
      .getDefaultMediaOutputDir()
      .then((dir) => {
        if (active) setDefaultDir(dir);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const effectiveDir = customDir.trim() || defaultDir || null;
  const isCustom = Boolean(customDir.trim());

  const pickOutputDir = useCallback(async () => {
    try {
      const dir = await api.pickFolder("Select Export Folder");
      if (dir) setCustomDir(dir);
    } catch (err) {
      onNotify("error", String(err));
    }
  }, [onNotify, setCustomDir]);

  const resetOutputDir = useCallback(() => {
    setCustomDir("");
  }, [setCustomDir]);

  const openOutputDir = useCallback(async () => {
    if (!effectiveDir) return;
    try {
      await api.openFolderInExplorer(effectiveDir);
    } catch (err) {
      onNotify("error", String(err));
    }
  }, [effectiveDir, onNotify]);

  return {
    effectiveDir,
    defaultDir,
    isCustom,
    pickOutputDir,
    resetOutputDir,
    openOutputDir,
  };
}

interface MediaOutputControlProps {
  outputDir: string | null;
  isCustom: boolean;
  overwrite: boolean;
  disabled: boolean;
  onPickOutputDir: () => void;
  onResetOutputDir: () => void;
  onOpenOutputDir: () => void;
  onChangeOverwrite: (next: boolean) => void;
}

export function MediaOutputControl({
  outputDir,
  isCustom,
  overwrite,
  disabled,
  onPickOutputDir,
  onResetOutputDir,
  onOpenOutputDir,
  onChangeOverwrite,
}: MediaOutputControlProps) {
  const folderName = getFolderDisplayName(outputDir, isCustom);

  return (
    <div className="media-inspector-group">
      <span className="media-inspector-label">Save to</span>
      <div className="media-dest-line">
        <span className="media-dest-path" title={outputDir ?? "Downloads folder"}>
          {folderName}
        </span>
        <div className="media-dest-actions">
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            disabled={disabled}
            onClick={onPickOutputDir}
          >
            Choose…
          </button>
          {outputDir && (
            <button
              type="button"
              className="aui-icon-btn"
              title="Open export folder"
              aria-label="Open export folder"
              onClick={onOpenOutputDir}
            >
              <FolderOpen size={14} />
            </button>
          )}
        </div>
      </div>
      {isCustom && (
        <button
          type="button"
          className="media-text-btn media-reset-dest"
          disabled={disabled}
          onClick={onResetOutputDir}
        >
          Reset to Downloads
        </button>
      )}
      <label className="media-check">
        <input
          type="checkbox"
          checked={overwrite}
          disabled={disabled}
          onChange={(e) => onChangeOverwrite(e.target.checked)}
        />
        <span>Overwrite existing files</span>
      </label>
    </div>
  );
}

interface MediaSubmitBarProps {
  summary: string;
  isBusy: boolean;
  submitDisabled: boolean;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: () => void;
}

export function MediaSubmitBar({
  summary,
  isBusy,
  submitDisabled,
  submitLabel,
  onCancel,
  onSubmit,
}: MediaSubmitBarProps) {
  return (
    <div className="media-inspector-footer">
      <span className="media-inspector-summary">{summary}</span>
      {isBusy ? (
        <button
          type="button"
          className="aui-btn aui-btn-danger media-submit-btn"
          onClick={onCancel}
        >
          <X size={14} /> Cancel
        </button>
      ) : (
        <button
          type="button"
          className="aui-btn aui-btn-primary media-submit-btn"
          disabled={submitDisabled}
          onClick={onSubmit}
        >
          {submitLabel}
        </button>
      )}
    </div>
  );
}
