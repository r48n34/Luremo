import { listen } from "@tauri-apps/api/event";
import {
  FolderOpen,
  Minimize2,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  IMAGE_ACCEPTED_EXTS,
  filterSupportedPaths,
  formatBytes,
  formatSavings,
} from "../../lib/mediaTools";
import { api } from "../../lib/tauri";
import type {
  ImageMetadataReport,
  ImageOptimizePreviewResult,
  OptimizerItemResult,
} from "../../types";
import { MediaOutputControl, MediaSubmitBar, useMediaOutputDir } from "./MediaShared";

interface ImageOptimizerToolProps {
  isDragOver: boolean;
  registerDropHandler: (handler: (paths: string[]) => void) => void;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

interface OptQueueRow {
  path: string;
  name: string;
  sizeBytes: number;
  status: "ready" | "running" | "done" | "error" | "cancelled";
  outputPath: string | null;
  outputSize: number | null;
  error: string | null;
}

const TARGET_PRESETS = [100, 200, 500, 1024, 8192] as const;

export function ImageOptimizerTool({
  isDragOver,
  registerDropHandler,
  onBusyChange,
  onNotify,
}: ImageOptimizerToolProps) {
  const [mode, setMode] = useState<"smart" | "target" | "scrub">("smart");
  const [pngLossy, setPngLossy] = useState(true);
  const [pngColors, setPngColors] = useState(128);
  const [oxipngLevel, setOxipngLevel] = useState(2);
  const [jpegQuality, setJpegQuality] = useState(78);
  const [stripMetadata, setStripMetadata] = useState(true);
  const [targetKb, setTargetKb] = useState(250);
  const [allowDownscale, setAllowDownscale] = useState(true);
  const [overwrite, setOverwrite] = useState(false);

  const [queue, setQueue] = useState<OptQueueRow[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const activeJobRef = useRef<string | null>(null);

  const [preview, setPreview] = useState<ImageOptimizePreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewStale, setPreviewStale] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [metadata, setMetadata] = useState<ImageMetadataReport | null>(null);
  const previewSeqRef = useRef(0);
  const metaSeqRef = useRef(0);
  const hasPreviewRef = useRef(false);

  const exportDir = useMediaOutputDir("media.optimizerOutputDir", onNotify);
  const isBusy = Boolean(busyJobId);

  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<{
      jobId: string;
      path: string;
      status: OptQueueRow["status"];
      outputPath: string | null;
      outputSize: number | null;
      error: string | null;
    }>("image-optimizer-progress", (event) => {
      if (!active || event.payload.jobId !== activeJobRef.current) return;
      const p = event.payload;
      setQueue((prev) =>
        prev.map((row) =>
          row.path === p.path
            ? {
                ...row,
                status: p.status,
                outputPath: p.outputPath ?? row.outputPath,
                outputSize: p.outputSize ?? row.outputSize,
                error: p.error,
              }
            : row,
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
      const { valid, rejected } = filterSupportedPaths(rawPaths, IMAGE_ACCEPTED_EXTS);
      if (rejected.length > 0) {
        onNotify("error", `Skipped ${rejected.length} unsupported file(s).`);
      }
      if (valid.length === 0) return;
      try {
        const probed = await api.probeMediaFiles(valid, "image");
        setQueue((prev) => {
          const seen = new Set(prev.map((r) => r.path.toLowerCase()));
          const adds: OptQueueRow[] = [];
          for (const info of probed) {
            if (seen.has(info.path.toLowerCase())) continue;
            seen.add(info.path.toLowerCase());
            adds.push({
              path: info.path,
              name: info.name,
              sizeBytes: info.sizeBytes,
              status: info.error ? "error" : "ready",
              outputPath: null,
              outputSize: null,
              error: info.error,
            });
          }
          return [...prev, ...adds];
        });
        setSelectedPath((cur) => cur ?? valid[0]);
      } catch (err) {
        onNotify("error", String(err));
      }
    },
    [onNotify],
  );

  useEffect(() => {
    registerDropHandler((paths) => void addPaths(paths));
  }, [addPaths, registerDropHandler]);

  const currentOptions = {
    mode,
    pngLossy,
    pngColors,
    oxipngLevel,
    jpegQuality,
    stripMetadata,
    targetKb: Math.max(10, targetKb),
    allowDownscale,
  };

  useEffect(() => {
    hasPreviewRef.current = Boolean(preview);
  }, [preview]);

  useEffect(() => {
    previewSeqRef.current += 1;
    metaSeqRef.current += 1;
    setPreview(null);
    setPreviewStale(false);
    setPreviewLoading(false);
    if (!selectedPath) {
      setMetadata(null);
      return;
    }
    const seq = metaSeqRef.current;
    void api
      .inspectImageMetadata(selectedPath)
      .then((report) => {
        if (metaSeqRef.current === seq) setMetadata(report);
      })
      .catch(() => {
        if (metaSeqRef.current === seq) setMetadata(null);
      });
  }, [selectedPath]);

  const optionsKey = `${mode}|${pngLossy}|${pngColors}|${oxipngLevel}|${jpegQuality}|${stripMetadata}|${targetKb}|${allowDownscale}`;

  const runPreview = useCallback(async () => {
    if (!selectedPath) return;
    const seq = ++previewSeqRef.current;
    setPreviewLoading(true);
    try {
      const res = await api.previewOptimizedImage({
        path: selectedPath,
        options: {
          mode,
          pngLossy,
          pngColors,
          oxipngLevel,
          jpegQuality,
          stripMetadata,
          targetKb: Math.max(10, targetKb),
          allowDownscale,
        },
      });
      if (previewSeqRef.current === seq) {
        setPreview(res);
        setPreviewStale(false);
      }
    } catch (err) {
      if (previewSeqRef.current === seq) {
        onNotify("error", String(err));
      }
    } finally {
      if (previewSeqRef.current === seq) {
        setPreviewLoading(false);
      }
    }
  }, [
    allowDownscale,
    jpegQuality,
    mode,
    onNotify,
    oxipngLevel,
    pngColors,
    pngLossy,
    selectedPath,
    stripMetadata,
    targetKb,
  ]);

  // Mark preview stale & auto-refresh after 350ms when user tweaks sliders with an open preview
  useEffect(() => {
    if (!selectedPath || !hasPreviewRef.current) return;
    setPreviewStale(true);
    const timer = window.setTimeout(() => {
      void runPreview();
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optionsKey]);

  const handleRunBatch = async () => {
    if (isBusy || queue.length === 0) return;
    const outputDir = exportDir.effectiveDir ?? (await api.pickFolder("Select Output Folder"));
    if (!outputDir) return;
    const jobId = crypto.randomUUID();
    activeJobRef.current = jobId;
    setBusyJobId(jobId);
    setQueue((prev) =>
      prev.map((row) => ({
        ...row,
        status: "ready",
        outputPath: null,
        outputSize: null,
        error: null,
      })),
    );
    try {
      const res = await api.optimizeImagesBatch({
        jobId,
        paths: queue.map((q) => q.path),
        outputDir,
        overwrite,
        options: currentOptions,
      });
      const byPath = new Map<string, OptimizerItemResult>(res.items.map((i) => [i.path, i]));
      setQueue((prev) =>
        prev.map((row) => {
          const item = byPath.get(row.path);
          if (!item) return row;
          return {
            ...row,
            status: item.cancelled ? "cancelled" : item.ok ? "done" : "error",
            outputPath: item.outputPath,
            outputSize: item.outputSize,
            error: item.error,
          };
        }),
      );
      const okCount = res.items.filter((i) => i.ok).length;
      onNotify("success", `Optimized ${okCount} / ${res.items.length} image(s).`);
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      activeJobRef.current = null;
      setBusyJobId(null);
    }
  };

  const handleScrubSingle = async () => {
    if (!selectedPath || isBusy) return;
    const outputDir = exportDir.effectiveDir ?? (await api.pickFolder("Select Output Folder"));
    if (!outputDir) return;
    try {
      const res = await api.optimizeImagesBatch({
        jobId: crypto.randomUUID(),
        paths: [selectedPath],
        outputDir,
        overwrite: false,
        options: { ...currentOptions, mode: "scrub", stripMetadata: true },
      });
      const first = res.items[0];
      if (first?.ok && first.outputPath) {
        onNotify("success", "Metadata scrubbed losslessly.");
        void api.revealMediaInOs(first.outputPath).catch(() => undefined);
      } else {
        onNotify("error", first?.error ?? "Scrub failed.");
      }
    } catch (err) {
      onNotify("error", String(err));
    }
  };

  return (
    <div className="media-workspace">
      <header className="media-tool-header">
        <div>
          <h2>Image Optimizer &amp; EXIF Scrubber</h2>
          <p>
            TinyPNG-style PNG quantization, target file-size mode, and lossless GPS/EXIF removal.
          </p>
        </div>
        <div className="segmented" role="tablist" aria-label="Optimization mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "smart"}
            className={`segmented-btn ${mode === "smart" ? "is-active" : ""}`}
            onClick={() => setMode("smart")}
          >
            Smart Compress
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "target"}
            className={`segmented-btn ${mode === "target" ? "is-active" : ""}`}
            onClick={() => setMode("target")}
          >
            Target Size (KB)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "scrub"}
            className={`segmented-btn ${mode === "scrub" ? "is-active" : ""}`}
            onClick={() => setMode("scrub")}
          >
            EXIF Scrub
          </button>
        </div>
      </header>

      <div className="media-split-grid">
        <div className="media-stage-col">
          {queue.length === 0 ? (
            <button
              type="button"
              className={`media-dropzone ${isDragOver ? "is-drag-over" : ""}`}
              onClick={() => void api.pickMediaImages().then((p) => void addPaths(p))}
            >
              <span className="media-dropzone-icon">
                <Minimize2 size={28} />
              </span>
              <span className="media-dropzone-copy">
                <strong>Drop images to optimize or scrub EXIF</strong>
                <small>PNG, JPEG, WebP, BMP, TIFF, GIF — 100% offline pure Rust</small>
              </span>
              <span className="media-dropzone-btn">
                <Upload size={13} /> Browse files
              </span>
            </button>
          ) : (
            <div className="media-queue-panel">
              <div className="media-queue-head">
                <div className="media-queue-summary">
                  <strong>{queue.length} file(s)</strong>
                  <span>{formatBytes(queue.reduce((s, r) => s + r.sizeBytes, 0))}</span>
                </div>
                <div className="media-queue-head-actions">
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    disabled={isBusy}
                    onClick={() => void api.pickMediaImages().then((p) => void addPaths(p))}
                  >
                    <Plus size={13} /> Add
                  </button>
                  <button
                    type="button"
                    className="media-text-btn"
                    disabled={isBusy}
                    onClick={() => {
                      setQueue([]);
                      setSelectedPath(null);
                    }}
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="media-queue-list">
                {queue.map((row) => (
                  <div
                    key={row.path}
                    className={`media-queue-row is-${row.status} ${selectedPath === row.path ? "is-selected-row" : ""}`}
                    onClick={() => setSelectedPath(row.path)}
                  >
                    <div className="media-queue-meta">
                      <strong title={row.path}>{row.name}</strong>
                      <small>
                        {formatBytes(row.sizeBytes)}
                        {row.outputSize != null && (
                          <>
                            {" "}
                            → {formatBytes(row.outputSize)}{" "}
                            {formatSavings(row.sizeBytes, row.outputSize)}
                          </>
                        )}
                      </small>
                      {row.error && <span className="media-queue-error">{row.error}</span>}
                    </div>
                    <div className="media-queue-right">
                      <span className={`media-status-text is-${row.status}`}>{row.status}</span>
                      {row.outputPath && (
                        <button
                          type="button"
                          className="aui-icon-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            void api.revealMediaInOs(row.outputPath!).catch(() => undefined);
                          }}
                        >
                          <FolderOpen size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="aui-icon-btn"
                        disabled={isBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          setQueue((prev) => prev.filter((r) => r.path !== row.path));
                          if (selectedPath === row.path) setSelectedPath(null);
                        }}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {selectedPath && (
            <div className="pdf-options-card opt-inspector-card">
              <div className="color-strip-head">
                <strong>
                  Before / After Preview
                  {previewStale && <small style={{ marginLeft: 8 }}>(updating…)</small>}
                </strong>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={previewLoading}
                  onClick={() => void runPreview()}
                >
                  {previewLoading ? "Rendering…" : preview ? "Refresh preview" : "Generate preview"}
                </button>
              </div>
              {preview && (
                <>
                  <div className="opt-compare-stage">
                    <img
                      src={preview.originalDataUrl}
                      alt="Original"
                      className="opt-compare-img"
                      draggable={false}
                    />
                    <div
                      className="opt-compare-overlay"
                      style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                    >
                      <img
                        src={preview.optimizedDataUrl}
                        alt="Optimized"
                        className="opt-compare-img"
                        draggable={false}
                      />
                    </div>
                    <div className="opt-compare-line" style={{ left: `${splitPct}%` }} />
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={splitPct}
                      aria-label="Comparison slider"
                      className="opt-compare-slider"
                      onChange={(e) => setSplitPct(Number(e.target.value))}
                    />
                    <span className="opt-compare-tag is-left">
                      After · {formatBytes(preview.optimizedSize)}
                    </span>
                    <span className="opt-compare-tag is-right">
                      Before · {formatBytes(preview.originalSize)}
                    </span>
                  </div>
                  <small>
                    {preview.appliedSummary} · Savings:{" "}
                    <strong>
                      {preview.savingsPct >= 0
                        ? `-${preview.savingsPct.toFixed(1)}%`
                        : `+${Math.abs(preview.savingsPct).toFixed(1)}%`}
                    </strong>
                  </small>
                </>
              )}

              {metadata && (
                <div className="opt-metadata-panel">
                  <div className="color-strip-head">
                    <strong>
                      {metadata.hasGps ? (
                        <span className="opt-risk-high">
                          <ShieldAlert size={14} /> GPS Location Detected
                        </span>
                      ) : metadata.metadataCount > 0 ? (
                        <>Metadata ({metadata.metadataCount} tags)</>
                      ) : (
                        <span className="opt-risk-clean">
                          <ShieldCheck size={14} /> Clean — no EXIF/text metadata
                        </span>
                      )}
                    </strong>
                    {metadata.metadataCount > 0 && (
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        onClick={() => void handleScrubSingle()}
                      >
                        <Trash2 size={12} /> Scrub this image
                      </button>
                    )}
                  </div>
                  {metadata.entries.length > 0 && (
                    <div className="opt-meta-table">
                      {metadata.entries.slice(0, 24).map((e, i) => (
                        <div key={`${e.key}-${i}`} className="opt-meta-row">
                          <span className={`opt-risk-dot is-${e.privacyRisk}`} />
                          <strong>{e.key}</strong>
                          <code className="grow">{e.value}</code>
                          <small>{e.source}</small>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <aside className="media-inspector-col">
          <div className="media-inspector-card">
            {mode === "smart" && (
              <>
                <div className="media-inspector-group">
                  <span className="media-inspector-label">PNG engine</span>
                  <div className="segmented">
                    <button
                      type="button"
                      className={`segmented-btn ${pngLossy ? "is-active" : ""}`}
                      onClick={() => setPngLossy(true)}
                    >
                      TinyPNG Lossy
                    </button>
                    <button
                      type="button"
                      className={`segmented-btn ${!pngLossy ? "is-active" : ""}`}
                      onClick={() => setPngLossy(false)}
                    >
                      Lossless oxipng
                    </button>
                  </div>
                  {pngLossy && (
                    <label className="pdf-field">
                      Palette colors: {pngColors}
                      <div className="segmented">
                        {[64, 128, 256].map((c) => (
                          <button
                            key={c}
                            type="button"
                            className={`segmented-btn ${pngColors === c ? "is-active" : ""}`}
                            onClick={() => setPngColors(c)}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                    </label>
                  )}
                  <label className="pdf-inline-slider">
                    oxipng effort L{oxipngLevel}
                    <input
                      type="range"
                      min={0}
                      max={4}
                      value={oxipngLevel}
                      onChange={(e) => setOxipngLevel(Number(e.target.value))}
                    />
                  </label>
                </div>

                <div className="media-inspector-group">
                  <span className="media-inspector-label">JPEG quality: {jpegQuality}</span>
                  <input
                    type="range"
                    min={40}
                    max={95}
                    value={jpegQuality}
                    onChange={(e) => setJpegQuality(Number(e.target.value))}
                  />
                  <label className="media-check">
                    <input
                      type="checkbox"
                      checked={stripMetadata}
                      onChange={(e) => setStripMetadata(e.target.checked)}
                    />
                    <span>Strip EXIF, GPS &amp; text metadata</span>
                  </label>
                </div>
              </>
            )}

            {mode === "target" && (
              <div className="media-inspector-group">
                <span className="media-inspector-label">Target max size (KB)</span>
                <input
                  className="aui-input"
                  type="number"
                  min={10}
                  max={51200}
                  value={targetKb}
                  onChange={(e) => setTargetKb(Math.max(10, Number(e.target.value) || 250))}
                />
                <div className="opt-preset-chips">
                  {TARGET_PRESETS.map((kb) => (
                    <button
                      key={kb}
                      type="button"
                      className={`aui-btn aui-btn-sm ${targetKb === kb ? "aui-btn-primary" : ""}`}
                      onClick={() => setTargetKb(kb)}
                    >
                      {kb >= 1024 ? `${kb / 1024} MB` : `${kb} KB`}
                    </button>
                  ))}
                </div>
                <label className="media-check">
                  <input
                    type="checkbox"
                    checked={allowDownscale}
                    onChange={(e) => setAllowDownscale(e.target.checked)}
                  />
                  <span>Allow gentle downscale if needed</span>
                </label>
              </div>
            )}

            {mode === "scrub" && (
              <div className="media-inspector-group">
                <span className="media-inspector-label">Lossless Privacy Scrub</span>
                <p className="opt-scrub-hint">
                  Removes GPS coordinates, camera serial numbers, EXIF/XMP/IPTC blocks, and PNG text
                  chunks without re-compressing JPEG pixels.
                </p>
              </div>
            )}

            <MediaOutputControl
              outputDir={exportDir.effectiveDir}
              isCustom={exportDir.isCustom}
              overwrite={overwrite}
              disabled={isBusy}
              onPickOutputDir={() => void exportDir.pickOutputDir()}
              onResetOutputDir={exportDir.resetOutputDir}
              onOpenOutputDir={() => void exportDir.openOutputDir()}
              onChangeOverwrite={setOverwrite}
            />

            <MediaSubmitBar
              summary={`${queue.length} image(s) queued`}
              isBusy={isBusy}
              submitDisabled={queue.length === 0}
              submitLabel={mode === "scrub" ? "Scrub Metadata" : "Optimize All"}
              onCancel={() => busyJobId && void api.cancelImageOptimizerJob(busyJobId)}
              onSubmit={() => void handleRunBatch()}
            />
          </div>
        </aside>
      </div>
    </div>
  );
}
