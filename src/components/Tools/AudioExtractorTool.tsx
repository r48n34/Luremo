import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileAudio,
  Music,
  RefreshCw,
} from "lucide-react";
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
  MediaActionFooter,
  MediaOutputRow,
  MediaQueueCard,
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
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [format, setFormat] = useState<AudioOutputFormat>("mp3");
  const [bitrateKbps, setBitrateKbps] = useState(192);
  const [overwrite, setOverwrite] = useState(false);
  const [customFfmpegPath, setCustomFfmpegPath] = useLocal<string>("media.customFfmpegPath", "");
  const exportDir = useMediaOutputDir("media.audioOutputDir", onNotify);
  const [runtime, setRuntime] = useState<AudioRuntimeStatus | null>(null);
  const [checkingRuntime, setCheckingRuntime] = useState(false);

  const lossless = isLosslessAudioFormat(format);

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
        // Updating customFfmpegPath triggers the runtime probe effect once.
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

  return (
    <div className="media-tool-shell">
      <div className="media-hero">
        <div className="media-hero-title">
          <Music size={26} strokeWidth={1.75} />
          <h2>Audio Extractor</h2>
        </div>
        <p>Extract audio in local Rust runtime, no server upload required</p>
      </div>

      {runtime && !runtime.available && (
        <div className="media-runtime-banner is-missing" role="status">
          <AlertTriangle size={16} />
          <div className="media-runtime-banner-body">
            <strong>FFmpeg not detected</strong>
            <small>
              {runtime.customPathError ? `${runtime.customPathError} ` : ""}
              Rust orchestrates FFmpeg locally for MP3, M4A, WAV, OGG, and FLAC extraction. Install
              via <code>winget install Gyan.FFmpeg</code> or locate an existing{" "}
              <code>ffmpeg</code> binary.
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
              <RefreshCw size={12} className={checkingRuntime ? "spin" : undefined} /> Re-check
            </button>
          </div>
        </div>
      )}

      {runtime?.available && (
        <div className="media-runtime-pill">
          <CheckCircle2 size={13} />
          <span title={runtime.ffmpegPath ?? undefined}>
            {runtime.version ?? "FFmpeg ready"}
          </span>
          <button
            type="button"
            className="media-link-btn"
            onClick={() => void handleLocateFfmpeg()}
          >
            Change…
          </button>
          {customFfmpegPath && (
            <button
              type="button"
              className="media-link-btn"
              onClick={() => setCustomFfmpegPath("")}
            >
              Use PATH
            </button>
          )}
        </div>
      )}

      {runtime?.available && runtime.customPathError && (
        <div className="media-inline-warn" role="status">
          <AlertTriangle size={13} />
          <span>{runtime.customPathError} Falling back to PATH.</span>
        </div>
      )}

      <button
        type="button"
        className={`media-dropzone ${isDragOver ? "is-drag-over" : ""}`}
        onClick={() => void handleBrowse()}
        disabled={isBusy}
      >
        <span className="media-dropzone-icon" aria-hidden="true">
          <FileAudio size={34} strokeWidth={1.4} />
        </span>
        <span className="media-dropzone-text">
          <strong>Drag videos or audio files here or click to select files</strong>
          <small>Accepted: mp4, mov, webm, mkv, mp3, wav, ogg, flac</small>
          <small>Attach as many files as you like, up to 2 GB each</small>
        </span>
      </button>

      <MediaQueueCard
        ariaLabel="Queued media files"
        items={queue}
        readyCount={readyItems.length}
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
            <div className="media-settings-grid is-audio">
              <div className="media-field">
                <label htmlFor="audio-output-format">Output format</label>
                <small>Select your output audio format</small>
                <select
                  id="audio-output-format"
                  value={format}
                  disabled={isBusy}
                  onChange={(e) => setFormat(e.target.value as AudioOutputFormat)}
                >
                  {AUDIO_FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="media-field">
                <label htmlFor="audio-bitrate">Bitrate</label>
                <small>
                  {lossless
                    ? "Not applied to lossless formats"
                    : "Higher bitrate keeps more detail in the extracted track"}
                </small>
                <select
                  id="audio-bitrate"
                  value={bitrateKbps}
                  disabled={lossless || isBusy}
                  onChange={(e) => setBitrateKbps(Number(e.target.value))}
                >
                  {AUDIO_BITRATE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="media-field media-output-summary">
                <label>Output audio</label>
                <strong>Stereo, 48 kHz</strong>
                <small>The first audio track of each file is extracted</small>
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
        submitDisabled={readyItems.length === 0 || !runtime?.available}
        submitLabel="Extract all audio"
        onClear={clearQueue}
        onCancel={() => void cancelJob()}
        onSubmit={() => void handleExtractAll()}
      />
    </div>
  );
}
