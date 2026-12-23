import { AlertTriangle, FileAudio, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  AUDIO_BITRATE_OPTIONS,
  AUDIO_FORMAT_OPTIONS,
  AUDIO_VIDEO_ACCEPTED_EXTS,
  formatBytes,
  formatDuration,
  isLosslessAudioFormat,
} from "../../lib/mediaTools";
import { api } from "../../lib/tauri";
import { useLocal } from "../../lib/workbench";
import type { AudioOutputFormat, AudioRuntimeStatus } from "../../types";
import {
  MediaFilesStage,
  MediaOutputControl,
  MediaSubmitBar,
  summarizeQueue,
  useMediaOutputDir,
  useMediaQueue,
} from "./MediaShared";

interface AudioExtractorToolProps {
  isDragOver: boolean;
  registerDropHandler: (handler: (paths: string[]) => void) => void;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

export function AudioExtractorTool({
  isDragOver,
  registerDropHandler,
  onBusyChange,
  onNotify,
}: AudioExtractorToolProps) {
  const [format, setFormat] = useState<AudioOutputFormat>("mp3");
  const [bitrateKbps, setBitrateKbps] = useState(192);
  const [overwrite, setOverwrite] = useState(false);
  const [customFfmpegPath, setCustomFfmpegPath] = useLocal<string>("media.customFfmpegPath", "");
  const exportDir = useMediaOutputDir("media.audioOutputDir", onNotify);
  const [runtime, setRuntime] = useState<AudioRuntimeStatus | null>(null);
  const [checkingRuntime, setCheckingRuntime] = useState(false);

  const lossless = isLosslessAudioFormat(format);
  const activeFormat = AUDIO_FORMAT_OPTIONS.find((opt) => opt.id === format);

  const refreshRuntime = useCallback(async (pathToCheck: string) => {
    setCheckingRuntime(true);
    try {
      const status = await api.checkAudioRuntime(pathToCheck);
      setRuntime(status);
    } catch (err) {
      setRuntime({
        available: false,
        ffmpegPath: null,
        ffprobePath: null,
        version: null,
        customPathError: null,
        error: String(err),
      });
    } finally {
      setCheckingRuntime(false);
    }
  }, []);

  useEffect(() => {
    void refreshRuntime(customFfmpegPath);
  }, [customFfmpegPath, refreshRuntime]);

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
    kind: "audioVideo",
    acceptedExts: AUDIO_VIDEO_ACCEPTED_EXTS,
    acceptedLabel: "mp4, mov, webm, mkv, mp3, wav, ogg, flac",
    customFfmpegPath,
    onNotify,
    onBusyChange,
  });

  useEffect(() => {
    registerDropHandler((paths) => void addPaths(paths));
  }, [addPaths, registerDropHandler]);

  const handleBrowse = async () => {
    try {
      const picked = await api.pickMediaAudioVideo();
      await addPaths(picked);
    } catch (err) {
      onNotify("error", String(err));
    }
  };

  const handleLocateFfmpeg = async () => {
    try {
      const picked = await api.pickFfmpegExecutable();
      if (picked) {
        setCustomFfmpegPath(picked);
      }
    } catch (err) {
      onNotify("error", String(err));
    }
  };

  const handleExtractAll = async () => {
    if (readyItems.length === 0 || isBusy) return;
    if (!runtime?.available) {
      onNotify("error", "FFmpeg is required to extract audio. Install or locate ffmpeg first.");
      return;
    }

    const jobId = crypto.randomUUID();
    resetForRun(jobId);
    try {
      const res = await api.extractAudio({
        jobId,
        paths: readyItems.map((t) => t.path),
        format,
        bitrateKbps,
        outputDir: exportDir.effectiveDir,
        overwrite,
        customFfmpegPath: customFfmpegPath || null,
      });
      if (res.cancelled) {
        onNotify("info", `Audio extraction cancelled (${res.succeeded} completed).`);
      } else if (res.failed > 0) {
        onNotify("error", `Extracted ${res.succeeded} file(s), ${res.failed} failed.`);
      } else {
        onNotify("success", `Extracted audio from ${res.succeeded} file(s).`);
      }
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      finishRun();
    }
  };

  const submitLabel =
    readyItems.length === 0
      ? "Extract audio"
      : readyItems.length === 1
        ? "Extract 1 track"
        : `Extract ${readyItems.length} tracks`;

  return (
    <div className="media-workspace">
      <header className="media-tool-header">
        <div>
          <h2>Audio extractor</h2>
          <p>Extract stereo 48 kHz audio locally with no file size limit.</p>
        </div>
        {runtime?.available && (
          <div className="media-runtime-inline" title={runtime.ffmpegPath ?? undefined}>
            <span className="media-status-dot is-ok" aria-hidden="true" />
            <span>FFmpeg ready</span>
            <button
              type="button"
              className="media-text-btn"
              onClick={() => void handleLocateFfmpeg()}
            >
              Change
            </button>
            {customFfmpegPath && (
              <button
                type="button"
                className="media-text-btn"
                onClick={() => setCustomFfmpegPath("")}
              >
                Use PATH
              </button>
            )}
          </div>
        )}
      </header>

      {runtime && !runtime.available && (
        <div className="media-runtime-banner" role="status">
          <AlertTriangle size={15} />
          <div className="media-runtime-banner-body">
            <strong>FFmpeg is required</strong>
            <small>
              {runtime.customPathError ? `${runtime.customPathError} ` : ""}
              Install with <code>winget install Gyan.FFmpeg</code> or select your{" "}
              <code>ffmpeg</code> executable.
            </small>
          </div>
          <div className="media-runtime-actions">
            <button
              type="button"
              className="aui-btn aui-btn-sm aui-btn-primary"
              onClick={() => void handleLocateFfmpeg()}
            >
              Locate ffmpeg…
            </button>
            {customFfmpegPath && (
              <button
                type="button"
                className="aui-btn aui-btn-sm"
                onClick={() => setCustomFfmpegPath("")}
              >
                Use PATH
              </button>
            )}
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              disabled={checkingRuntime}
              onClick={() => void refreshRuntime(customFfmpegPath)}
            >
              <RefreshCw size={12} className={checkingRuntime ? "spin" : undefined} />
              Re-check
            </button>
          </div>
        </div>
      )}

      {runtime?.available && runtime.customPathError && (
        <div className="media-inline-warn" role="status">
          <AlertTriangle size={13} />
          <span>{runtime.customPathError} Falling back to PATH.</span>
        </div>
      )}

      <div className="media-workbench">
        <MediaFilesStage
          ariaLabel="Queued media files"
          emptyIcon={<FileAudio size={28} strokeWidth={1.5} />}
          emptyTitle="Drop videos or audio here"
          emptyFormats="MP4, MOV, WebM, MKV, MP3, WAV, OGG, FLAC"
          isDragOver={isDragOver}
          items={queue}
          isBusy={isBusy}
          revealTitle="Reveal extracted audio"
          minProgressBarWidth={4}
          renderRunningLabel={(item) => `${Math.round(item.progress)}%`}
          renderDetail={(item) =>
            [
              item.ext.toUpperCase(),
              item.durationSecs ? formatDuration(item.durationSecs) : null,
              item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : null,
            ]
              .filter(Boolean)
              .join(" · ")
              .concat(item.outputSize ? ` → ${formatBytes(item.outputSize)}` : "")
          }
          onBrowse={() => void handleBrowse()}
          onClear={clearQueue}
          onRemove={removeItem}
          onNotify={onNotify}
        />

        <aside className="media-inspector" aria-label="Extraction settings">
          <div className="media-inspector-group">
            <span className="media-inspector-label">Output format</span>
            <div
              className="segmented media-format-grid is-five"
              role="radiogroup"
              aria-label="Output format"
            >
              {AUDIO_FORMAT_OPTIONS.map((opt) => (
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
              <span className="media-inspector-label">Bitrate</span>
              <span className="media-value-readout">
                {lossless ? "Lossless" : `${bitrateKbps} kbps`}
              </span>
            </div>
            <div
              className="segmented media-format-grid is-five"
              role="radiogroup"
              aria-label="Audio bitrate"
            >
              {AUDIO_BITRATE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={bitrateKbps === opt.value}
                  disabled={lossless || isBusy}
                  className={`segmented-btn ${bitrateKbps === opt.value ? "is-active" : ""}`}
                  onClick={() => setBitrateKbps(opt.value)}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
            <small className="media-inspector-hint">
              {lossless
                ? "Bitrate is not applied to lossless formats."
                : "192 kbps is recommended for most tracks."}
            </small>
          </div>

          <div className="media-inspector-group">
            <span className="media-inspector-label">Channels</span>
            <small className="media-inspector-spec">Stereo · 48 kHz · First audio track</small>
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
            submitDisabled={readyItems.length === 0 || !runtime?.available}
            submitLabel={submitLabel}
            onCancel={() => void cancelJob()}
            onSubmit={() => void handleExtractAll()}
          />
        </aside>
      </div>
    </div>
  );
}
