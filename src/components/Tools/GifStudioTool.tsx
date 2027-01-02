import { listen } from "@tauri-apps/api/event";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Eye,
  Film,
  FolderOpen,
  Gauge,
  HardDrive,
  Image as ImageIcon,
  Plus,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_GIF_OPTIONS,
  GIF_ALL_ACCEPTED_EXTS,
  GIF_BALANCE_PROFILES,
  GIF_COLOR_CHOICES,
  GIF_FPS_CHOICES,
  GIF_PRESETS,
  GIF_SIZE_CHOICES,
  GIF_SPEED_CHOICES,
  applyGifBalanceStep,
  applyGifPreset,
  computeScaledGifSize,
  describeGifTradeoff,
  detectGifMediaKind,
  estimateGifFrameCount,
  formatGifSummaryMeta,
  guessVideoMimeType,
  inferActivePresetId,
  inferBalanceStep,
  type GifPresetId,
} from "../../lib/gifTools";
import { filterSupportedPaths, formatBytes, formatSavings } from "../../lib/mediaTools";
import { api } from "../../lib/tauri";
import type {
  GifBatchMode,
  GifDither,
  GifEncodeOptions,
  GifItemResult,
  GifJobProgressEvent,
  GifMediaKind,
  GifPlayback,
  GifQuantizer,
  GifResizeFilter,
} from "../../types";
import { MediaOutputControl, MediaSubmitBar, useMediaOutputDir } from "./MediaShared";

interface GifStudioToolProps {
  isDragOver: boolean;
  registerDropHandler: (handler: (paths: string[]) => void) => void;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

interface GifQueueItem {
  id: string;
  path: string;
  name: string;
  ext: string;
  kind: GifMediaKind;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  frameCount: number | null;
  durationSecs: number | null;
  trimStart: number;
  trimEnd: number | null;
  /** Direct File reference for large videos opened via <input type="file">. */
  browserFile?: File;
  status: "ready" | "running" | "done" | "error" | "cancelled";
  progress: number;
  detail: string | null;
  outputPath: string | null;
  outputSize: number | null;
  outWidth: number | null;
  outHeight: number | null;
  outFrames: number | null;
  outDurationMs: number | null;
  elapsedMs: number | null;
  probeFailed?: boolean;
  jobError: string | null;
}

interface PreviewState {
  itemId: string;
  name: string;
  blobUrl: string;
  inputSize: number;
  outputSize: number;
  outputPath: string;
  meta: string;
}

const MAX_VIDEO_FRAMES = 600;

function waitForEvent(target: EventTarget, eventName: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      target.removeEventListener(eventName, onEvent);
      target.removeEventListener("error", onError);
      reject(new Error(`Timed out waiting for video ${eventName}.`));
    }, timeoutMs);
    const onEvent = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      target.removeEventListener(eventName, onEvent);
      target.removeEventListener("error", onError);
      resolve();
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      target.removeEventListener(eventName, onEvent);
      target.removeEventListener("error", onError);
      reject(new Error("This video codec is not supported by the built-in decoder."));
    };
    target.addEventListener(eventName, onEvent, { once: true });
    target.addEventListener("error", onError, { once: true });
  });
}

