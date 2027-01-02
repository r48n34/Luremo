import {
  ArrowUpRight,
  Circle,
  ClipboardPaste,
  Copy,
  Crop,
  Download,
  EyeOff,
  FlipHorizontal,
  FlipVertical,
  Grid2x2,
  Hash,
  MousePointer2,
  Pencil,
  Redo2,
  RotateCcw,
  RotateCw,
  Square,
  Type,
  Undo2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_ADJUSTMENTS,
  FRAME_PRESETS,
  INITIAL_EDITOR_STATE,
  buildCssFilter,
  commitHistory,
  computeCenteredAspectCrop,
  computePostTransformSize,
  createHistoryState,
  drawAnnotationsToCanvas,
  getAspectRatioValue,
  mapDisplayRectToSourceCrop,
  pushHistory,
  redoHistory,
  undoHistory,
  type AspectPreset,
  type EditorAnnotation,
  type EditorDocState,
  type EditorHistoryState,
  type EditorTool,
} from "../../lib/imageEditor";
import { IMAGE_FORMAT_OPTIONS, formatBytes, isLosslessImageFormat } from "../../lib/mediaTools";
import { api } from "../../lib/tauri";
import type { ImageEditorSource, ImageOutputFormat } from "../../types";

interface ImageEditorToolProps {
  initialImagePath?: string | null;
  onConsumedInitialPath?: () => void;
  isDragOver: boolean;
  registerDropHandler: (handler: (paths: string[]) => void) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

const TOOL_BUTTONS: { id: EditorTool; label: string; icon: typeof MousePointer2 }[] = [
  { id: "select", label: "Adjust", icon: MousePointer2 },
  { id: "crop", label: "Crop", icon: Crop },
  { id: "pen", label: "Pen", icon: Pencil },
  { id: "arrow", label: "Arrow", icon: ArrowUpRight },
  { id: "rect", label: "Rect", icon: Square },
  { id: "ellipse", label: "Oval", icon: Circle },
  { id: "text", label: "Text", icon: Type },
  { id: "step", label: "Step #", icon: Hash },
  { id: "pixelate", label: "Pixelate", icon: Grid2x2 },
  { id: "blur", label: "Blur", icon: EyeOff },
  { id: "solid", label: "Mask", icon: Square },
];

const ASPECTS: AspectPreset[] = ["free", "1:1", "4:3", "16:9", "9:16", "3:2"];

export function ImageEditorTool({
  initialImagePath = null,
  onConsumedInitialPath,
  isDragOver,
  registerDropHandler,
  onNotify,
}: ImageEditorToolProps) {
  const [source, setSource] = useState<ImageEditorSource | null>(null);
  const [history, setHistory] = useState<EditorHistoryState>(() =>
    createHistoryState(INITIAL_EDITOR_STATE),
  );
  const doc = history.present;
  const past = history.past;
  const future = history.future;
  const [tool, setTool] = useState<EditorTool>("select");
  const [color, setColor] = useState("#ef4444");
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [redactStrength, setRedactStrength] = useState(18);
  const [textDraft, setTextDraft] = useState("Note");
  const [exportFormat, setExportFormat] = useState<ImageOutputFormat>("png");
  const [exportQuality, setExportQuality] = useState(90);
  const [resizeW, setResizeW] = useState("");
  const [resizeH, setResizeH] = useState("");
  const [showOriginal, setShowOriginal] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [dragBox, setDragBox] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    points: { x: number; y: number }[];
  } | null>(null);

