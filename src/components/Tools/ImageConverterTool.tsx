import { ChevronDown, ChevronUp, Image as ImageIcon, Scan } from "lucide-react";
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
  MediaActionFooter,
  MediaOutputRow,
  MediaQueueCard,
  useMediaOutputDir,
  useMediaQueue,
} from "./MediaShared";

interface ImageConverterToolProps {
  isDragOver: boolean;
  registerDropHandler: (handler: (paths: string[]) => void) => void;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

function parseClampedScale(raw: string): number {
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 1;
  return Math.min(8, Math.max(0.1, parsed));
}

export function ImageConverterTool({
  isDragOver,
  registerDropHandler,
  onBusyChange,
  onNotify,
}: ImageConverterToolProps) {
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [format, setFormat] = useState<ImageOutputFormat>("jpeg");
  const [quality, setQuality] = useState(85);
  const [scaleText, setScaleText] = useState("1");
  const [overwrite, setOverwrite] = useState(false);

  const exportDir = useMediaOutputDir("media.imageOutputDir", onNotify);

  const lossless = isLosslessImageFormat(format);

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
    acceptedLabel: "png, jpeg, bmp, tiff, gif, webp",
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

  const handleConvertAll = async () => {
    if (readyItems.length === 0 || isBusy) return;
    const clampedScale = parseClampedScale(scaleText);
    setScaleText(String(clampedScale));

    const jobId = crypto.randomUUID();
    resetForRun(jobId);
    try {
      const res = await api.convertImages({
        jobId,
        paths: readyItems.map((t) => t.path),
        format,
        quality: Math.round(Math.min(100, Math.max(1, quality))),
        scale: clampedScale,
        outputDir: exportDir.effectiveDir,
        overwrite,
      });
      if (res.cancelled) {
        onNotify("info", `Conversion cancelled (${res.succeeded} completed).`);
      } else if (res.failed > 0) {
        onNotify("error", `Converted ${res.succeeded} image(s), ${res.failed} failed.`);
      } else {
        onNotify("success", `Converted ${res.succeeded} image(s) successfully.`);
      }
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      finishRun();
    }
  };

  return (
    <div className="media-tool-shell">
      <div className="media-hero">
        <div className="media-hero-title">
          <Scan size={26} strokeWidth={1.75} />
          <h2>Transfer file local</h2>
        </div>
        <p>Convert image in local Rust runtime, no server upload required</p>
      </div>

      <button
        type="button"
        className={`media-dropzone ${isDragOver ? "is-drag-over" : ""}`}
        onClick={() => void handleBrowse()}
        disabled={isBusy}
      >
        <span className="media-dropzone-icon" aria-hidden="true">
          <ImageIcon size={34} strokeWidth={1.4} />
        </span>
        <span className="media-dropzone-text">
          <strong>Drag images here or click to select files</strong>
          <small>Accepted: png, jpeg, bmp, tiff, gif, webp</small>
          <small>Attach as many images as you like, up to 500 MB each</small>
        </span>
      </button>

      <MediaQueueCard
        ariaLabel="Queued images"
        items={queue}
        readyCount={readyItems.length}
        isBusy={isBusy}
        revealTitle="Reveal converted file"
        minProgressBarWidth={10}
        renderRunningLabel={() => "Converting…"}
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
        onRemove={removeItem}
        onNotify={onNotify}
      />

      <section className="media-settings-card" aria-label="Basic setting">
        <button
          type="button"
          className="media-settings-header"
          aria-expanded={settingsOpen}
          onClick={() => setSettingsOpen((open) => !open)}
        >
          <span>Basic setting</span>
          {settingsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {settingsOpen && (
          <div className="media-settings-body">
            <div className="media-settings-grid is-image">
              <div className="media-field">
                <label htmlFor="img-output-format">Output format</label>
                <small>Select your output format</small>
                <select
                  id="img-output-format"
                  value={format}
                  disabled={isBusy}
                  onChange={(e) => setFormat(e.target.value as ImageOutputFormat)}
                >
                  {IMAGE_FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="media-field">
                <div className="media-field-label-row">
                  <label htmlFor="img-quality">Quality</label>
                  <span className="media-field-value">
                    {lossless ? "Lossless" : `${quality}%`}
                  </span>
                </div>
                <small>
                  {lossless ? "Not applied to lossless formats" : "1 (smallest) - 100 (best)"}
                </small>
                <div className="media-range-wrap">
                  <input
                    id="img-quality"
                    type="range"
                    min={1}
                    max={100}
                    value={quality}
                    disabled={lossless || isBusy}
                    onChange={(e) => setQuality(Number(e.target.value))}
                  />
                  <div className="media-range-ticks" aria-hidden="true">
                    <span>1%</span>
                    <span>50%</span>
                    <span>100%</span>
                  </div>
                </div>
              </div>

              <div className="media-field">
                <label htmlFor="img-scale">Scale images</label>
                <small>x times each image output res (1 = normal)</small>
                <input
                  id="img-scale"
                  type="number"
                  min={0.1}
                  max={8}
                  step={0.25}
                  value={scaleText}
                  disabled={isBusy}
                  onChange={(e) => setScaleText(e.target.value)}
                  onBlur={() => setScaleText(String(parseClampedScale(scaleText)))}
                />
              </div>
            </div>

            <MediaOutputRow
              outputDir={exportDir.effectiveDir}
              isCustom={exportDir.isCustom}
              overwrite={overwrite}
              disabled={isBusy}
              onPickOutputDir={() => void exportDir.pickOutputDir()}
              onResetOutputDir={exportDir.resetOutputDir}
              onOpenOutputDir={() => void exportDir.openOutputDir()}
              onChangeOverwrite={setOverwrite}
            />
          </div>
        )}
      </section>

      <MediaActionFooter
        hasItems={queue.length > 0}
        isBusy={isBusy}
        submitDisabled={readyItems.length === 0}
        submitLabel="Convert all images"
        onClear={clearQueue}
        onCancel={() => void cancelJob()}
        onSubmit={() => void handleConvertAll()}
      />
    </div>
  );
}
