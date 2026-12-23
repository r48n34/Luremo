import {
  ChevronDown,
  FolderOpen,
  Mic,
  Pause,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_RECORDING_SETTINGS,
  RECORDING_BITRATE_OPTIONS,
  RECORDING_FORMAT_OPTIONS,
  RECORDING_SAMPLE_RATES,
  buildRecordingFileStem,
  buildWavHeader,
  bytesToBase64,
  concatUint8Arrays,
  formatRecordingClock,
  getSupportedRecordingFormats,
  interleaveFloat32ToInt16Pcm,
  isLosslessRecordingFormat,
  normalizeRecordingSettings,
  resolveSupportedMimeType,
  type RecordingSettings,
} from "../../lib/audioRecorder";
import { formatBytes, formatDuration } from "../../lib/mediaTools";
import { api } from "../../lib/tauri";
import { useLocal } from "../../lib/workbench";
import type { RecordingFormat } from "../../types";
import { getFolderDisplayName, useMediaOutputDir } from "./MediaShared";

type RecorderPhase = "idle" | "starting" | "recording" | "paused" | "saving";

interface SavedRecording {
  id: string;
  name: string;
  path: string;
  format: RecordingFormat;
  durationSecs: number;
  sizeBytes: number;
}

interface MicDevice {
  deviceId: string;
  label: string;
}

