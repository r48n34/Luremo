import "../../styles/screenshot.css";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Loader2, Pause, Play, Square, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { applyRadiusToRoot, readStoredBorderRadius } from "../../lib/appearance";
import {
  formatRecordingDuration,
  getSupportedScreenRecordFormats,
  parseFramePacket,
} from "../../lib/screenRecorder";
import { api } from "../../lib/tauri";
import type { ActiveRecorderSessionInfo, ThemeMode } from "../../types";

export function ScreenRecorderBarWindow() {
  const [session, setSession] = useState<ActiveRecorderSessionInfo | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [frameCount, setFrameCount] = useState(0);
  const [paused, setPaused] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);

  const sessionRef = useRef<ActiveRecorderSessionInfo | null>(null);
  const pausedRef = useRef(false);
  const stoppingRef = useRef(false);
  const cancellingRef = useRef(false);
  const elapsedRef = useRef(0);
  const framesRef = useRef(0);
  const lastSeqRef = useRef(0);
  const lastDisplayedSecRef = useRef(-1);
  const lastTickRef = useRef(Date.now());
  const chunkChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const chunkErrorRef = useRef<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stopPromiseRef = useRef<Promise<void> | null>(null);
  const resolveStopRef = useRef<(() => void) | null>(null);

  const stopStreamTracks = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    applyRadiusToRoot(document.documentElement, readStoredBorderRadius());
    let active = true;
    let unlistenTheme: (() => void) | undefined;
    const applyTheme = (theme: ThemeMode) => {
      document.documentElement.dataset.theme = theme === "paper" ? "light" : theme;
      document.documentElement.dataset.palette = theme;
    };
    void api
      .getSettings()
      .then((s) => {
        if (active) applyTheme(s.theme);
      })
      .catch(() => undefined);
    void listen<ThemeMode>("rbox-theme-updated", (e) => {
      if (active) applyTheme(e.payload);
    }).then((fn) => {
      if (!active) return fn();
      unlistenTheme = fn;
    });
    return () => {
      active = false;
      unlistenTheme?.();
    };
  }, []);

  const failRecording = useCallback(
    async (error: unknown) => {
      stoppingRef.current = true;
      setStopping(true);
      stopStreamTracks();
      setStatus(String(error));
      await emit("screen-recorder-error", String(error)).catch(() => undefined);
      await api.cancelScreenRecording().catch(() => getCurrentWindow().close());
    },
    [stopStreamTracks],
  );

  const handleStop = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || stoppingRef.current) return;
    stoppingRef.current = true;
    setStopping(true);
    setStatus(s.format === "gif" ? "Encoding GIF…" : "Saving…");

    try {
      const mr = recorderRef.current;
      if (mr && mr.state !== "inactive") {
        mr.stop();
        if (stopPromiseRef.current) {
          await stopPromiseRef.current;
        }
      }
      await chunkChainRef.current;
      if (cancellingRef.current) return;
      stopStreamTracks();
      if (chunkErrorRef.current) {
        await failRecording(chunkErrorRef.current);
        return;
      }
      await api.finishScreenRecording(s.sessionId, elapsedRef.current, framesRef.current);
    } catch (err) {
      if (cancellingRef.current) return;
      stopStreamTracks();
      setStatus(String(err));
      window.setTimeout(() => {
        void getCurrentWindow().close();
      }, 1500);
    }
  }, [failRecording, stopStreamTracks]);

  const handleCancel = useCallback(async () => {
    if (cancellingRef.current) return;
    cancellingRef.current = true;
    stoppingRef.current = true;
    setStopping(true);
    setStatus("Cancelling…");
    try {
      const mr = recorderRef.current;
      if (mr && mr.state !== "inactive") {
        mr.stop();
      }
      stopStreamTracks();
      await api.cancelScreenRecording();
    } catch {
      stopStreamTracks();
      void getCurrentWindow().close();
    }
  }, [stopStreamTracks]);

  const handleTogglePause = useCallback(async () => {
    if (stoppingRef.current || !sessionRef.current) return;
    try {
      const next = await api.togglePauseScreenRecording();
      pausedRef.current = next.paused;
      setPaused(next.paused);
      lastTickRef.current = Date.now();
      const mr = recorderRef.current;
      if (mr) {
        if (next.paused && mr.state === "recording") mr.pause();
        else if (!next.paused && mr.state === "paused") mr.resume();
      }
    } catch (err) {
      setStatus(String(err));
    }
  }, []);

  useEffect(() => {
    let active = true;
    let pollTimer: number | undefined;
    let clockTimer: number | undefined;
    let unlistenState: (() => void) | undefined;

    const init = async () => {
      const info = await api.getActiveScreenRecording();
      if (!active || stoppingRef.current) return;
      if (!info) {
        void getCurrentWindow().close();
        return;
      }
      sessionRef.current = info;
      pausedRef.current = info.paused;
      elapsedRef.current = info.elapsedMs;
      framesRef.current = info.frameCount;
      setSession(info);
      setPaused(info.paused);
      setElapsedMs(info.elapsedMs);
      setFrameCount(info.frameCount);
      lastTickRef.current = Date.now();

      // Local timer tick
      lastDisplayedSecRef.current = Math.floor(elapsedRef.current / 1000);
      clockTimer = window.setInterval(() => {
        const now = Date.now();
        const dt = now - lastTickRef.current;
        lastTickRef.current = now;
        if (!pausedRef.current && !stoppingRef.current) {
          elapsedRef.current += dt;
          setFrameCount(framesRef.current);
          const sec = Math.floor(elapsedRef.current / 1000);
          if (sec !== lastDisplayedSecRef.current) {
            lastDisplayedSecRef.current = sec;
            setElapsedMs(elapsedRef.current);
          }
        }
      }, 150);

      // For GIF: just poll Rust for frame count.
      if (info.format === "gif") {
        pollTimer = window.setInterval(() => {
          if (stoppingRef.current) return;
          void api
            .getActiveScreenRecording()
            .then((cur) => {
              if (!active || !cur) return;
              framesRef.current = cur.frameCount;
              setFrameCount(cur.frameCount);
            })
            .catch(() => undefined);
        }, 300);
        return;
      }

      // For MP4 / WebM: paint frames onto an offscreen canvas and stream via MediaRecorder.
      const supported = getSupportedScreenRecordFormats();
      const mimeType = supported[info.format];
      if (!mimeType || typeof MediaRecorder === "undefined") {
        throw new Error(`${info.format.toUpperCase()} codec unavailable`);
      }

      const canvas = document.createElement("canvas");
      canvas.width = info.width;
      canvas.height = info.height;
      const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
      if (!ctx) {
        throw new Error("Canvas unavailable");
      }

      const stream = canvas.captureStream(info.fps);
      streamRef.current = stream;
      const bitrate = Math.min(12_000_000, Math.max(1_500_000, info.width * info.height * 4));
      const mr = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: bitrate,
      });
      recorderRef.current = mr;

      stopPromiseRef.current = new Promise<void>((resolve) => {
        resolveStopRef.current = resolve;
      });

      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          const blob = ev.data;
          chunkChainRef.current = chunkChainRef.current
            .then(async () => {
              const buf = await blob.arrayBuffer();
              await api.recorderAppendChunk(info.sessionId, buf);
            })
            .catch((err) => {
              chunkErrorRef.current = String(err);
              if (active && !stoppingRef.current) void failRecording(err);
            });
        }
      };

      mr.onerror = () => {
        chunkErrorRef.current = "Media encoder error";
        if (active && !stoppingRef.current) void failRecording("Media encoder error");
      };

      mr.onstop = () => {
        resolveStopRef.current?.();
      };

      mr.start(500);

      let pulling = false;
      const frameInterval = Math.max(16, Math.round(1000 / info.fps));
      pollTimer = window.setInterval(() => {
        if (pulling || pausedRef.current || stoppingRef.current) return;
        pulling = true;
        void api
          .recorderTakeLatestFrame(info.sessionId, lastSeqRef.current)
          .then((buf) => {
            if (!active || stoppingRef.current || buf.byteLength < 16) return;
            const parsed = parseFramePacket(buf);
            if (!parsed) return;
            lastSeqRef.current = parsed.seq;
            if (canvas.width !== parsed.width || canvas.height !== parsed.height) {
              canvas.width = parsed.width;
              canvas.height = parsed.height;
            }
            ctx.putImageData(new ImageData(parsed.rgba, parsed.width, parsed.height), 0, 0);
            framesRef.current += 1;
          })
          .catch(() => undefined)
          .finally(() => {
            pulling = false;
          });
      }, frameInterval);
    };

    void listen<string>("screen-recorder-state", (e) => {
      if (!active) return;
      if (e.payload === "max-duration" || e.payload === "max-frames") {
        void handleStop();
      }
    }).then((fn) => {
      if (!active) return fn();
      unlistenState = fn;
    });

    void init().catch((err) => {
      if (active && !stoppingRef.current) void failRecording(err);
    });

    return () => {
      active = false;
      window.clearInterval(pollTimer);
      window.clearInterval(clockTimer);
      stopStreamTracks();
      unlistenState?.();
    };
  }, [failRecording, handleStop, stopStreamTracks]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void handleCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleCancel]);

  const handleDrag = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    void getCurrentWindow().startDragging();
  };

  return (
    <div className="rec-bar-shell" onMouseDown={handleDrag}>
      <div
        className={`rec-bar-card ${paused ? "is-paused" : ""}`}
        role="toolbar"
        aria-label="Screen recorder controls"
      >
        {stopping ? (
          <Loader2 size={13} className="spin" aria-hidden="true" />
        ) : (
          <span className={`rec-dot ${paused ? "is-paused" : ""}`} aria-hidden="true" />
        )}
        <span className="rec-clock">{formatRecordingDuration(elapsedMs)}</span>
        <span className="rec-meta">
          {status
            ? status
            : session
              ? `${session.format.toUpperCase()} · ${session.fps}fps · ${frameCount}f`
              : "Starting…"}
        </span>

        <div className="rec-bar-actions">
          <button
            type="button"
            className="rec-btn"
            disabled={stopping || !session}
            title={paused ? "Resume recording" : "Pause recording"}
            aria-label={paused ? "Resume recording" : "Pause recording"}
            onClick={() => void handleTogglePause()}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
          </button>
          <button
            type="button"
            className="rec-btn is-stop"
            disabled={stopping || !session}
            title="Stop and save recording"
            aria-label="Stop and save recording"
            onClick={() => void handleStop()}
          >
            <Square size={11} fill="currentColor" />
            <span>Stop</span>
          </button>
          <button
            type="button"
            className="rec-btn is-danger"
            disabled={cancellingRef.current}
            title="Cancel and discard"
            aria-label="Cancel and discard"
            onClick={() => void handleCancel()}
          >
            <X size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}