async function probeVideoBlob(url: string): Promise<{ width: number; height: number; duration: number }> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.src = url;
  try {
    if (video.readyState < 1) {
      await waitForEvent(video, "loadedmetadata", 12000);
    }
    return {
      width: video.videoWidth || 0,
      height: video.videoHeight || 0,
      duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0,
    };
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

export function GifStudioTool({
  isDragOver,
  registerDropHandler,
  onBusyChange,
  onNotify,
}: GifStudioToolProps) {
  const [options, setOptions] = useState<GifEncodeOptions>(DEFAULT_GIF_OPTIONS);
  const [batchMode, setBatchMode] = useState<GifBatchMode>("batch");
  const [sequenceName, setSequenceName] = useState("animation");
  const [sequenceDelayMs, setSequenceDelayMs] = useState(500);
  const [customLoop, setCustomLoop] = useState(3);
  const [loopMode, setLoopMode] = useState<"infinite" | "once" | "custom">("infinite");
  const [overwrite, setOverwrite] = useState(false);

  const [queue, setQueue] = useState<GifQueueItem[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const activeVideoSessionRef = useRef<string | null>(null);
  const cancelRequestedRef = useRef(false);
  const previewUrlRef = useRef<string | null>(null);
  const videoBlobCacheRef = useRef<Map<string, string>>(new Map());
  const queueRef = useRef<GifQueueItem[]>([]);
  queueRef.current = queue;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const exportDir = useMediaOutputDir("media.gifOutputDir", onNotify);

  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  useEffect(() => {
    const cache = videoBlobCacheRef.current;
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
    };
  }, []);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<GifJobProgressEvent>("gif-job-progress", (event) => {
      const p = event.payload;
      if (
        !active ||
        (p.jobId !== activeJobIdRef.current && p.jobId !== activeVideoSessionRef.current)
      ) {
        return;
      }
      setQueue((prev) =>
        prev.map((item) =>
          item.path === p.path
            ? {
                ...item,
                status: p.status,
                progress: p.progress,
                detail: p.detail ?? item.detail,
                outputPath: p.outputPath ?? item.outputPath,
                outputSize: p.outputSize ?? item.outputSize,
                outWidth: p.width ?? item.outWidth,
                outHeight: p.height ?? item.outHeight,
                outFrames: p.frameCount ?? item.outFrames,
                outDurationMs: p.durationMs ?? item.outDurationMs,
                elapsedMs: p.elapsedMs ?? item.elapsedMs,
                jobError: p.error,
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

  const updateOptions = useCallback((patch: Partial<GifEncodeOptions>) => {
    setOptions((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSelectPreset = useCallback((presetId: GifPresetId) => {
    setOptions((prev) => applyGifPreset(prev, presetId));
    if (presetId === "reaction") setLoopMode("infinite");
  }, []);

  const handleLoopModeChange = useCallback(
    (mode: "infinite" | "once" | "custom") => {
      setLoopMode(mode);
      if (mode === "infinite") updateOptions({ loopCount: 0 });
      else if (mode === "once") updateOptions({ loopCount: 1 });
      else updateOptions({ loopCount: Math.max(2, customLoop) });
    },
    [customLoop, updateOptions],
  );

  const loadPreviewForItem = useCallback(
    async (item: { id: string; name: string; sizeBytes: number; outputPath: string; outputSize: number | null; outWidth: number | null; outHeight: number | null; outFrames: number | null; outDurationMs: number | null; elapsedMs: number | null }) => {
      setPreviewLoading(true);
      try {
        const buffer = await api.readGifPreviewBytes(item.outputPath);
        const blob = new Blob([buffer], { type: "image/gif" });
        const url = URL.createObjectURL(blob);
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = url;
        setPreview({
          itemId: item.id,
          name: item.name,
          blobUrl: url,
          inputSize: item.sizeBytes,
          outputSize: item.outputSize ?? blob.size,
          outputPath: item.outputPath,
          meta: formatGifSummaryMeta({
            width: item.outWidth,
            height: item.outHeight,
            frameCount: item.outFrames,
            durationMs: item.outDurationMs,
            elapsedMs: item.elapsedMs,
          }),
        });
      } catch (err) {
        onNotify("error", String(err));
      } finally {
        setPreviewLoading(false);
      }
    },
    [onNotify],
  );

  const addNativePaths = useCallback(
    async (rawPaths: string[]) => {
      if (rawPaths.length === 0) return;
      if (isBusy) {
        onNotify("info", "Wait for the current GIF job to finish or cancel it first.");
        return;
      }
      const { valid, rejected } = filterSupportedPaths(rawPaths, GIF_ALL_ACCEPTED_EXTS);
      if (rejected.length > 0) {
        onNotify("error", `Skipped ${rejected.length} unsupported file(s).`);
      }
      if (valid.length === 0) return;

      try {
        const probed = await api.probeGifMedia(valid);
        const newItems: GifQueueItem[] = [];
        for (const info of probed) {
          const item: GifQueueItem = {
            id: crypto.randomUUID(),
            path: info.path,
            name: info.name,
            ext: info.ext,
            kind: info.kind,
            sizeBytes: info.sizeBytes,
            width: info.width,
            height: info.height,
            frameCount: info.frameCount,
            durationSecs: info.durationSecs,
            trimStart: 0,
            trimEnd: info.durationSecs ? Number(info.durationSecs.toFixed(1)) : null,
            status: info.error ? "error" : "ready",
            progress: 0,
            detail: null,
            outputPath: null,
            outputSize: null,
            outWidth: null,
            outHeight: null,
            outFrames: null,
            outDurationMs: null,
            elapsedMs: null,
            probeFailed: Boolean(info.error),
            jobError: info.error,
          };
          newItems.push(item);
        }

        const existingPaths = new Set(queueRef.current.map((q) => q.path.toLowerCase()));
        const uniqueItems = newItems.filter((n) => {
          const key = n.path.toLowerCase();
          if (existingPaths.has(key)) return false;
          existingPaths.add(key);
          return true;
        });
        if (uniqueItems.length > 0) {
          setQueue((prev) => {
            const seen = new Set(prev.map((q) => q.path.toLowerCase()));
            return [...prev, ...uniqueItems.filter((n) => !seen.has(n.path.toLowerCase()))];
          });
        }

        // Probe metadata for added videos via WebView2 <video>
        for (const item of uniqueItems) {
          if (item.kind !== "video" || item.jobError) continue;
          try {
            const bytes = await api.readMediaVideoBytes(item.path);
            if (!mountedRef.current) return;
            const blob = new Blob([bytes], { type: guessVideoMimeType(item.name) });
            const url = URL.createObjectURL(blob);
            if (!mountedRef.current) {
              URL.revokeObjectURL(url);
              return;
            }
            videoBlobCacheRef.current.set(item.id, url);
            const meta = await probeVideoBlob(url);
            if (!mountedRef.current) return;
            setQueue((prev) =>
              prev.map((q) =>
                q.id === item.id
                  ? {
                      ...q,
                      width: meta.width || null,
                      height: meta.height || null,
                      durationSecs: meta.duration || null,
                      trimEnd: meta.duration ? Number(Math.min(meta.duration, 15).toFixed(1)) : null,
                    }
                  : q,
              ),
            );
          } catch (err) {
            const msg = String(err);
            setQueue((prev) =>
              prev.map((q) =>
                q.id === item.id ? { ...q, status: "error", probeFailed: true, jobError: msg } : q,
              ),
            );
          }
        }
      } catch (err) {
        onNotify("error", String(err));
      }
    },
    [isBusy, onNotify],
  );

  const handleBrowserFiles = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      if (isBusy) {
        onNotify("info", "Wait for the current GIF job to finish or cancel it first.");
        return;
      }
      const files = Array.from(fileList);
      for (const file of files) {
        const kind = detectGifMediaKind(file.name);
        if (kind !== "video") {
          onNotify("info", `Use "Browse media" for images/GIFs (${file.name}).`);
          continue;
        }
        const id = crypto.randomUUID();
        const url = URL.createObjectURL(file);
        videoBlobCacheRef.current.set(id, url);
        const dot = file.name.lastIndexOf(".");
        const ext = dot >= 0 ? file.name.slice(dot + 1).toLowerCase() : "mp4";
        const pseudoPath = `browser://${id}/${file.name}`;
        let meta = { width: 0, height: 0, duration: 0 };
        let errMsg: string | null = null;
        try {
          meta = await probeVideoBlob(url);
        } catch (err) {
          errMsg = String(err);
        }
        setQueue((prev) => [
          ...prev,
          {
            id,
            path: pseudoPath,
            name: file.name,
            ext,
            kind: "video",
            sizeBytes: file.size,
            width: meta.width || null,
            height: meta.height || null,
            frameCount: null,
            durationSecs: meta.duration || null,
            trimStart: 0,
            trimEnd: meta.duration ? Number(Math.min(meta.duration, 15).toFixed(1)) : null,
            browserFile: file,
            status: errMsg ? "error" : "ready",
            progress: 0,
            detail: null,
            outputPath: null,
            outputSize: null,
            outWidth: null,
            outHeight: null,
            outFrames: null,
            outDurationMs: null,
            elapsedMs: null,
            probeFailed: Boolean(errMsg),
            jobError: errMsg,
          },
        ]);
      }
    },
    [isBusy, onNotify],
  );

  useEffect(() => {
    registerDropHandler((paths) => void addNativePaths(paths));
  }, [addNativePaths, registerDropHandler]);

  const handleBrowse = async () => {
    try {
      const picked = await api.pickGifMedia();
      await addNativePaths(picked);
    } catch (err) {
      onNotify("error", String(err));
    }
  };

  const removeItem = useCallback((id: string) => {
    const cached = videoBlobCacheRef.current.get(id);
    if (cached) {
      URL.revokeObjectURL(cached);
      videoBlobCacheRef.current.delete(id);
    }
    setQueue((prev) => prev.filter((item) => item.id !== id));
    setPreview((prev) => (prev?.itemId === id ? null : prev));
  }, []);

  const moveItem = useCallback((index: number, delta: -1 | 1) => {
    setQueue((prev) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, moved);
      return copy;
    });
  }, []);

  const clearQueue = useCallback(() => {
    for (const url of videoBlobCacheRef.current.values()) URL.revokeObjectURL(url);
    videoBlobCacheRef.current.clear();
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreview(null);
    setQueue([]);
  }, []);

  const updateItemTrim = useCallback((id: string, patch: { trimStart?: number; trimEnd?: number | null }) => {
    setQueue((prev) =>
      prev.map((q) => {
        if (q.id !== id) return q;
        const maxDur = q.durationSecs ?? 9999;
        const nextStart =
          patch.trimStart !== undefined
            ? Math.max(0, Math.min(maxDur - 0.1, patch.trimStart))
            : q.trimStart;
        const nextEnd =
          patch.trimEnd !== undefined
            ? patch.trimEnd === null
              ? null
              : Math.max(nextStart + 0.1, Math.min(maxDur, patch.trimEnd))
            : q.trimEnd;
        return { ...q, trimStart: nextStart, trimEnd: nextEnd };
      }),
    );
  }, []);

  const convertVideoItem = useCallback(
    async (item: GifQueueItem, opts: GifEncodeOptions): Promise<GifItemResult | null> => {
      let url = videoBlobCacheRef.current.get(item.id);
      if (!url) {
        if (item.browserFile) {
          url = URL.createObjectURL(item.browserFile);
        } else {
          const bytes = await api.readMediaVideoBytes(item.path);
          url = URL.createObjectURL(new Blob([bytes], { type: guessVideoMimeType(item.name) }));
        }
        videoBlobCacheRef.current.set(item.id, url);
      }

      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      video.src = url;

      let sessionId: string | null = null;
      try {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: "running", progress: 2, detail: "Loading video…" } : q,
          ),
        );
        if (video.readyState < 1) {
          await waitForEvent(video, "loadedmetadata", 15000);
        }
        const totalDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        if (totalDur <= 0 || !video.videoWidth || !video.videoHeight) {
          throw new Error("Could not read video dimensions or duration.");
        }

        const startSec = Math.max(0, Math.min(totalDur - 0.05, item.trimStart || 0));
        const endSec =
          item.trimEnd && item.trimEnd > startSec ? Math.min(totalDur, item.trimEnd) : totalDur;
        const clipDur = Math.max(0.1, endSec - startSec);
        const fps = Math.max(1, Math.min(30, opts.fps));
        const rawCount = Math.max(1, Math.round(clipDur * fps));
        const frameCount = Math.min(MAX_VIDEO_FRAMES, rawCount);
        const stepSec = clipDur / frameCount;
        const delayMs = Math.max(20, Math.round(stepSec * 1000));

        const target = computeScaledGifSize(video.videoWidth, video.videoHeight, opts.maxWidth);
        const canvas = document.createElement("canvas");
        canvas.width = target.width;
        canvas.height = target.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("Could not initialize video frame canvas.");
        ctx.imageSmoothingEnabled = opts.resizeFilter !== "nearest";
        if (ctx.imageSmoothingEnabled) {
          ctx.imageSmoothingQuality = opts.resizeFilter === "lanczos3" ? "high" : "medium";
        }

        sessionId = crypto.randomUUID();
        activeVideoSessionRef.current = sessionId;
        await api.gifVideoSessionStart({
          sessionId,
          sourceName: item.name.replace(/\.[^.]+$/, ""),
          width: target.width,
          height: target.height,
          options: opts,
          outputDir: exportDir.effectiveDir,
          overwrite,
        });

        for (let i = 0; i < frameCount; i++) {
          if (cancelRequestedRef.current) {
            await api.gifVideoSessionCancel(sessionId);
            activeVideoSessionRef.current = null;
            return {
              path: item.path,
              ok: false,
              cancelled: true,
              outputPath: null,
              outputSize: null,
              frameCount: 0,
              width: target.width,
              height: target.height,
              durationMs: 0,
              elapsedMs: 0,
              error: "Cancelled",
            };
          }
          const t = Math.min(totalDur - 0.01, startSec + i * stepSec);
          if (Math.abs(video.currentTime - t) > 0.005 || i === 0) {
            video.currentTime = t;
            await waitForEvent(video, "seeked", 5000).catch(() => undefined);
          }
          ctx.clearRect(0, 0, target.width, target.height);
          ctx.drawImage(video, 0, 0, target.width, target.height);
          const imageData = ctx.getImageData(0, 0, target.width, target.height);
          const rgba = new Uint8Array(
            imageData.data.buffer,
            imageData.data.byteOffset,
            imageData.data.byteLength,
          );
          await api.gifVideoSessionPushFrame(sessionId, delayMs, target.width, target.height, rgba);

          const pct = 5 + Math.round(((i + 1) / frameCount) * 45);
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? { ...q, progress: pct, detail: `Reading frame ${i + 1}/${frameCount}` }
                : q,
            ),
          );
        }

        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, progress: 55, detail: "Optimizing & encoding GIF…" } : q,
          ),
        );
        const result = await api.gifVideoSessionFinish(sessionId, item.path);
        activeVideoSessionRef.current = null;
        return result;
      } catch (err) {
        if (sessionId) {
          await api.gifVideoSessionCancel(sessionId).catch(() => undefined);
          activeVideoSessionRef.current = null;
        }
        return {
          path: item.path,
          ok: false,
          cancelled: cancelRequestedRef.current,
          outputPath: null,
          outputSize: null,
          frameCount: 0,
          width: 0,
          height: 0,
          durationMs: 0,
          elapsedMs: 0,
          error: String(err),
        };
      } finally {
        video.removeAttribute("src");
        video.load();
      }
    },
    [exportDir.effectiveDir, overwrite],
  );

  const readyItems = queue.filter((q) => !q.probeFailed);
  const nonVideoItems = readyItems.filter((q) => q.kind !== "video");
  const videoItems = readyItems.filter((q) => q.kind === "video");
  const canSequence = nonVideoItems.length >= 2 && videoItems.length === 0;
  const effectiveMode: GifBatchMode = canSequence ? batchMode : "batch";

  const handleConvert = async () => {
    if (readyItems.length === 0 || isBusy) return;
    cancelRequestedRef.current = false;
    setIsBusy(true);

    setQueue((prev) =>
      prev.map((q) =>
        q.probeFailed
          ? q
          : {
              ...q,
              status: "ready",
              progress: 0,
              detail: null,
              outputPath: null,
              outputSize: null,
              jobError: null,
            },
      ),
    );

    let succeeded = 0;
    let failed = 0;
    let cancelled = false;
    let lastPreviewCandidate: GifQueueItem | null = null;

    try {
      const effectiveOpts: GifEncodeOptions = {
        ...options,
        sequenceDelayMs: effectiveMode === "sequence" ? Math.max(20, sequenceDelayMs) : null,
      };

      // 1) Process images & animated GIFs in pure Rust
      if (nonVideoItems.length > 0 && !cancelRequestedRef.current) {
        const jobId = crypto.randomUUID();
        activeJobIdRef.current = jobId;
        const batchRes = await api.convertMediaToGif({
          jobId,
          paths: nonVideoItems.map((i) => i.path),
          mode: effectiveMode,
          outputName: effectiveMode === "sequence" ? sequenceName : null,
          options: effectiveOpts,
          outputDir: exportDir.effectiveDir,
          overwrite,
        });
        activeJobIdRef.current = null;
        succeeded += batchRes.succeeded;
        failed += batchRes.failed;
        if (batchRes.cancelled) cancelled = true;

        const byPath = new Map(batchRes.items.map((r) => [r.path, r]));
        setQueue((prev) =>
          prev.map((item) => {
            const res = byPath.get(item.path);
            if (!res) return item;
            const updated: GifQueueItem = {
              ...item,
              status: res.cancelled ? "cancelled" : res.ok ? "done" : "error",
              progress: res.ok ? 100 : 0,
              detail: null,
              outputPath: res.outputPath,
              outputSize: res.outputSize,
              outWidth: res.width || null,
              outHeight: res.height || null,
              outFrames: res.frameCount || null,
              outDurationMs: res.durationMs || null,
              elapsedMs: res.elapsedMs || null,
              jobError: res.error,
            };
            if (res.ok && res.outputPath && !lastPreviewCandidate) {
              lastPreviewCandidate = updated;
            }
            return updated;
          }),
        );
      }

      // 2) Process videos sequentially (streaming frames to pure-Rust encoder)
      for (const item of videoItems) {
        if (cancelRequestedRef.current) {
          cancelled = true;
          break;
        }
        const res = await convertVideoItem(item, effectiveOpts);
        if (!res) continue;
        if (res.cancelled) {
          cancelled = true;
        } else if (res.ok) {
          succeeded += 1;
        } else {
          failed += 1;
        }
        setQueue((prev) =>
          prev.map((q) => {
            if (q.id !== item.id) return q;
            const updated: GifQueueItem = {
              ...q,
              status: res.cancelled ? "cancelled" : res.ok ? "done" : "error",
              progress: res.ok ? 100 : 0,
              detail: null,
              outputPath: res.outputPath,
              outputSize: res.outputSize,
              outWidth: res.width || null,
              outHeight: res.height || null,
              outFrames: res.frameCount || null,
              outDurationMs: res.durationMs || null,
              elapsedMs: res.elapsedMs || null,
              jobError: res.error,
            };
            if (res.ok && res.outputPath && !lastPreviewCandidate) {
              lastPreviewCandidate = updated;
            }
            return updated;
          }),
        );
      }

      if (cancelled) {
        onNotify("info", `GIF export cancelled (${succeeded} completed).`);
      } else if (failed > 0) {
        onNotify("error", `Created ${succeeded} GIF(s), ${failed} failed.`);
      } else if (succeeded > 0) {
        onNotify(
          "success",
          effectiveMode === "sequence"
            ? "Combined images into an animated GIF."
            : `Created ${succeeded} GIF(s) successfully.`,
        );
      }

      if (lastPreviewCandidate) {
        const candidate = lastPreviewCandidate as GifQueueItem;
        if (candidate.outputPath) {
          void loadPreviewForItem({
            id: candidate.id,
            name: effectiveMode === "sequence" ? `${sequenceName}.gif` : candidate.name,
            sizeBytes:
              effectiveMode === "sequence"
                ? nonVideoItems.reduce((sum, i) => sum + i.sizeBytes, 0)
                : candidate.sizeBytes,
            outputPath: candidate.outputPath,
            outputSize: candidate.outputSize,
            outWidth: candidate.outWidth,
            outHeight: candidate.outHeight,
            outFrames: candidate.outFrames,
            outDurationMs: candidate.outDurationMs,
            elapsedMs: candidate.elapsedMs,
          });
        }
      }
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      activeJobIdRef.current = null;
      activeVideoSessionRef.current = null;
      setIsBusy(false);
    }
  };

  const handleCancel = async () => {
    cancelRequestedRef.current = true;
    if (activeJobIdRef.current) {
      await api.cancelGifJob(activeJobIdRef.current).catch(() => undefined);
    }
    if (activeVideoSessionRef.current) {
      await api.gifVideoSessionCancel(activeVideoSessionRef.current).catch(() => undefined);
    }
  };

  const activePresetId = useMemo(() => inferActivePresetId(options), [options]);
  const balanceStep = useMemo(() => inferBalanceStep(options), [options]);
  const balanceProfile = GIF_BALANCE_PROFILES[balanceStep];
  const tradeoff = useMemo(() => describeGifTradeoff(options), [options]);

  const queueSummary = useMemo(() => {
    if (queue.length === 0) return "No media added yet";
    const done = queue.filter((q) => q.status === "done").length;
    const failed = queue.filter((q) => q.status === "error").length;
    const running = queue.filter((q) => q.status === "running").length;
    if (running > 0) return `${running} processing…`;
    if (done > 0 || failed > 0) {
      return [done > 0 ? `${done} done` : null, failed > 0 ? `${failed} failed` : null]
        .filter(Boolean)
        .join(" · ");
    }
    return effectiveMode === "sequence"
      ? `${nonVideoItems.length} images → 1 GIF`
      : `${queue.length} ${queue.length === 1 ? "file" : "files"} ready`;
  }, [effectiveMode, nonVideoItems.length, queue]);

  const submitLabel =
    readyItems.length === 0
      ? "Create GIF"
      : effectiveMode === "sequence"
        ? `Combine ${nonVideoItems.length} into 1 GIF`
        : readyItems.length === 1
          ? "Create GIF"
          : `Create ${readyItems.length} GIFs`;

  const totalBytes = queue.reduce((sum, q) => sum + q.sizeBytes, 0);

  return (
    <div className="media-workspace gif-studio">
      <header className="media-tool-header">
        <div>
          <h2>GIF Studio</h2>
          <p>
            Convert videos, animated GIFs, and images to optimized GIFs locally — pick a preset or
            fine-tune size vs speed.
          </p>
        </div>
        <div className="gif-tradeoff-pills" aria-live="polite">
          <span className="gif-metric-pill" title="Estimated file size tendency">
            <HardDrive size={12} aria-hidden="true" />
            <span>Size: {tradeoff.sizeHint}</span>
          </span>
          <span className="gif-metric-pill" title="Estimated encoding speed">
            <Gauge size={12} aria-hidden="true" />
            <span>Speed: {tradeoff.speedHint}</span>
          </span>
        </div>
      </header>

      {/* Easy One-Click Presets */}
      <section className="gif-presets-bar" aria-label="Quick presets">
        <div className="gif-presets-head">
          <span className="gif-presets-title">
            <Sparkles size={13} aria-hidden="true" />
            Easy one-click presets
          </span>
          <small>{tradeoff.summary}</small>
        </div>
        <div className="gif-preset-grid" role="group" aria-label="GIF presets">
          {GIF_PRESETS.map((preset) => {
            const isActive = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`gif-preset-card ${isActive ? "is-active" : ""}`}
                aria-pressed={isActive}
                disabled={isBusy}
                onClick={() => handleSelectPreset(preset.id)}
              >
                <span className="gif-preset-card-top">
                  <strong>{preset.label}</strong>
                  <span className="gif-preset-tag">{preset.sizeTag}</span>
                </span>
                <span className="gif-preset-tagline">{preset.tagline}</span>
                <span className="gif-preset-foot">
                  <span>{preset.bestFor}</span>
                  <span>· {preset.speedTag}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <input
        ref={fileInputRef}
        type="file"
        hidden
        multiple
        accept="video/*,.mkv,.mov,.avi,.ogv"
        onChange={(e) => {
          void handleBrowserFiles(e.target.files);
          e.target.value = "";
        }}
      />

      <div className="media-workbench">
        <div className="gif-stage-col">
          {queue.length === 0 ? (
            <div className={`media-dropzone gif-dropzone ${isDragOver ? "is-drag-over" : ""}`}>
              <span className="media-dropzone-icon" aria-hidden="true">
                <Film size={28} strokeWidth={1.5} />
              </span>
              <span className="media-dropzone-copy">
                <strong>Drop videos, GIFs, or images here</strong>
                <small>MP4, MOV, WebM, MKV · PNG, JPG, WebP, BMP, TIFF, GIF, ICO</small>
                <small className="media-dropzone-sub">
                  100% offline — pure-Rust optimizer with zero uploads or extra installs
                </small>
              </span>
              <div className="gif-dropzone-actions">
                <button
                  type="button"
                  className="aui-btn aui-btn-primary aui-btn-sm"
                  disabled={isBusy}
                  onClick={() => void handleBrowse()}
                >
                  <Upload size={13} /> Browse media
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Film size={13} /> Open large video…
                </button>
              </div>
            </div>
          ) : (
            <section
              className={`media-queue-panel ${isDragOver ? "is-drag-over" : ""}`}
              aria-label="Queued media"
            >
              <div className="media-queue-head">
                <div className="media-queue-summary">
                  <strong>
                    {queue.length} {queue.length === 1 ? "file" : "files"}
                  </strong>
                  {totalBytes > 0 && <span>{formatBytes(totalBytes)}</span>}
                </div>
                <div className="media-queue-head-actions">
                  {canSequence && (
                    <div className="segmented" role="group" aria-label="Output mode">
                      <button
                        type="button"
                        className={`segmented-btn ${effectiveMode === "batch" ? "is-active" : ""}`}
                        disabled={isBusy}
                        onClick={() => setBatchMode("batch")}
                      >
                        Separate GIFs
                      </button>
                      <button
                        type="button"
                        className={`segmented-btn ${effectiveMode === "sequence" ? "is-active" : ""}`}
                        disabled={isBusy}
                        onClick={() => setBatchMode("sequence")}
                      >
                        Combine into 1
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    disabled={isBusy}
                    onClick={() => void handleBrowse()}
                  >
                    <Plus size={13} /> Add
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    disabled={isBusy}
                    onClick={() => fileInputRef.current?.click()}
                    title="Stream a large video straight from disk without loading it into IPC memory"
                  >
                    <Film size={13} /> Large video
                  </button>
                  <button type="button" className="media-text-btn" disabled={isBusy} onClick={clearQueue}>
                    Clear
                  </button>
                </div>
              </div>

              {effectiveMode === "sequence" && (
                <div className="gif-sequence-bar">
                  <label className="gif-sequence-name">
                    <span>Output filename</span>
                    <input
                      className="aui-input"
                      type="text"
                      value={sequenceName}
                      disabled={isBusy}
                      onChange={(e) => setSequenceName(e.target.value)}
                      placeholder="slideshow"
                    />
                  </label>
                  <label className="gif-sequence-delay">
                    <span>Frame time</span>
                    <input
                      className="aui-input"
                      type="number"
                      min={20}
                      max={10000}
                      step={50}
                      value={sequenceDelayMs}
                      disabled={isBusy}
                      onChange={(e) =>
                        setSequenceDelayMs(Math.max(20, Math.min(10000, Number(e.target.value) || 500)))
                      }
                    />
                    <small>ms</small>
                  </label>
                </div>
              )}

              <div className="media-queue-list">
                {queue.map((item, idx) => {
                  const savings = formatSavings(item.sizeBytes, item.outputSize);
                  const trimLen =
                    item.kind === "video" && item.durationSecs
                      ? Math.max(0.1, (item.trimEnd ?? item.durationSecs) - item.trimStart)
                      : 0;
                  const estFrames =
                    item.kind === "video" && trimLen > 0
                      ? estimateGifFrameCount(trimLen, options.fps, options.playback)
                      : null;

                  return (
                    <div className={`media-queue-row gif-queue-row is-${item.status}`} key={item.id}>
                      <div className="gif-row-main">
                        <span className={`gif-kind-badge is-${item.kind}`} aria-label={item.kind}>
                          {item.kind === "video" ? <Film size={13} /> : <ImageIcon size={13} />}
                        </span>
                        <div className="media-queue-meta">
                          <strong title={item.path}>{item.name}</strong>
                          <small>
                            {[
                              item.ext.toUpperCase(),
                              item.width && item.height ? `${item.width}×${item.height}` : null,
                              item.frameCount && item.frameCount > 1
                                ? `${item.frameCount} frames`
                                : null,
                              item.durationSecs ? `${item.durationSecs.toFixed(1)}s` : null,
                              item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                            {item.outputSize ? ` → ${formatBytes(item.outputSize)}` : ""}
                            {savings ? ` (${savings})` : ""}
                          </small>

                          {item.kind === "video" && item.durationSecs && item.durationSecs > 0 && (
                            <div className="gif-trim-row">
                              <label>
                                Start
                                <input
                                  className="aui-input gif-trim-input"
                                  type="number"
                                  min={0}
                                  max={Math.max(0, item.durationSecs - 0.1)}
                                  step={0.5}
                                  disabled={isBusy}
                                  value={item.trimStart}
                                  onChange={(e) =>
                                    updateItemTrim(item.id, {
                                      trimStart: Number.parseFloat(e.target.value) || 0,
                                    })
                                  }
                                />
                                s
                              </label>
                              <label>
                                End
                                <input
                                  className="aui-input gif-trim-input"
                                  type="number"
                                  min={0.1}
                                  max={Number(item.durationSecs.toFixed(1))}
                                  step={0.5}
                                  disabled={isBusy}
                                  value={item.trimEnd ?? Number(item.durationSecs.toFixed(1))}
                                  onChange={(e) =>
                                    updateItemTrim(item.id, {
                                      trimEnd: Number.parseFloat(e.target.value) || item.durationSecs,
                                    })
                                  }
                                />
                                s
                              </label>
                              {estFrames !== null && (
                                <span className="gif-trim-est">
                                  ~{estFrames} frames{estFrames >= MAX_VIDEO_FRAMES ? " (max)" : ""}
                                </span>
                              )}
                            </div>
                          )}

                          {item.jobError && item.status !== "cancelled" && (
                            <span className="media-queue-error">{item.jobError}</span>
                          )}
                        </div>

                        <div className="media-queue-right">
                          {effectiveMode === "sequence" && (
                            <>
                              <button
                                type="button"
                                className="aui-icon-btn"
                                title="Move up"
                                aria-label={`Move ${item.name} up`}
                                disabled={isBusy || idx === 0}
                                onClick={() => moveItem(idx, -1)}
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                className="aui-icon-btn"
                                title="Move down"
                                aria-label={`Move ${item.name} down`}
                                disabled={isBusy || idx === queue.length - 1}
                                onClick={() => moveItem(idx, 1)}
                              >
                                <ArrowDown size={13} />
                              </button>
                            </>
                          )}
                          <span className={`media-status-text is-${item.status}`}>
                            {item.status === "ready"
                              ? "Ready"
                              : item.status === "running"
                                ? item.detail || `${Math.round(item.progress)}%`
                                : item.status === "done"
                                  ? "Done"
                                  : item.status === "cancelled"
                                    ? "Cancelled"
                                    : "Error"}
                          </span>
                          {item.outputPath && (
                            <>
                              <button
                                type="button"
                                className="aui-icon-btn"
                                title="Preview generated GIF"
                                aria-label="Preview generated GIF"
                                onClick={() =>
                                  void loadPreviewForItem({
                                    id: item.id,
                                    name: item.name,
                                    sizeBytes: item.sizeBytes,
                                    outputPath: item.outputPath!,
                                    outputSize: item.outputSize,
                                    outWidth: item.outWidth,
                                    outHeight: item.outHeight,
                                    outFrames: item.outFrames,
                                    outDurationMs: item.outDurationMs,
                                    elapsedMs: item.elapsedMs,
                                  })
                                }
                              >
                                <Eye size={14} />
                              </button>
                              <button
                                type="button"
                                className="aui-icon-btn"
                                title="Reveal GIF in folder"
                                aria-label="Reveal GIF in folder"
                                onClick={() =>
                                  void api
                                    .revealMediaInOs(item.outputPath!)
                                    .catch((err) => onNotify("error", String(err)))
                                }
                              >
                                <FolderOpen size={14} />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className="aui-icon-btn"
                            title="Remove"
                            aria-label={`Remove ${item.name}`}
                            disabled={isBusy}
                            onClick={() => removeItem(item.id)}
                          >
                            <X size={14} />
                          </button>
                        </div>
                      </div>

                      {item.status === "running" && (
                        <div className="media-row-progress" aria-hidden="true">
                          <div style={{ width: `${Math.max(6, item.progress)}%` }} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {isDragOver && <div className="media-drop-hint-bar">Release to add media to GIF Studio</div>}
            </section>
          )}

          {(preview || previewLoading) && (
            <section className="gif-preview-card" aria-label="Generated GIF preview">
              <div className="gif-preview-head">
                <div>
                  <strong>{previewLoading ? "Loading preview…" : `Preview · ${preview?.name}`}</strong>
                  {preview && !previewLoading && (
                    <small>
                      {preview.meta}
                      {preview.inputSize > 0
                        ? ` · ${formatBytes(preview.inputSize)} → ${formatBytes(preview.outputSize)}`
                        : ` · ${formatBytes(preview.outputSize)}`}
                      {formatSavings(preview.inputSize, preview.outputSize)
                        ? ` (${formatSavings(preview.inputSize, preview.outputSize)})`
                        : ""}
                    </small>
                  )}
                </div>
                {preview && (
                  <div className="gif-preview-actions">
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() =>
                        void api
                          .revealMediaInOs(preview.outputPath)
                          .catch((err) => onNotify("error", String(err)))
                      }
                    >
                      <FolderOpen size={13} /> Reveal
                    </button>
                    <button
                      type="button"
                      className="aui-icon-btn"
                      aria-label="Close preview"
                      onClick={() => setPreview(null)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
              </div>
              {preview && !previewLoading && (
                <div className="gif-preview-stage">
                  <img src={preview.blobUrl} alt={`Animated GIF preview of ${preview.name}`} />
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right Inspector Panel */}
        <aside className="media-inspector gif-inspector" aria-label="GIF settings">
          {/* One-slider Size <-> Speed / Quality balance */}
          <div className="media-inspector-group">
            <div className="media-label-row">
              <label className="media-inspector-label" htmlFor="gif-balance-slider">
                Size vs Quality &amp; Speed
              </label>
              <span className="media-value-readout">{balanceProfile.label}</span>
            </div>
            <input
              id="gif-balance-slider"
              className="media-range"
              type="range"
              min={0}
              max={GIF_BALANCE_PROFILES.length - 1}
              step={1}
              value={balanceStep}
              disabled={isBusy}
              onChange={(e) => setOptions((prev) => applyGifBalanceStep(prev, Number(e.target.value)))}
            />
            <div className="gif-balance-ticks" aria-hidden="true">
              <span>Smaller &amp; faster</span>
              <span>Balanced</span>
              <span>Best quality</span>
            </div>
            <small className="media-inspector-hint">{balanceProfile.description}</small>
          </div>

          {/* Easy Basic Controls */}
          <div className="media-inspector-group">
            <span className="media-inspector-label">Size</span>
            <div className="segmented gif-five-grid" role="group" aria-label="Output size">
              {GIF_SIZE_CHOICES.map((choice) => (
                <button
                  key={choice.label}
                  type="button"
                  disabled={isBusy}
                  aria-pressed={options.maxWidth === choice.value}
                  className={`segmented-btn gif-chip-btn ${options.maxWidth === choice.value ? "is-active" : ""}`}
                  onClick={() => updateOptions({ maxWidth: choice.value })}
                >
                  <span>{choice.label}</span>
                  <small>{choice.sub}</small>
                </button>
              ))}
            </div>
          </div>

          <div className="media-inspector-group">
            <span className="media-inspector-label">Smoothness</span>
            <div className="segmented gif-four-grid" role="group" aria-label="Frame rate smoothness">
              {GIF_FPS_CHOICES.map((choice) => (
                <button
                  key={choice.label}
                  type="button"
                  disabled={isBusy}
                  aria-pressed={options.fps === choice.value}
                  className={`segmented-btn gif-chip-btn ${options.fps === choice.value ? "is-active" : ""}`}
                  onClick={() => updateOptions({ fps: choice.value })}
                >
                  <span>{choice.label}</span>
                  <small>{choice.sub}</small>
                </button>
              ))}
            </div>
          </div>

          <div className="media-inspector-group">
            <div className="media-label-row">
              <span className="media-inspector-label">Play style</span>
              <span className="media-inspector-label">Speed</span>
            </div>
            <div className="gif-pair-row">
              <div className="segmented" role="group" aria-label="Playback style">
                {(
                  [
                    ["forward", "Normal"],
                    ["reverse", "Reverse"],
                    ["boomerang", "Ping-pong"],
                  ] as [GifPlayback, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    disabled={isBusy}
                    aria-pressed={options.playback === id}
                    className={`segmented-btn ${options.playback === id ? "is-active" : ""}`}
                    onClick={() => updateOptions({ playback: id })}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="segmented" role="group" aria-label="Playback speed">
                {GIF_SPEED_CHOICES.map((speed) => (
                  <button
                    key={speed}
                    type="button"
                    disabled={isBusy}
                    aria-pressed={options.speedMultiplier === speed}
                    className={`segmented-btn ${options.speedMultiplier === speed ? "is-active" : ""}`}
                    onClick={() => updateOptions({ speedMultiplier: speed })}
                  >
                    {speed}×
                  </button>
                ))}
              </div>
            </div>

            <div className="gif-loop-row">
              <span className="media-inspector-label">Repeat</span>
              <div className="segmented" role="group" aria-label="Loop count">
                <button
                  type="button"
                  disabled={isBusy}
                  aria-pressed={loopMode === "infinite"}
                  className={`segmented-btn ${loopMode === "infinite" ? "is-active" : ""}`}
                  onClick={() => handleLoopModeChange("infinite")}
                >
                  Forever
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  aria-pressed={loopMode === "once"}
                  className={`segmented-btn ${loopMode === "once" ? "is-active" : ""}`}
                  onClick={() => handleLoopModeChange("once")}
                >
                  Once
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  aria-pressed={loopMode === "custom"}
                  className={`segmented-btn ${loopMode === "custom" ? "is-active" : ""}`}
                  onClick={() => handleLoopModeChange("custom")}
                >
                  Times
                </button>
              </div>
              {loopMode === "custom" && (
                <input
                  className="aui-input gif-loop-input"
                  type="number"
                  min={2}
                  max={100}
                  disabled={isBusy}
                  value={customLoop}
                  aria-label="Custom repeat count"
                  onChange={(e) => {
                    const n = Math.max(2, Math.min(100, Number.parseInt(e.target.value, 10) || 2));
                    setCustomLoop(n);
                    updateOptions({ loopCount: n });
                  }}
                />
              )}
            </div>
          </div>

          {/* Collapsible Advanced Tuning */}
          <details className="gif-advanced">
            <summary className="gif-advanced-summary">
              <ChevronRight size={14} className="gif-advanced-chevron" aria-hidden="true" />
              <span>Advanced tuning</span>
              <small>colors, speed, dithering</small>
            </summary>

            <div className="gif-advanced-body">
              <div className="gif-adv-field">
                <div className="media-label-row">
                  <label htmlFor="gif-fps-exact">Exact frame rate</label>
                  <span className="media-value-readout">{options.fps} fps</span>
                </div>
                <input
                  id="gif-fps-exact"
                  className="media-range"
                  type="range"
                  min={2}
                  max={30}
                  step={1}
                  value={options.fps}
                  disabled={isBusy}
                  onChange={(e) => updateOptions({ fps: Number(e.target.value) })}
                />
              </div>

              <div className="gif-adv-field">
                <div className="media-label-row">
                  <label htmlFor="gif-width-exact">Exact max width (px)</label>
                  <span className="media-value-readout">
                    {options.maxWidth ? `${options.maxWidth}px` : "Original"}
                  </span>
                </div>
                <input
                  id="gif-width-exact"
                  className="aui-input"
                  type="number"
                  min={32}
                  max={1920}
                  placeholder="Keep original (up to 1920)"
                  disabled={isBusy}
                  value={options.maxWidth ?? ""}
                  onChange={(e) => {
                    const v = e.target.value.trim();
                    if (!v) {
                      updateOptions({ maxWidth: null });
                    } else {
                      const n = Number.parseInt(v, 10);
                      if (Number.isFinite(n)) updateOptions({ maxWidth: Math.max(32, Math.min(1920, n)) });
                    }
                  }}
                />
              </div>

              <div className="gif-adv-field">
                <span>Color palette</span>
                <div className="segmented gif-five-grid" role="group" aria-label="Max palette colors">
                  {GIF_COLOR_CHOICES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      disabled={isBusy}
                      aria-pressed={options.maxColors === c}
                      className={`segmented-btn ${options.maxColors === c ? "is-active" : ""}`}
                      onClick={() => updateOptions({ maxColors: c })}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              <div className="gif-adv-field">
                <span>Color engine</span>
                <div className="segmented gif-three-grid" role="group" aria-label="Color quantization engine">
                  {(
                    [
                      ["fast", "Fast"],
                      ["balanced", "Balanced"],
                      ["quality", "Best"],
                    ] as [GifQuantizer, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      disabled={isBusy}
                      aria-pressed={options.quantizer === id}
                      className={`segmented-btn ${options.quantizer === id ? "is-active" : ""}`}
                      onClick={() => updateOptions({ quantizer: id })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {options.quantizer === "fast" && (
                <div className="gif-adv-field">
                  <div className="media-label-row">
                    <label htmlFor="gif-encode-speed">Encoder speed</label>
                    <span className="media-value-readout">{options.encodeSpeed}/30</span>
                  </div>
                  <input
                    id="gif-encode-speed"
                    className="media-range"
                    type="range"
                    min={1}
                    max={30}
                    value={options.encodeSpeed}
                    disabled={isBusy}
                    onChange={(e) => updateOptions({ encodeSpeed: Number(e.target.value) })}
                  />
                  <small className="media-inspector-hint">
                    Higher = faster export with slightly simpler colors.
                  </small>
                </div>
              )}

              <div className="gif-adv-field">
                <span>Dithering</span>
                <div className="segmented gif-three-grid" role="group" aria-label="Dithering">
                  {(
                    [
                      ["none", "None"],
                      ["ordered", "Ordered"],
                      ["floyd", "Smooth"],
                    ] as [GifDither, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      disabled={isBusy}
                      aria-pressed={options.dither === id}
                      className={`segmented-btn ${options.dither === id ? "is-active" : ""}`}
                      onClick={() => updateOptions({ dither: id })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="gif-adv-field">
                <span>Resize filter</span>
                <div className="segmented gif-three-grid" role="group" aria-label="Resize filter">
                  {(
                    [
                      ["nearest", "Crisp"],
                      ["bilinear", "Balanced"],
                      ["lanczos3", "Sharp"],
                    ] as [GifResizeFilter, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      disabled={isBusy}
                      aria-pressed={options.resizeFilter === id}
                      className={`segmented-btn ${options.resizeFilter === id ? "is-active" : ""}`}
                      onClick={() => updateOptions({ resizeFilter: id })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="gif-adv-field">
                <label className="media-check">
                  <input
                    type="checkbox"
                    checked={options.deltaOptimize}
                    disabled={isBusy}
                    onChange={(e) => updateOptions({ deltaOptimize: e.target.checked })}
                  />
                  <span>Shrink unchanged areas (delta frames)</span>
                </label>
                {options.deltaOptimize && (
                  <>
                    <div className="media-label-row">
                      <label htmlFor="gif-fuzz">Color similarity</label>
                      <span className="media-value-readout">{options.fuzzTolerance}</span>
                    </div>
                    <input
                      id="gif-fuzz"
                      className="media-range"
                      type="range"
                      min={0}
                      max={24}
                      value={options.fuzzTolerance}
                      disabled={isBusy}
                      onChange={(e) => updateOptions({ fuzzTolerance: Number(e.target.value) })}
                    />
                    <small className="media-inspector-hint">
                      Higher values treat near-identical pixels as unchanged for much smaller files.
                    </small>
                  </>
                )}
              </div>
            </div>
          </details>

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
            summary={queueSummary}
            isBusy={isBusy}
            submitDisabled={readyItems.length === 0}
            submitLabel={submitLabel}
            onCancel={() => void handleCancel()}
            onSubmit={() => void handleConvert()}
          />
        </aside>
      </div>
    </div>
  );
}