  const imgElRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadSeqRef = useRef(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sourceRef = useRef<ImageEditorSource | null>(null);
  const sliderSnapshotRef = useRef<EditorDocState | null>(null);

  useEffect(() => {
    sourceRef.current = source;
  }, [source]);

  const cleanupTempSource = useCallback((prev: ImageEditorSource | null) => {
    if (prev?.isTemp) {
      void api.cleanupImageEditorTemp(prev.path).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    return () => cleanupTempSource(sourceRef.current);
  }, [cleanupTempSource]);

  const commit = useCallback((updater: (prev: EditorDocState) => EditorDocState) => {
    setHistory((prev) => commitHistory(prev, updater));
  }, []);

  const setDocLive = useCallback((updater: (prev: EditorDocState) => EditorDocState) => {
    setHistory((prev) => ({ ...prev, present: updater(prev.present) }));
  }, []);

  const beginSliderEdit = useCallback(() => {
    setHistory((prev) => {
      sliderSnapshotRef.current = prev.present;
      return prev;
    });
  }, []);

  const endSliderEdit = useCallback(() => {
    const snap = sliderSnapshotRef.current;
    sliderSnapshotRef.current = null;
    if (!snap) return;
    setHistory((prev) =>
      prev.present === snap
        ? prev
        : {
            past: pushHistory(prev.past, snap),
            present: prev.present,
            future: [],
          },
    );
  }, []);

  const undo = useCallback(() => {
    setHistory((prev) => undoHistory(prev));
  }, []);

  const redo = useCallback(() => {
    setHistory((prev) => redoHistory(prev));
  }, []);

  const loadFromPath = useCallback(
    async (path: string) => {
      const seq = ++loadSeqRef.current;
      try {
        const loaded = await api.loadImageEditorSource(path);
        const img = new Image();
        img.src = loaded.previewDataUrl;
        await img.decode();
        if (loadSeqRef.current !== seq) {
          cleanupTempSource(loaded);
          return;
        }
        imgElRef.current = img;
        cleanupTempSource(sourceRef.current);
        setSource(loaded);
        setHistory(createHistoryState(INITIAL_EDITOR_STATE));
        setResizeW("");
        setResizeH("");
      } catch (err) {
        if (loadSeqRef.current === seq) onNotify("error", String(err));
      }
    },
    [cleanupTempSource, onNotify],
  );

  const loadFromClipboard = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const loaded = await api.loadImageEditorClipboard();
      const img = new Image();
      img.src = loaded.previewDataUrl;
      await img.decode();
      if (loadSeqRef.current !== seq) {
        cleanupTempSource(loaded);
        return;
      }
      imgElRef.current = img;
      cleanupTempSource(sourceRef.current);
      setSource(loaded);
      setHistory(createHistoryState(INITIAL_EDITOR_STATE));
      onNotify("success", `Loaded ${loaded.width}×${loaded.height} image from clipboard.`);
    } catch (err) {
      if (loadSeqRef.current === seq) onNotify("error", String(err));
    }
  }, [cleanupTempSource, onNotify]);

  // Keyboard shortcuts scoped to Image Editor when visible
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const el = rootRef.current;
      if (!el || el.offsetParent === null) return;
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        Boolean(target?.isContentEditable);
      if (typing) return;

      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        e.preventDefault();
        redo();
      } else if (key === "v") {
        e.preventDefault();
        void loadFromClipboard();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [loadFromClipboard, redo, undo]);

  useEffect(() => {
    if (initialImagePath) {
      void loadFromPath(initialImagePath);
      onConsumedInitialPath?.();
    }
  }, [initialImagePath, loadFromPath, onConsumedInitialPath]);

  useEffect(() => {
    registerDropHandler((paths) => {
      if (paths[0]) void loadFromPath(paths[0]);
    });
  }, [loadFromPath, registerDropHandler]);

  const postSize = useMemo(() => {
    if (!source) return { width: 0, height: 0 };
    return computePostTransformSize(source.width, source.height, doc.crop, doc.rotateDeg);
  }, [doc.crop, doc.rotateDeg, source]);

  // Render cached base layer (image + filter + redactions + committed annotations)
  // only when the document or image changes, never on every pointermove.
  useEffect(() => {
    const img = imgElRef.current;
    const canvas = canvasRef.current;
    if (!canvas || !img || !source) return;

    const crop = showOriginal ? null : doc.crop;
    const rot = showOriginal ? 0 : ((doc.rotateDeg % 360) + 360) % 360;
    const sx = crop ? crop.x * img.naturalWidth : 0;
    const sy = crop ? crop.y * img.naturalHeight : 0;
    const sw = crop ? Math.max(1, crop.width * img.naturalWidth) : img.naturalWidth;
    const sh = crop ? Math.max(1, crop.height * img.naturalHeight) : img.naturalHeight;

    const targetW = rot === 90 || rot === 270 ? Math.round(sh) : Math.round(sw);
    const targetH = rot === 90 || rot === 270 ? Math.round(sw) : Math.round(sh);
    const maxDisplay = 1400;
    const scale = Math.min(1, maxDisplay / Math.max(1, targetW, targetH));
    const width = Math.max(1, Math.round(targetW * scale));
    const height = Math.max(1, Math.round(targetH * scale));

    let baseCanvas = baseCanvasRef.current;
    if (!baseCanvas) {
      baseCanvas = document.createElement("canvas");
      baseCanvasRef.current = baseCanvas;
    }
    if (baseCanvas.width !== width || baseCanvas.height !== height) {
      baseCanvas.width = width;
      baseCanvas.height = height;
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const ctx = baseCanvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    ctx.save();
    ctx.filter = showOriginal ? "none" : buildCssFilter(doc.adjustments);
    ctx.translate(width / 2, height / 2);
    if (!showOriginal) {
      ctx.rotate((rot * Math.PI) / 180);
      ctx.scale(doc.flipH ? -1 : 1, doc.flipV ? -1 : 1);
    }
    const drawW = rot === 90 || rot === 270 ? height : width;
    const drawH = rot === 90 || rot === 270 ? width : height;
    ctx.drawImage(img, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (!showOriginal) {
      let baseSnap: HTMLCanvasElement | null = null;
      if (doc.redactions.some((r) => r.kind === "blur" || r.kind === "pixelate")) {
        baseSnap = document.createElement("canvas");
        baseSnap.width = width;
        baseSnap.height = height;
        baseSnap.getContext("2d")?.drawImage(baseCanvas, 0, 0);
      }

      for (const red of doc.redactions) {
        const rx = Math.round(red.x * width);
        const ry = Math.round(red.y * height);
        const rw = Math.max(1, Math.round(red.width * width));
        const rh = Math.max(1, Math.round(red.height * height));
        if (red.kind === "solid") {
          ctx.fillStyle = red.color || "#111827";
          ctx.fillRect(rx, ry, rw, rh);
        } else if (red.kind === "blur" && baseSnap) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(rx, ry, rw, rh);
          ctx.clip();
          ctx.filter = `blur(${Math.max(6, red.strength / 2)}px)`;
          ctx.drawImage(baseSnap, 0, 0);
          ctx.restore();
        } else if (baseSnap) {
          const bs = Math.max(6, Math.round(red.strength * scale));
          const mini = document.createElement("canvas");
          mini.width = Math.max(1, Math.round(rw / bs));
          mini.height = Math.max(1, Math.round(rh / bs));
          const mctx = mini.getContext("2d");
          if (mctx) {
            mctx.drawImage(baseSnap, rx, ry, rw, rh, 0, 0, mini.width, mini.height);
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(mini, 0, 0, mini.width, mini.height, rx, ry, rw, rh);
            ctx.restore();
          }
          mini.width = 0;
          mini.height = 0;
        }
      }
      if (baseSnap) {
        baseSnap.width = 0;
        baseSnap.height = 0;
      }

      drawAnnotationsToCanvas(ctx, width, height, doc.annotations);
    }

    const displayCtx = canvas.getContext("2d");
    if (displayCtx) {
      displayCtx.clearRect(0, 0, width, height);
      displayCtx.drawImage(baseCanvas, 0, 0);
    }
  }, [doc, showOriginal, source]);

  // Composite active drag preview onto the display canvas via rAF without reallocating.
  useEffect(() => {
    const canvas = canvasRef.current;
    const baseCanvas = baseCanvasRef.current;
    if (!canvas || !baseCanvas || !source) return;
    const raf = window.requestAnimationFrame(() => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(baseCanvas, 0, 0);
      if (!dragBox || showOriginal) return;
      ctx.save();
      if (tool === "crop") {
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(
          Math.min(dragBox.startX, dragBox.curX) * canvas.width,
          Math.min(dragBox.startY, dragBox.curY) * canvas.height,
          Math.abs(dragBox.curX - dragBox.startX) * canvas.width,
          Math.abs(dragBox.curY - dragBox.startY) * canvas.height,
        );
      } else if (tool === "pen" && dragBox.points.length > 1) {
        drawAnnotationsToCanvas(ctx, canvas.width, canvas.height, [
          { id: "tmp", kind: "pen", color, strokeWidth, points: dragBox.points },
        ]);
      } else if (tool === "arrow" || tool === "rect" || tool === "ellipse") {
        drawAnnotationsToCanvas(ctx, canvas.width, canvas.height, [
          {
            id: "tmp",
            kind: tool,
            color,
            strokeWidth,
            x: tool === "arrow" ? dragBox.startX : Math.min(dragBox.startX, dragBox.curX),
            y: tool === "arrow" ? dragBox.startY : Math.min(dragBox.startY, dragBox.curY),
            width:
              tool === "arrow"
                ? dragBox.curX - dragBox.startX
                : Math.abs(dragBox.curX - dragBox.startX),
            height:
              tool === "arrow"
                ? dragBox.curY - dragBox.startY
                : Math.abs(dragBox.curY - dragBox.startY),
          },
        ]);
      } else if (tool === "pixelate" || tool === "blur" || tool === "solid") {
        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(
          Math.min(dragBox.startX, dragBox.curX) * canvas.width,
          Math.min(dragBox.startY, dragBox.curY) * canvas.height,
          Math.abs(dragBox.curX - dragBox.startX) * canvas.width,
          Math.abs(dragBox.curY - dragBox.startY) * canvas.height,
        );
      }
      ctx.restore();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [color, doc, dragBox, showOriginal, source, strokeWidth, tool]);

  const getPointerNorm = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!source || tool === "select" || showOriginal) return;
    const pt = getPointerNorm(e);
    if (tool === "step") {
      const nextStep = doc.annotations.filter((a) => a.kind === "step").length + 1;
      const ann: EditorAnnotation = {
        id: crypto.randomUUID(),
        kind: "step",
        color,
        strokeWidth,
        x: pt.x,
        y: pt.y,
        stepNumber: nextStep,
      };
      commit((prev) => ({ ...prev, annotations: [...prev.annotations, ann] }));
      return;
    }
    if (tool === "text") {
      const label = textDraft.trim();
      if (!label) return;
      const ann: EditorAnnotation = {
        id: crypto.randomUUID(),
        kind: "text",
        color,
        strokeWidth,
        x: pt.x,
        y: pt.y,
        text: label,
      };
      commit((prev) => ({ ...prev, annotations: [...prev.annotations, ann] }));
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragBox({ startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y, points: [pt] });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragBox) return;
    const pt = getPointerNorm(e);
    setDragBox((prev) =>
      prev
        ? {
            ...prev,
            curX: pt.x,
            curY: pt.y,
            points: tool === "pen" ? [...prev.points, pt] : prev.points,
          }
        : null,
    );
  };

  const handlePointerUp = () => {
    if (!dragBox) return;
    const box = dragBox;
    setDragBox(null);
    const minX = Math.min(box.startX, box.curX);
    const minY = Math.min(box.startY, box.curY);
    const w = Math.abs(box.curX - box.startX);
    const h = Math.abs(box.curY - box.startY);

    if (tool === "crop" && w > 0.02 && h > 0.02) {
      commit((prev) => ({
        ...prev,
        crop: mapDisplayRectToSourceCrop(
          { x: minX, y: minY, width: w, height: h },
          prev.rotateDeg,
          prev.flipH,
          prev.flipV,
          prev.crop,
        ),
      }));
      return;
    }
    if (tool === "pen" && box.points.length > 1) {
      commit((prev) => ({
        ...prev,
        annotations: [
          ...prev.annotations,
          { id: crypto.randomUUID(), kind: "pen", color, strokeWidth, points: box.points },
        ],
      }));
      return;
    }
    if ((tool === "rect" || tool === "ellipse" || tool === "arrow") && (w > 0.01 || h > 0.01)) {
      commit((prev) => ({
        ...prev,
        annotations: [
          ...prev.annotations,
          {
            id: crypto.randomUUID(),
            kind: tool,
            color,
            strokeWidth,
            x: tool === "arrow" ? box.startX : minX,
            y: tool === "arrow" ? box.startY : minY,
            width: tool === "arrow" ? box.curX - box.startX : w,
            height: tool === "arrow" ? box.curY - box.startY : h,
          },
        ],
      }));
      return;
    }
    if ((tool === "pixelate" || tool === "blur" || tool === "solid") && w > 0.01 && h > 0.01) {
      commit((prev) => ({
        ...prev,
        redactions: [
          ...prev.redactions,
          { x: minX, y: minY, width: w, height: h, kind: tool, strength: redactStrength, color },
        ],
      }));
    }
  };

  const renderOverlayPng = (): string | null => {
    if (doc.annotations.length === 0 || !postSize.width || !postSize.height) return null;
    const off = document.createElement("canvas");
    off.width = Math.min(postSize.width, 3200);
    off.height = Math.round((postSize.height / Math.max(1, postSize.width)) * off.width);
    const ctx = off.getContext("2d");
    if (!ctx) return null;
    drawAnnotationsToCanvas(ctx, off.width, off.height, doc.annotations);
    return off.toDataURL("image/png");
  };

  const handleExport = async (copyOnly: boolean) => {
    if (!source || exporting) return;
    let outputPath: string | null = null;
    if (!copyOnly) {
      const ext = IMAGE_FORMAT_OPTIONS.find((f) => f.id === exportFormat)?.ext ?? "png";
      const stem = source.name.replace(/\.[^.]+$/, "");
      outputPath = await api.pickSaveFile("Export Edited Image", `${stem}_edited.${ext}`, [
        { name: `${exportFormat.toUpperCase()} Image`, extensions: [ext] },
      ]);
      if (!outputPath) return;
    }

    setExporting(true);
    try {
      const tw = Number.parseInt(resizeW, 10);
      const th = Number.parseInt(resizeH, 10);
      const res = await api.exportEditedImage({
        sourcePath: source.path,
        crop: doc.crop,
        rotateDeg: doc.rotateDeg,
        flipH: doc.flipH,
        flipV: doc.flipV,
        targetWidth: Number.isFinite(tw) && tw > 0 ? tw : null,
        targetHeight: Number.isFinite(th) && th > 0 ? th : null,
        adjustments: doc.adjustments,
        redactions: doc.redactions,
        overlayPngBase64: renderOverlayPng(),
        frame: doc.frame.enabled ? doc.frame : null,
        format: exportFormat,
        quality: exportQuality,
        outputPath,
        copyToClipboard: copyOnly,
      });
      if (copyOnly) {
        onNotify("success", `Copied ${res.width}×${res.height} image to clipboard.`);
      } else {
        onNotify(
          "success",
          `Saved ${res.width}×${res.height} (${formatBytes(res.sizeBytes)}).`,
        );
      }
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      setExporting(false);
    }
  };

  const lossless = isLosslessImageFormat(exportFormat);

  return (
    <div className="media-workspace" ref={rootRef}>
      <header className="media-tool-header">
        <div>
          <h2>Fast image editor</h2>
          <p>Instant canvas editing with full-resolution Rust export.</p>
        </div>
        <div className="ie-top-actions">
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            onClick={() => {
              void api.pickSingleImage("Open Image to Edit").then((p) => {
                if (p) void loadFromPath(p);
              });
            }}
          >
            <Upload size={13} /> Open
          </button>
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            onClick={() => void loadFromClipboard()}
          >
            <ClipboardPaste size={13} /> Paste
          </button>
          {source && (
            <>
              <button
                type="button"
                className="aui-icon-btn"
                title="Undo"
                disabled={past.length === 0}
                onClick={undo}
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Redo"
                disabled={future.length === 0}
                onClick={redo}
              >
                <Redo2 size={14} />
              </button>
              <button
                type="button"
                className={`aui-btn aui-btn-sm ${showOriginal ? "aui-btn-primary" : ""}`}
                onPointerDown={() => setShowOriginal(true)}
                onPointerUp={() => setShowOriginal(false)}
                onPointerLeave={() => setShowOriginal(false)}
              >
                Compare
              </button>
              <button
                type="button"
                className="aui-btn aui-btn-sm"
                disabled={exporting}
                onClick={() => void handleExport(true)}
              >
                <Copy size={13} /> Copy
              </button>
              <button
                type="button"
                className="aui-btn aui-btn-primary aui-btn-sm"
                disabled={exporting}
                onClick={() => void handleExport(false)}
              >
                <Download size={13} /> Export
              </button>
            </>
          )}
        </div>
      </header>

      {!source ? (
        <button
          type="button"
          className={`media-dropzone ${isDragOver ? "is-drag-over" : ""}`}
          onClick={() => {
            void api.pickSingleImage("Open Image to Edit").then((p) => {
              if (p) void loadFromPath(p);
            });
          }}
        >
          <span className="media-dropzone-icon">
            <Crop size={28} strokeWidth={1.5} />
          </span>
          <span className="media-dropzone-copy">
            <strong>Drop an image to edit or paste from clipboard</strong>
            <small>Crop, rotate, annotate, pixelate sensitive text, and add polished frames</small>
          </span>
          <span className="media-dropzone-btn">
            <Upload size={13} /> Choose image
          </span>
        </button>
      ) : (
        <div className="ie-shell">
          <div className="ie-tool-rail" role="toolbar" aria-label="Image editing tools">
            {TOOL_BUTTONS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`ie-tool-btn ${tool === id ? "is-active" : ""}`}
                title={label}
                aria-pressed={tool === id}
                onClick={() => setTool(id)}
              >
                <Icon size={15} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="ie-canvas-stage">
            <div
              className="ie-frame-wrap"
              style={
                doc.frame.enabled && !showOriginal
                  ? {
                      padding: `${Math.min(48, Math.round(doc.frame.padding * 0.6))}px`,
                      background: `linear-gradient(135deg, ${doc.frame.background}, ${doc.frame.gradientEnd ?? doc.frame.background})`,
                      borderRadius: "10px",
                    }
                  : undefined
              }
            >
              <canvas
                ref={canvasRef}
                className={`ie-canvas tool-${tool}`}
                style={
                  doc.frame.enabled && !showOriginal
                    ? {
                        borderRadius: `${Math.round(doc.frame.radius * 0.7)}px`,
                        boxShadow: doc.frame.shadow
                          ? "0 18px 40px rgba(0,0,0,0.42)"
                          : undefined,
                      }
                    : undefined
                }
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={() => setDragBox(null)}
              />
            </div>
            <div className="ie-canvas-meta">
              <span>
                {source.name} · {source.width}×{source.height} → {postSize.width}×{postSize.height}
              </span>
              {doc.crop && (
                <button
                  type="button"
                  className="media-text-btn"
                  onClick={() => commit((p) => ({ ...p, crop: null }))}
                >
                  Reset crop
                </button>
              )}
              <button
                type="button"
                className="media-text-btn"
                onClick={() => commit(() => INITIAL_EDITOR_STATE)}
              >
                Reset all
              </button>
            </div>
          </div>

          <aside className="media-inspector ie-inspector">
            <div className="media-inspector-group">
              <span className="media-inspector-label">Transform</span>
              <div className="ie-btn-row">
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => commit((p) => ({ ...p, rotateDeg: (p.rotateDeg + 270) % 360 }))}
                >
                  <RotateCcw size={13} /> -90°
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => commit((p) => ({ ...p, rotateDeg: (p.rotateDeg + 90) % 360 }))}
                >
                  <RotateCw size={13} /> +90°
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => commit((p) => ({ ...p, flipH: !p.flipH }))}
                >
                  <FlipHorizontal size={13} />
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => commit((p) => ({ ...p, flipV: !p.flipV }))}
                >
                  <FlipVertical size={13} />
                </button>
              </div>
              <div className="segmented media-format-grid is-wrap">
                {ASPECTS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="segmented-btn"
                    onClick={() => {
                      const ratio = getAspectRatioValue(preset);
                      commit((p) => ({
                        ...p,
                        crop:
                          ratio === null
                            ? null
                            : computeCenteredAspectCrop(source.width, source.height, ratio),
                      }));
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {(tool === "pen" ||
              tool === "arrow" ||
              tool === "rect" ||
              tool === "ellipse" ||
              tool === "text" ||
              tool === "step" ||
              tool === "solid") && (
              <div className="media-inspector-group">
                <span className="media-inspector-label">Stroke &amp; label</span>
                <div className="qr-color-input">
                  <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
                  <input
                    className="aui-input"
                    type="range"
                    min={2}
                    max={14}
                    value={strokeWidth}
                    onChange={(e) => setStrokeWidth(Number(e.target.value))}
                  />
                </div>
                {tool === "text" && (
                  <input
                    className="aui-input"
                    placeholder="Text to stamp…"
                    value={textDraft}
                    onChange={(e) => setTextDraft(e.target.value)}
                  />
                )}
              </div>
            )}

            {(tool === "pixelate" || tool === "blur") && (
              <div className="media-inspector-group">
                <div className="media-label-row">
                  <span className="media-inspector-label">Privacy strength</span>
                  <span className="media-value-readout">{redactStrength}px</span>
                </div>
                <input
                  className="media-range"
                  type="range"
                  min={6}
                  max={48}
                  value={redactStrength}
                  onChange={(e) => setRedactStrength(Number(e.target.value))}
                />
              </div>
            )}

            <div className="media-inspector-group">
              <div className="media-label-row">
                <span className="media-inspector-label">Adjustments</span>
                <button
                  type="button"
                  className="media-text-btn"
                  onClick={() => commit((p) => ({ ...p, adjustments: { ...DEFAULT_ADJUSTMENTS } }))}
                >
                  Reset
                </button>
              </div>
              <label className="ie-slider-label">
                Brightness ({doc.adjustments.brightness})
                <input
                  className="media-range"
                  type="range"
                  min={-80}
                  max={80}
                  value={doc.adjustments.brightness}
                  onPointerDown={beginSliderEdit}
                  onPointerUp={endSliderEdit}
                  onChange={(e) =>
                    setDocLive((p) => ({
                      ...p,
                      adjustments: { ...p.adjustments, brightness: Number(e.target.value) },
                    }))
                  }
                />
              </label>
              <label className="ie-slider-label">
                Contrast ({doc.adjustments.contrast})
                <input
                  className="media-range"
                  type="range"
                  min={-80}
                  max={80}
                  value={doc.adjustments.contrast}
                  onPointerDown={beginSliderEdit}
                  onPointerUp={endSliderEdit}
                  onChange={(e) =>
                    setDocLive((p) => ({
                      ...p,
                      adjustments: { ...p.adjustments, contrast: Number(e.target.value) },
                    }))
                  }
                />
              </label>
              <label className="ie-slider-label">
                Saturation ({doc.adjustments.saturation})
                <input
                  className="media-range"
                  type="range"
                  min={-100}
                  max={100}
                  value={doc.adjustments.saturation}
                  onPointerDown={beginSliderEdit}
                  onPointerUp={endSliderEdit}
                  onChange={(e) =>
                    setDocLive((p) => ({
                      ...p,
                      adjustments: { ...p.adjustments, saturation: Number(e.target.value) },
                    }))
                  }
                />
              </label>
              <div className="ie-btn-row">
                <button
                  type="button"
                  className={`aui-btn aui-btn-sm ${doc.adjustments.grayscale ? "aui-btn-primary" : ""}`}
                  onClick={() =>
                    commit((p) => ({
                      ...p,
                      adjustments: { ...p.adjustments, grayscale: !p.adjustments.grayscale },
                    }))
                  }
                >
                  B&amp;W
                </button>
                <button
                  type="button"
                  className={`aui-btn aui-btn-sm ${doc.adjustments.sepia ? "aui-btn-primary" : ""}`}
                  onClick={() =>
                    commit((p) => ({
                      ...p,
                      adjustments: { ...p.adjustments, sepia: !p.adjustments.sepia },
                    }))
                  }
                >
                  Sepia
                </button>
                <button
                  type="button"
                  className={`aui-btn aui-btn-sm ${doc.adjustments.invert ? "aui-btn-primary" : ""}`}
                  onClick={() =>
                    commit((p) => ({
                      ...p,
                      adjustments: { ...p.adjustments, invert: !p.adjustments.invert },
                    }))
                  }
                >
                  Invert
                </button>
              </div>
            </div>

            <div className="media-inspector-group">
              <label className="media-check">
                <input
                  type="checkbox"
                  checked={doc.frame.enabled}
                  onChange={(e) =>
                    commit((p) => ({ ...p, frame: { ...p.frame, enabled: e.target.checked } }))
                  }
                />
                <span>Screenshot frame &amp; shadow</span>
              </label>
              {doc.frame.enabled && (
                <>
                  <div className="ie-swatch-row">
                    {FRAME_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className="ie-swatch"
                        title={preset.label}
                        style={{
                          background: `linear-gradient(135deg, ${preset.bg}, ${preset.end})`,
                        }}
                        onClick={() =>
                          commit((p) => ({
                            ...p,
                            frame: { ...p.frame, background: preset.bg, gradientEnd: preset.end },
                          }))
                        }
                      />
                    ))}
                  </div>
                  <label className="ie-slider-label">
                    Padding ({doc.frame.padding}px)
                    <input
                      className="media-range"
                      type="range"
                      min={0}
                      max={120}
                      value={doc.frame.padding}
                      onPointerDown={beginSliderEdit}
                      onPointerUp={endSliderEdit}
                      onChange={(e) =>
                        setDocLive((p) => ({
                          ...p,
                          frame: { ...p.frame, padding: Number(e.target.value) },
                        }))
                      }
                    />
                  </label>
                  <label className="ie-slider-label">
                    Radius ({doc.frame.radius}px)
                    <input
                      className="media-range"
                      type="range"
                      min={0}
                      max={48}
                      value={doc.frame.radius}
                      onPointerDown={beginSliderEdit}
                      onPointerUp={endSliderEdit}
                      onChange={(e) =>
                        setDocLive((p) => ({
                          ...p,
                          frame: { ...p.frame, radius: Number(e.target.value) },
                        }))
                      }
                    />
                  </label>
                </>
              )}
            </div>

            <div className="media-inspector-group">
              <span className="media-inspector-label">Export</span>
              <div className="segmented media-format-grid is-wrap">
                {IMAGE_FORMAT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`segmented-btn ${exportFormat === opt.id ? "is-active" : ""}`}
                    onClick={() => setExportFormat(opt.id)}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
              </div>
              {!lossless && (
                <label className="ie-slider-label">
                  Quality ({exportQuality}%)
                  <input
                    className="media-range"
                    type="range"
                    min={1}
                    max={100}
                    value={exportQuality}
                    onChange={(e) => setExportQuality(Number(e.target.value))}
                  />
                </label>
              )}
              <div className="tool-px-row">
                <label>
                  W (px)
                  <input
                    className="aui-input"
                    type="number"
                    placeholder={String(postSize.width)}
                    value={resizeW}
                    onChange={(e) => setResizeW(e.target.value)}
                  />
                </label>
                <label>
                  H (px)
                  <input
                    className="aui-input"
                    type="number"
                    placeholder={String(postSize.height)}
                    value={resizeH}
                    onChange={(e) => setResizeH(e.target.value)}
                  />
                </label>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
