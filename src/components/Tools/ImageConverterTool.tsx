import { Image as ImageIcon } from "lucide-react";
import { useEffect, useState } from "react";
import {
  IMAGE_ACCEPTED_EXTS,
  IMAGE_FORMAT_OPTIONS,
  formatBytes,
  formatSavings,
  isLosslessImageFormat,
} from "../../lib/mediaTools";
import { api } from "../../lib/tauri";
import type { ImageOutputFormat } from "../../types";
import {
  MediaFilesStage,
  MediaOutputControl,
  MediaSubmitBar,
  summarizeQueue,
  useMediaOutputDir,
  useMediaQueue,
} from "./MediaShared";

interface ImageConverterToolProps {
  isDragOver: boolean;
  registerDropHandler: (handler: (paths: string[]) => void) => void;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

const SCALE_PRESETS = [0.5, 1, 1.5, 2] as const;

type ResizeMode = "scale" | "exact";

function parseClampedScale(raw: string): number {
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 1;
  return Math.min(8, Math.max(0.1, parsed));
}

function parsePositiveInt(raw: string): number | null {
  const n = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(16384, n);
}

export function ImageConverterTool({
  isDragOver,
  registerDropHandler,
  onBusyChange,
  onNotify,
}: ImageConverterToolProps) {
  const [format, setFormat] = useState<ImageOutputFormat>("jpeg");
  const [quality, setQuality] = useState(85);
  const [resizeMode, setResizeMode] = useState<ResizeMode>("scale");
  const [scaleText, setScaleText] = useState("1");
  const [targetWidthText, setTargetWidthText] = useState("");
  const [targetHeightText, setTargetHeightText] = useState("");
  const [keepAspect, setKeepAspect] = useState(true);
  const [overwrite, setOverwrite] = useState(false);

  const exportDir = useMediaOutputDir("media.imageOutputDir", onNotify);
  const lossless = isLosslessImageFormat(format);
  const activeFormat = IMAGE_FORMAT_OPTIONS.find((opt) => opt.id === format);
  const parsedScale = Number.parseFloat(scaleText);

  const {
    queue,
    readyItems,
    isBusy,
    addPaths,
    resetForRun,
    finishRun,
    cancelJob,
    removeItem,
    clearQueue,
  } = useMediaQueue({
    kind: "image",
    acceptedExts: IMAGE_ACCEPTED_EXTS,
    acceptedLabel: "png, jpeg, bmp, tiff, gif, webp, ico",
    onNotify,
    onBusyChange,
  });

  useEffect(() => {
    registerDropHandler((paths) => void addPaths(paths));
  }, [addPaths, registerDropHandler]);

  const handleBrowse = async () => {
    try {
      const picked = await api.pickMediaImages();
      await addPaths(picked);
    } catch (err) {
      onNotify("error", String(err));
    }
  };

  const applyPreset = (preset: "web" | "favicon" | "compact") => {
    if (preset === "web") {
      setFormat("webp");
      setResizeMode("scale");
      setScaleText("1");
    } else if (preset === "favicon") {
      setFormat("ico");
      setResizeMode("scale");
      setScaleText("1");
    } else {
      setFormat("jpeg");
      setQuality(78);
      setResizeMode("exact");
      setTargetWidthText("1600");
      setTargetHeightText("");
      setKeepAspect(true);
    }
  };

  const handleConvertAll = async () => {
    if (readyItems.length === 0 || isBusy) return;
    const clampedScale = parseClampedScale(scaleText);
    setScaleText(String(clampedScale));

    const targetWidth = resizeMode === "exact" ? parsePositiveInt(targetWidthText) : null;
    const targetHeight = resizeMode === "exact" ? parsePositiveInt(targetHeightText) : null;

    const jobId = crypto.randomUUID();
    resetForRun(jobId);
    try {
      const res = await api.convertImages({
        jobId,
        paths: readyItems.map((t) => t.path),
        format,
        quality: Math.round(Math.min(100, Math.max(1, quality))),
        scale: clampedScale,
        targetWidth,
        targetHeight,
        keepAspect,
        stripMetadata: true,
        outputDir: exportDir.effectiveDir,
        overwrite,
      });
      finishRun(res);
      if (res.cancelled) {
        onNotify("info", `Conversion cancelled (${res.succeeded} completed).`);
      } else if (res.failed > 0) {
        onNotify("error", `Converted ${res.succeeded} image(s), ${res.failed} failed.`);
      } else {
        onNotify("success", `Converted ${res.succeeded} image(s) successfully.`);
      }
    } catch (err) {
      finishRun();
      onNotify("error", String(err));
    }
  };

  const submitLabel =
    readyItems.length === 0
      ? "Convert images"
      : readyItems.length === 1
        ? "Convert 1 image"
        : `Convert ${readyItems.length} images`;

  return (
    <div className="media-workspace">
      <header className="media-tool-header">
        <div>
          <h2>Transfer file local</h2>
          <p>Batch-convert and resize images with SIMD Rust speed — no file size limit.</p>
        </div>
        <div className="tool-preset-row" role="group" aria-label="Quick presets">
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            disabled={isBusy}
            onClick={() => applyPreset("web")}
          >
            WebP Web
          </button>
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            disabled={isBusy}
            onClick={() => applyPreset("compact")}
          >
            Compact JPG
          </button>
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            disabled={isBusy}
            onClick={() => applyPreset("favicon")}
          >
            Favicon ICO
          </button>
        </div>
      </header>

      <div className="media-workbench">
        <MediaFilesStage
          ariaLabel="Queued images"
          emptyIcon={<ImageIcon size={28} strokeWidth={1.5} />}
          emptyTitle="Drop images here"
          emptyFormats="PNG, JPEG, WebP, BMP, TIFF, GIF, ICO"
          isDragOver={isDragOver}
          items={queue}
          isBusy={isBusy}
          revealTitle="Reveal converted file"
          minProgressBarWidth={10}
          renderRunningLabel={() => "Converting"}
          renderDetail={(item) => {
            const savings = formatSavings(item.sizeBytes, item.outputSize);
            return [
              item.ext.toUpperCase(),
              item.width && item.height ? `${item.width}×${item.height}` : null,
              item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : null,
            ]
              .filter(Boolean)
              .join(" · ")
              .concat(item.outputSize ? ` → ${formatBytes(item.outputSize)}` : "")
              .concat(savings ? ` (${savings})` : "");
          }}
          onBrowse={() => void handleBrowse()}
          onClear={clearQueue}
          onRemove={removeItem}
          onNotify={onNotify}
        />

        <aside className="media-inspector" aria-label="Conversion settings">
          <div className="media-inspector-group">
            <span className="media-inspector-label">Output format</span>
            <div
              className="segmented media-format-grid is-wrap"
              role="radiogroup"
              aria-label="Output format"
            >
              {IMAGE_FORMAT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={format === opt.id}
                  disabled={isBusy}
                  className={`segmented-btn ${format === opt.id ? "is-active" : ""}`}
                  onClick={() => setFormat(opt.id)}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
            <small className="media-inspector-hint">{activeFormat?.hint}</small>
          </div>

          <div className="media-inspector-group">
            <div className="media-label-row">
              <label className="media-inspector-label" htmlFor="img-quality">
                Quality
              </label>
              <span className="media-value-readout">{lossless ? "Lossless" : `${quality}%`}</span>
            </div>
            <input
              id="img-quality"
              className="media-range"
              type="range"
              min={1}
              max={100}
              value={quality}
              disabled={lossless || isBusy}
              onChange={(e) => setQuality(Number(e.target.value))}
            />
            <small className="media-inspector-hint">
              {lossless
                ? "Lossless formats always keep full image quality."
                : "Lower values create smaller files."}
            </small>
          </div>

          <div className="media-inspector-group">
            <div className="media-label-row">
              <span className="media-inspector-label">Resize</span>
              <div className="segmented" role="group" aria-label="Resize mode">
                <button
                  type="button"
                  className={`segmented-btn ${resizeMode === "scale" ? "is-active" : ""}`}
                  disabled={isBusy || format === "ico"}
                  onClick={() => setResizeMode("scale")}
                >
                  Scale
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${resizeMode === "exact" ? "is-active" : ""}`}
                  disabled={isBusy || format === "ico"}
                  onClick={() => setResizeMode("exact")}
                >
                  Pixels
                </button>
              </div>
            </div>

            {format === "ico" ? (
              <small className="media-inspector-hint">
                ICO automatically bundles 16, 32, 48, 64, 128, and 256 px icons.
              </small>
            ) : resizeMode === "scale" ? (
              <div className="media-scale-row">
                <div
                  className="segmented media-scale-presets"
                  role="group"
                  aria-label="Scale presets"
                >
                  {SCALE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={isBusy}
                      aria-pressed={parsedScale === preset}
                      className={`segmented-btn ${parsedScale === preset ? "is-active" : ""}`}
                      onClick={() => setScaleText(String(preset))}
                    >
                      {preset}×
                    </button>
                  ))}
                </div>
                <input
                  id="img-scale"
                  className="media-scale-input"
                  type="number"
                  min={0.1}
                  max={8}
                  step={0.25}
                  value={scaleText}
                  disabled={isBusy}
                  aria-label="Custom scale multiplier"
                  onChange={(e) => setScaleText(e.target.value)}
                  onBlur={() => setScaleText(String(parseClampedScale(scaleText)))}
                />
              </div>
            ) : (
              <div className="tool-px-resize">
                <div className="tool-px-row">
                  <label>
                    Width
                    <input
                      className="aui-input"
                      type="number"
                      min={1}
                      max={16384}
                      placeholder="Auto"
                      disabled={isBusy}
                      value={targetWidthText}
                      onChange={(e) => setTargetWidthText(e.target.value)}
                    />
                  </label>
                  <label>
                    Height
                    <input
                      className="aui-input"
                      type="number"
                      min={1}
                      max={16384}
                      placeholder="Auto"
                      disabled={isBusy}
                      value={targetHeightText}
                      onChange={(e) => setTargetHeightText(e.target.value)}
                    />
                  </label>
                </div>
                <label className="media-check">
                  <input
                    type="checkbox"
                    checked={keepAspect}
                    disabled={isBusy}
                    onChange={(e) => setKeepAspect(e.target.checked)}
                  />
                  <span>Keep aspect ratio</span>
                </label>
                {readyItems.length === 1 &&
                  readyItems[0].width &&
                  readyItems[0].height &&
                  (parsePositiveInt(targetWidthText) || parsePositiveInt(targetHeightText)) && (
                    <small className="media-inspector-hint">
                      Output:{" "}
                      {(() => {
                        const iw = readyItems[0].width!;
                        const ih = readyItems[0].height!;
                        const tw = parsePositiveInt(targetWidthText);
                        const th = parsePositiveInt(targetHeightText);
                        if (tw && th && !keepAspect) return `${tw}×${th} px`;
                        if (tw && th) {
                          const r = Math.min(tw / iw, th / ih);
                          return `${Math.max(1, Math.round(iw * r))}×${Math.max(1, Math.round(ih * r))} px`;
                        }
                        if (tw) return `${tw}×${Math.max(1, Math.round(ih * (tw / iw)))} px`;
                        return `${Math.max(1, Math.round(iw * (th! / ih)))}×${th} px`;
                      })()}
                    </small>
                  )}
              </div>
            )}

            <small className="media-inspector-hint">
              EXIF &amp; camera metadata are stripped automatically on export.
            </small>
          </div>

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
            summary={summarizeQueue(queue)}
            isBusy={isBusy}
            submitDisabled={readyItems.length === 0}
            submitLabel={submitLabel}
            onCancel={() => void cancelJob()}
            onSubmit={() => void handleConvertAll()}
          />
        </aside>
      </div>
    </div>
  );
}