interface SoundRecorderToolProps {
  onBusyChange?: (busy: boolean) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

const METER_BARS = 36;
const PCM_FLUSH_THRESHOLD_BYTES = 64 * 1024;

function fileNameFromPath(path: string): string {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function formatMicError(err: unknown): string {
  if (err && typeof err === "object" && "name" in err) {
    const name = String((err as { name: unknown }).name);
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return "Microphone access was denied. Allow microphone access in your system settings and try again.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "No microphone was found. Connect a microphone and try again.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return "Your microphone is busy or could not be started by another app.";
    }
  }
  return err instanceof Error ? err.message : String(err);
}

export function SoundRecorderTool({ onBusyChange, onNotify }: SoundRecorderToolProps) {
  const [rawSettings, setRawSettings] = useLocal<RecordingSettings>(
    "media.recorderSettings",
    DEFAULT_RECORDING_SETTINGS,
  );
  const settings = useMemo(() => normalizeRecordingSettings(rawSettings), [rawSettings]);
  const outputDir = useMediaOutputDir("media.recorderOutputDir", onNotify);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [phase, setPhase] = useState<RecorderPhase>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [devices, setDevices] = useState<MicDevice[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [recent, setRecent] = useState<SavedRecording[]>([]);
  const [meterBars, setMeterBars] = useState<number[]>(() => Array(METER_BARS).fill(0));

  const supportedFormats = useMemo(() => getSupportedRecordingFormats(), []);
  const activeFormat = RECORDING_FORMAT_OPTIONS.find((opt) => opt.id === settings.format);
  const isLossless = isLosslessRecordingFormat(settings.format);
  const isBusy = phase !== "idle";

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const muteGainRef = useRef<GainNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);

  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const lastBarPushRef = useRef<number>(0);

  const phaseRef = useRef<RecorderPhase>(phase);
  const recordingIdRef = useRef<string | null>(null);
  const activeFormatRef = useRef<RecordingFormat>(settings.format);
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const writeErrorRef = useRef<string | null>(null);

  const pcmChunksRef = useRef<Uint8Array[]>([]);
  const pcmBufferedBytesRef = useRef(0);
  const wavDataBytesRef = useRef(0);
  const actualSampleRateRef = useRef(48000);
  const actualChannelsRef = useRef(1);

  const accumulatedMsRef = useRef(0);
  const segmentStartedAtRef = useRef<number | null>(null);

  useEffect(() => {
    phaseRef.current = phase;
    onBusyChange?.(phase !== "idle");
  }, [onBusyChange, phase]);

  const updateSettings = useCallback(
    (patch: Partial<RecordingSettings>) => {
      setRawSettings((prev) => normalizeRecordingSettings({ ...normalizeRecordingSettings(prev), ...patch }));
    },
    [setRawSettings],
  );

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    setLoadingDevices(true);
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const mics: MicDevice[] = list
        .filter((d) => d.kind === "audioinput")
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label.trim() || `Microphone ${idx + 1}`,
        }));
      setDevices(mics);
    } catch {
      // Ignore enumeration errors before permission is granted.
    } finally {
      setLoadingDevices(false);
    }
  }, []);

  useEffect(() => {
    void refreshDevices();
  }, [refreshDevices]);

  // If the persisted format isn't supported in this WebView, fall back to WAV automatically.
  useEffect(() => {
    if (!supportedFormats[settings.format]) {
      updateSettings({ format: "wav" });
    }
  }, [settings.format, supportedFormats, updateSettings]);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startTimer = useCallback(() => {
    stopTimer();
    timerRef.current = window.setInterval(() => {
      const activeMs = segmentStartedAtRef.current
        ? Date.now() - segmentStartedAtRef.current
        : 0;
      setElapsedMs(accumulatedMsRef.current + activeMs);
    }, 100);
  }, [stopTimer]);

  const stopMeter = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startMeter = useCallback(() => {
    stopMeter();
    const analyser = analyserRef.current;
    if (!analyser) return;
    const samples = new Uint8Array(analyser.fftSize);
    lastBarPushRef.current = 0;

    const tick = (now: number) => {
      const currentAnalyser = analyserRef.current;
      if (!currentAnalyser) return;
      if (now - lastBarPushRef.current >= 70) {
        lastBarPushRef.current = now;
        if (phaseRef.current === "recording") {
          currentAnalyser.getByteTimeDomainData(samples);
          let sumSq = 0;
          for (let i = 0; i < samples.length; i += 1) {
            const norm = (samples[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / samples.length);
          const level = Math.min(1, Math.pow(rms * 3.4, 0.85));
          setMeterBars((prev) => [...prev.slice(1), level]);
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [stopMeter]);

  const teardownAudio = useCallback(() => {
    stopTimer();
    stopMeter();

    if (recorderRef.current) {
      recorderRef.current.ondataavailable = null;
      recorderRef.current.onstop = null;
      recorderRef.current.onerror = null;
      if (recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore teardown errors
        }
      }
      recorderRef.current = null;
    }

    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (muteGainRef.current) {
      try {
        muteGainRef.current.disconnect();
      } catch {
        // Ignore
      }
      muteGainRef.current = null;
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {
        // Ignore
      }
      analyserRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // Ignore
      }
      sourceNodeRef.current = null;
    }
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      void ctx.close().catch(() => undefined);
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  }, [stopMeter, stopTimer]);

  // Ensure hardware microphone and open partial file are released if component unmounts.
  useEffect(() => {
    return () => {
      teardownAudio();
      const activeId = recordingIdRef.current;
      if (activeId) {
        recordingIdRef.current = null;
        void api.discardRecordingFile(activeId).catch(() => undefined);
      }
    };
  }, [teardownAudio]);

  const enqueueChunk = useCallback((bytes: Uint8Array) => {
    const id = recordingIdRef.current;
    if (!id || bytes.byteLength === 0) return;
    const encoded = bytesToBase64(bytes);
    writeQueueRef.current = writeQueueRef.current
      .then(async () => {
        if (writeErrorRef.current || recordingIdRef.current !== id) return;
        await api.appendRecordingChunk(id, encoded);
      })
      .catch((err) => {
        writeErrorRef.current = String(err);
      });
  }, []);

  const flushPcmBuffer = useCallback(() => {
    if (pcmChunksRef.current.length === 0) return;
    const merged = concatUint8Arrays(pcmChunksRef.current);
    pcmChunksRef.current = [];
    pcmBufferedBytesRef.current = 0;
    enqueueChunk(merged);
  }, [enqueueChunk]);

  const startRecording = useCallback(async () => {
    if (phaseRef.current !== "idle") return;
    setErrorMsg(null);
    setPhase("starting");

    const format = supportedFormats[settings.format] ? settings.format : "wav";
    const mimeType = resolveSupportedMimeType(format);
    if (!mimeType || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg("Microphone recording is not supported in this environment.");
      setPhase("idle");
      return;
    }

    const id = crypto.randomUUID();
    let startedFile = false;

    try {
      const audioConstraints: MediaTrackConstraints = {
        channelCount: { ideal: settings.channels },
        sampleRate: { ideal: settings.sampleRate },
        echoCancellation: settings.echoCancellation,
        noiseSuppression: settings.noiseSuppression,
        autoGainControl: settings.autoGainControl,
        ...(settings.deviceId ? { deviceId: { ideal: settings.deviceId } } : {}),
      };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      streamRef.current = stream;

      // Refresh device list now that microphone permission has been granted.
      void refreshDevices();

      const fileStem = buildRecordingFileStem(settings.filePrefix);
      await api.startRecordingFile({
        id,
        fileName: fileStem,
        ext: format,
        outputDir: outputDir.effectiveDir,
      });
      startedFile = true;

      recordingIdRef.current = id;
      activeFormatRef.current = format;
      writeQueueRef.current = Promise.resolve();
      writeErrorRef.current = null;
      pcmChunksRef.current = [];
      pcmBufferedBytesRef.current = 0;
      wavDataBytesRef.current = 0;
      accumulatedMsRef.current = 0;
      segmentStartedAtRef.current = Date.now();
      setElapsedMs(0);
      setMeterBars(Array(METER_BARS).fill(0));

      let ctx: AudioContext;
      try {
        ctx = new AudioContext({ sampleRate: settings.sampleRate });
      } catch {
        ctx = new AudioContext();
      }
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      audioCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);

      sourceNodeRef.current = source;
      analyserRef.current = analyser;
      actualSampleRateRef.current = ctx.sampleRate;
      actualChannelsRef.current = settings.channels;

      if (format === "wav") {
        // Reserve the 44-byte RIFF/WAVE header at offset 0; finalized on stop.
        enqueueChunk(new Uint8Array(44));

        const processor = ctx.createScriptProcessor(4096, settings.channels, settings.channels);
        const muteGain = ctx.createGain();
        muteGain.gain.value = 0;

        processor.onaudioprocess = (event) => {
          if (phaseRef.current !== "recording") return;
          const channels: Float32Array[] = [];
          const count = actualChannelsRef.current;
          for (let ch = 0; ch < count; ch += 1) {
            const safeCh = Math.min(ch, event.inputBuffer.numberOfChannels - 1);
            channels.push(event.inputBuffer.getChannelData(safeCh));
          }
          const pcmBytes = interleaveFloat32ToInt16Pcm(channels);
          pcmChunksRef.current.push(pcmBytes);
          pcmBufferedBytesRef.current += pcmBytes.byteLength;
          wavDataBytesRef.current += pcmBytes.byteLength;

          if (pcmBufferedBytesRef.current >= PCM_FLUSH_THRESHOLD_BYTES) {
            flushPcmBuffer();
          }
        };

        source.connect(processor);
        processor.connect(muteGain);
        muteGain.connect(ctx.destination);
        processorRef.current = processor;
        muteGainRef.current = muteGain;
      } else {
        const recorder = new MediaRecorder(stream, {
          mimeType,
          audioBitsPerSecond: settings.bitrateKbps * 1000,
        });
        recorder.ondataavailable = (event) => {
          if (event.data.size === 0) return;
          writeQueueRef.current = writeQueueRef.current
            .then(async () => {
              const activeId = recordingIdRef.current;
              if (writeErrorRef.current || !activeId) return;
              const bytes = new Uint8Array(await event.data.arrayBuffer());
              if (bytes.byteLength === 0 || recordingIdRef.current !== activeId) return;
              await api.appendRecordingChunk(activeId, bytesToBase64(bytes));
            })
            .catch((err) => {
              writeErrorRef.current = String(err);
            });
        };
        recorder.onerror = () => {
          writeErrorRef.current = "Microphone recorder encountered an error.";
        };
        recorder.start(1000);
        recorderRef.current = recorder;
      }

      phaseRef.current = "recording";
      setPhase("recording");
      startTimer();
      startMeter();
    } catch (err) {
      teardownAudio();
      if (startedFile) {
        recordingIdRef.current = null;
        await api.discardRecordingFile(id).catch(() => undefined);
      }
      const message = formatMicError(err);
      setErrorMsg(message);
      setPhase("idle");
      onNotify("error", message);
    }
  }, [
    enqueueChunk,
    flushPcmBuffer,
    onNotify,
    outputDir.effectiveDir,
    refreshDevices,
    settings,
    startMeter,
    startTimer,
    supportedFormats,
    teardownAudio,
  ]);

  const togglePause = useCallback(() => {
    const current = phaseRef.current;
    if (current === "recording") {
      if (segmentStartedAtRef.current !== null) {
        accumulatedMsRef.current += Date.now() - segmentStartedAtRef.current;
        segmentStartedAtRef.current = null;
      }
      if (recorderRef.current?.state === "recording") {
        recorderRef.current.pause();
      }
      phaseRef.current = "paused";
      setPhase("paused");
      setElapsedMs(accumulatedMsRef.current);
    } else if (current === "paused") {
      segmentStartedAtRef.current = Date.now();
      if (recorderRef.current?.state === "paused") {
        recorderRef.current.resume();
      }
      phaseRef.current = "recording";
      setPhase("recording");
    }
  }, []);

  const stopAndSave = useCallback(async () => {
    const current = phaseRef.current;
    if (current !== "recording" && current !== "paused") return;
    if (segmentStartedAtRef.current !== null) {
      accumulatedMsRef.current += Date.now() - segmentStartedAtRef.current;
      segmentStartedAtRef.current = null;
    }
    const finalMs = accumulatedMsRef.current;
    setElapsedMs(finalMs);
    phaseRef.current = "saving";
    setPhase("saving");

    stopTimer();
    stopMeter();

    const activeId = recordingIdRef.current;
    const format = activeFormatRef.current;

    try {
      if (format === "wav") {
        flushPcmBuffer();
      } else if (recorderRef.current && recorderRef.current.state !== "inactive") {
        const rec = recorderRef.current;
        await new Promise<void>((resolve) => {
          rec.addEventListener("stop", () => resolve(), { once: true });
          try {
            rec.stop();
          } catch {
            resolve();
          }
        });
      }

      teardownAudio();
      await writeQueueRef.current;

      if (!activeId) {
        throw new Error("Recording session was lost before saving.");
      }
      if (writeErrorRef.current) {
        throw new Error(writeErrorRef.current);
      }

      const headerBase64 =
        format === "wav"
          ? bytesToBase64(
              buildWavHeader(
                wavDataBytesRef.current,
                actualSampleRateRef.current,
                actualChannelsRef.current,
                16,
              ),
            )
          : null;

      recordingIdRef.current = null;
      const saved = await api.finishRecordingFile(activeId, headerBase64);
      const name = fileNameFromPath(saved.path);

      setRecent((prev) => [
        {
          id: activeId,
          name,
          path: saved.path,
          format,
          durationSecs: finalMs / 1000,
          sizeBytes: saved.sizeBytes,
        },
        ...prev,
      ]);
      setMeterBars(Array(METER_BARS).fill(0));
      setElapsedMs(0);
      setPhase("idle");
      onNotify("success", `Saved ${name}`);
    } catch (err) {
      teardownAudio();
      if (activeId) {
        recordingIdRef.current = null;
        await api.discardRecordingFile(activeId).catch(() => undefined);
      }
      const message = err instanceof Error ? err.message : String(err);
      setErrorMsg(message);
      setMeterBars(Array(METER_BARS).fill(0));
      setElapsedMs(0);
      setPhase("idle");
      onNotify("error", message);
    }
  }, [flushPcmBuffer, onNotify, stopMeter, stopTimer, teardownAudio]);

  const discardRecording = useCallback(async () => {
    const current = phaseRef.current;
    if (current !== "recording" && current !== "paused") return;
    const activeId = recordingIdRef.current;
    recordingIdRef.current = null;
    segmentStartedAtRef.current = null;
    accumulatedMsRef.current = 0;
    pcmChunksRef.current = [];
    pcmBufferedBytesRef.current = 0;
    wavDataBytesRef.current = 0;
    teardownAudio();
    if (activeId) {
      await api.discardRecordingFile(activeId).catch(() => undefined);
    }
    setMeterBars(Array(METER_BARS).fill(0));
    setElapsedMs(0);
    setErrorMsg(null);
    setPhase("idle");
    onNotify("info", "Recording discarded.");
  }, [onNotify, teardownAudio]);

  const folderLabel = getFolderDisplayName(outputDir.effectiveDir, outputDir.isCustom);

  return (
    <div className="media-workspace">
      <header className="media-tool-header">
        <div>
          <h2>Sound recorder</h2>
          <p>Record from your microphone directly to your PC.</p>
        </div>
        <button
          type="button"
          className={`aui-btn aui-btn-sm rec-settings-toggle ${settingsOpen ? "is-open" : ""}`}
          aria-expanded={settingsOpen}
          aria-controls="recorder-settings-panel"
          onClick={() => setSettingsOpen((open) => !open)}
        >
          <SlidersHorizontal size={13} />
          <span>Settings</span>
          <ChevronDown size={13} className={`rec-chevron ${settingsOpen ? "is-open" : ""}`} />
        </button>
      </header>

      {errorMsg && (
        <div className="rec-error" role="alert">
          <span>{errorMsg}</span>
          <button
            type="button"
            className="aui-icon-btn"
            aria-label="Dismiss error"
            onClick={() => setErrorMsg(null)}
          >
            <X size={13} />
          </button>
        </div>
      )}

      <section className={`rec-stage is-${phase}`} aria-label="Sound recorder">
        <div className="rec-status-row">
          <span
            className={`rec-status-dot is-${phase}`}
            aria-hidden="true"
          />
          <span className="rec-status-label">
            {phase === "starting"
              ? "Starting microphone…"
              : phase === "recording"
                ? "Recording"
                : phase === "paused"
                  ? "Paused"
                  : phase === "saving"
                    ? "Saving…"
                    : "Ready"}
          </span>
        </div>

        <div className="rec-clock" aria-live="off">
          {formatRecordingClock(elapsedMs)}
        </div>

        <div
          className={`rec-meter ${phase === "paused" ? "is-paused" : ""}`}
          aria-hidden="true"
        >
          {meterBars.map((level, idx) => (
            <span
              key={idx}
              className="rec-meter-bar"
              style={{
                height: `${Math.max(8, Math.round(level * 100))}%`,
                opacity: level > 0.02 ? 0.45 + level * 0.55 : 0.18,
              }}
            />
          ))}
        </div>

        <div className="rec-controls">
          {phase === "idle" || phase === "starting" ? (
            <button
              type="button"
              className="aui-btn aui-btn-primary rec-primary-btn"
              disabled={phase === "starting"}
              onClick={() => void startRecording()}
            >
              <Mic size={15} />
              <span>{phase === "starting" ? "Starting…" : "Start recording"}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                className="aui-btn rec-control-btn"
                disabled={phase === "saving"}
                onClick={togglePause}
              >
                {phase === "paused" ? <Play size={14} /> : <Pause size={14} />}
                <span>{phase === "paused" ? "Resume" : "Pause"}</span>
              </button>
              <button
                type="button"
                className="aui-btn aui-btn-primary rec-primary-btn"
                disabled={phase === "saving"}
                onClick={() => void stopAndSave()}
              >
                <Square size={13} fill="currentColor" />
                <span>{phase === "saving" ? "Saving…" : "Stop & save"}</span>
              </button>
              <button
                type="button"
                className="aui-icon-btn rec-discard-btn"
                title="Discard recording"
                aria-label="Discard recording"
                disabled={phase === "saving"}
                onClick={() => void discardRecording()}
              >
                <Trash2 size={15} />
              </button>
            </>
          )}
        </div>

        <div className="rec-stage-meta">
          <button
            type="button"
            className="rec-meta-btn"
            title={outputDir.effectiveDir ?? "Downloads folder"}
            onClick={() => setSettingsOpen(true)}
          >
            <span>{settings.format.toUpperCase()}</span>
            <span aria-hidden="true">·</span>
            <span>{folderLabel}</span>
          </button>
          {outputDir.effectiveDir && (
            <button
              type="button"
              className="aui-icon-btn"
              title="Open save folder"
              aria-label="Open save folder"
              onClick={() => void outputDir.openOutputDir()}
            >
              <FolderOpen size={13} />
            </button>
          )}
        </div>
      </section>

      {settingsOpen && (
        <section
          id="recorder-settings-panel"
          className="rec-settings-panel"
          aria-label="Recording settings"
        >
          <div className="rec-settings-grid">
            <div className="rec-settings-group">
              <span className="media-inspector-label">Save to</span>
              <div className="media-dest-line">
                <span className="media-dest-path" title={outputDir.effectiveDir ?? "Downloads folder"}>
                  {folderLabel}
                </span>
                <div className="media-dest-actions">
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    disabled={isBusy}
                    onClick={() => void outputDir.pickOutputDir()}
                  >
                    Choose…
                  </button>
                  {outputDir.effectiveDir && (
                    <button
                      type="button"
                      className="aui-icon-btn"
                      title="Open save folder"
                      aria-label="Open save folder"
                      onClick={() => void outputDir.openOutputDir()}
                    >
                      <FolderOpen size={14} />
                    </button>
                  )}
                </div>
              </div>
              {outputDir.isCustom && (
                <button
                  type="button"
                  className="media-text-btn media-reset-dest"
                  disabled={isBusy}
                  onClick={outputDir.resetOutputDir}
                >
                  Reset to Downloads
                </button>
              )}
            </div>

            <div className="rec-settings-group">
              <span className="media-inspector-label">File type</span>
              <div
                className="segmented media-format-grid"
                role="radiogroup"
                aria-label="Recording file type"
              >
                {RECORDING_FORMAT_OPTIONS.map((opt) => {
                  const supported = Boolean(supportedFormats[opt.id]);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={settings.format === opt.id}
                      disabled={isBusy || !supported}
                      title={supported ? opt.hint : `${opt.shortLabel} is not supported by this WebView`}
                      className={`segmented-btn ${settings.format === opt.id ? "is-active" : ""}`}
                      onClick={() => updateSettings({ format: opt.id })}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>
              <small className="media-inspector-hint">{activeFormat?.hint}</small>
            </div>

            <div className="rec-settings-group">
              <div className="media-label-row">
                <span className="media-inspector-label">Microphone</span>
                <button
                  type="button"
                  className="aui-icon-btn"
                  title="Refresh microphones"
                  aria-label="Refresh microphones"
                  disabled={loadingDevices || isBusy}
                  onClick={() => void refreshDevices()}
                >
                  <RefreshCw size={12} className={loadingDevices ? "spin" : undefined} />
                </button>
              </div>
              <select
                className="aui-input"
                aria-label="Microphone device"
                disabled={isBusy}
                value={settings.deviceId}
                onChange={(e) => updateSettings({ deviceId: e.target.value })}
              >
                <option value="">System default</option>
                {devices.map((mic) => (
                  <option key={mic.deviceId} value={mic.deviceId}>
                    {mic.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="rec-settings-group">
              <label className="media-inspector-label" htmlFor="rec-file-prefix">
                File name prefix
              </label>
              <input
                id="rec-file-prefix"
                className="aui-input"
                type="text"
                disabled={isBusy}
                placeholder="Recording"
                value={settings.filePrefix}
                onChange={(e) => updateSettings({ filePrefix: e.target.value })}
              />
            </div>

            <div className="rec-settings-group">
              <span className="media-inspector-label">Channels</span>
              <div
                className="segmented rec-two-grid"
                role="radiogroup"
                aria-label="Channels"
              >
                {([1, 2] as const).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    role="radio"
                    aria-checked={settings.channels === ch}
                    disabled={isBusy}
                    className={`segmented-btn ${settings.channels === ch ? "is-active" : ""}`}
                    onClick={() => updateSettings({ channels: ch })}
                  >
                    {ch === 1 ? "Mono" : "Stereo"}
                  </button>
                ))}
              </div>
            </div>

            <div className="rec-settings-group">
              <span className="media-inspector-label">Sample rate</span>
              <div
                className="segmented rec-three-grid"
                role="radiogroup"
                aria-label="Sample rate"
              >
                {RECORDING_SAMPLE_RATES.map((rate) => (
                  <button
                    key={rate.value}
                    type="button"
                    role="radio"
                    aria-checked={settings.sampleRate === rate.value}
                    disabled={isBusy}
                    className={`segmented-btn ${settings.sampleRate === rate.value ? "is-active" : ""}`}
                    onClick={() => updateSettings({ sampleRate: rate.value })}
                  >
                    {rate.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rec-settings-group">
              <div className="media-label-row">
                <span className="media-inspector-label">Bitrate</span>
                <span className="media-value-readout">
                  {isLossless ? "Lossless" : `${settings.bitrateKbps} kbps`}
                </span>
              </div>
              <div
                className="segmented media-format-grid is-five"
                role="radiogroup"
                aria-label="Recording bitrate"
              >
                {RECORDING_BITRATE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={settings.bitrateKbps === opt.value}
                    disabled={isBusy || isLossless}
                    className={`segmented-btn ${settings.bitrateKbps === opt.value ? "is-active" : ""}`}
                    onClick={() => updateSettings({ bitrateKbps: opt.value })}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
              </div>
            </div>

            <div className="rec-settings-group">
              <span className="media-inspector-label">Input processing</span>
              <div className="rec-checks">
                <label className="media-check">
                  <input
                    type="checkbox"
                    checked={settings.echoCancellation}
                    disabled={isBusy}
                    onChange={(e) => updateSettings({ echoCancellation: e.target.checked })}
                  />
                  <span>Echo cancellation</span>
                </label>
                <label className="media-check">
                  <input
                    type="checkbox"
                    checked={settings.noiseSuppression}
                    disabled={isBusy}
                    onChange={(e) => updateSettings({ noiseSuppression: e.target.checked })}
                  />
                  <span>Noise suppression</span>
                </label>
                <label className="media-check">
                  <input
                    type="checkbox"
                    checked={settings.autoGainControl}
                    disabled={isBusy}
                    onChange={(e) => updateSettings({ autoGainControl: e.target.checked })}
                  />
                  <span>Auto gain control</span>
                </label>
              </div>
            </div>
          </div>

          {isBusy && (
            <small className="rec-settings-lock-note">
              Stop the current recording to change settings.
            </small>
          )}
        </section>
      )}

      {recent.length > 0 && (
        <section className="media-queue-panel rec-recent" aria-label="Saved recordings">
          <div className="media-queue-head">
            <div className="media-queue-summary">
              <strong>
                Saved {recent.length === 1 ? "recording" : "recordings"}
              </strong>
              <span>{recent.length}</span>
            </div>
            <button
              type="button"
              className="media-text-btn"
              onClick={() => setRecent([])}
            >
              Clear list
            </button>
          </div>
          <div className="media-queue-list">
            {recent.map((item) => (
              <div className="media-queue-row" key={item.id}>
                <div className="media-queue-meta">
                  <strong title={item.path}>{item.name}</strong>
                  <small>
                    {item.format.toUpperCase()} · {formatDuration(item.durationSecs)} ·{" "}
                    {formatBytes(item.sizeBytes)}
                  </small>
                </div>
                <div className="media-queue-right">
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Reveal recording in folder"
                    aria-label={`Reveal ${item.name}`}
                    onClick={() =>
                      void api
                        .revealMediaInOs(item.path)
                        .catch((err) => onNotify("error", String(err)))
                    }
                  >
                    <FolderOpen size={14} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Dismiss from list"
                    aria-label={`Dismiss ${item.name}`}
                    onClick={() => setRecent((prev) => prev.filter((r) => r.id !== item.id))}
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
