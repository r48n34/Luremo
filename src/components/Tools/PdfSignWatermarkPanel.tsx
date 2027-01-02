import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Eraser, PenTool, Stamp, Type, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildDefaultOutputPath } from "../../lib/pdfTools";
import { api } from "../../lib/tauri";
import type { PdfFileInfo, PdfOperationResult } from "../../types";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

interface PdfSignWatermarkPanelProps {
  activePdf: PdfFileInfo;
  isBusy: boolean;
  onStartJob: (jobId: string, message: string) => void;
  onFinishJob: (result: PdfOperationResult, label: string) => void;
  onCancelBusy: () => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

type SigSource = "draw" | "type" | "upload";

export function PdfSignWatermarkPanel({
  activePdf,
  isBusy,
  onStartJob,
  onFinishJob,
  onCancelBusy,
  onNotify,
}: PdfSignWatermarkPanelProps) {
  const [previewPage, setPreviewPage] = useState(1);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageDataUrl, setPageDataUrl] = useState<string | null>(null);
  const [pageAspect, setPageAspect] = useState(0.707);

  // Signature / stamp state
  const [useSignature, setUseSignature] = useState(true);
  const [sigSource, setSigSource] = useState<SigSource>("draw");
  const [penColor, setPenColor] = useState("#0f172a");
  const [typedName, setTypedName] = useState("Your Name");
  const [drawnDataUrl, setDrawnDataUrl] = useState<string | null>(null);
  const [uploadedDataUrl, setUploadedDataUrl] = useState<string | null>(null);
  const [stampScope, setStampScope] = useState<"current" | "all">("current");
  const [sigOpacity, setSigOpacity] = useState(1);
  const [box, setBox] = useState({ x: 0.56, y: 0.78, w: 0.28, h: 0.1 });

  // Watermark & page numbers
  const [useWatermark, setUseWatermark] = useState(false);
  const [wmText, setWmText] = useState("CONFIDENTIAL");
  const [wmPos, setWmPos] = useState<"diagonal" | "header" | "footer">("diagonal");
  const [wmOpacity, setWmOpacity] = useState(0.22);
  const [wmAngle, setWmAngle] = useState(45);
  const [wmSize, setWmSize] = useState(44);
  const [wmColor, setWmColor] = useState("#64748b");

  const [usePageNumbers, setUsePageNumbers] = useState(false);
  const [pnFormat, setPnFormat] = useState("Page {n} of {total}");
  const [pnPos, setPnPos] = useState<"bottom-center" | "bottom-right" | "top-right">(
    "bottom-center",
  );
  const [pageRange, setPageRange] = useState("");

  const padRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const drawingRef = useRef(false);
  const dragRef = useRef<{
    mode: "move" | "resize";
    startX: number;
    startY: number;
    origBox: typeof box;
  } | null>(null);

  useEffect(() => {
    setPreviewPage((p) => Math.min(Math.max(1, p), Math.max(1, activePdf.pageCount)));
  }, [activePdf.pageCount, activePdf.path]);

  // Load & cache PDFDocumentProxy once per file path
  useEffect(() => {
    let active = true;
    let pdfTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    setPdfDoc(null);
    setPageDataUrl(null);
    void (async () => {
      try {
        const bytes = await api.readPdfForPreview(activePdf.path);
        if (!active) return;
        pdfTask = pdfjsLib.getDocument({ data: bytes });
        const doc = await pdfTask.promise;
        if (active) setPdfDoc(doc);
      } catch {
        if (active) setPdfDoc(null);
      }
    })();
    return () => {
      active = false;
      void pdfTask?.destroy?.().catch(() => undefined);
    };
  }, [activePdf.path]);

  // Render only the requested page from the cached PDFDocumentProxy
  useEffect(() => {
    if (!pdfDoc) return;
    let active = true;
    let renderTask: ReturnType<Awaited<ReturnType<typeof pdfDoc.getPage>>["render"]> | null = null;
    let renderedPage: Awaited<ReturnType<typeof pdfDoc.getPage>> | null = null;
    let canvas: HTMLCanvasElement | null = null;
    void (async () => {
      try {
        const page = await pdfDoc.getPage(Math.min(previewPage, pdfDoc.numPages));
        renderedPage = page;
        if (!active) return;
        const vp = page.getViewport({ scale: 1.0 });
        canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        renderTask = page.render({ canvas, canvasContext: ctx, viewport: vp });
        await renderTask.promise;
        if (active) {
          setPageAspect(canvas.width / canvas.height);
          setPageDataUrl(canvas.toDataURL("image/png"));
        }
      } catch {
        if (active) setPageDataUrl(null);
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        renderedPage?.cleanup();
      }
    })();
    return () => {
      active = false;
      renderTask?.cancel();
    };
  }, [pdfDoc, previewPage]);

  const exportDrawnSignature = () => {
    const canvas = padRef.current;
    if (!canvas) return null;
    return canvas.toDataURL("image/png");
  };

  const clearPad = () => {
    const canvas = padRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      setDrawnDataUrl(null);
    }
  };

  const handlePadPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = padRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    drawingRef.current = true;
    canvas.setPointerCapture(e.pointerId);
    ctx.strokeStyle = penColor;
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const handlePadPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = padRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handlePadPointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    setDrawnDataUrl(exportDrawnSignature());
  };

  const handleUploadStamp = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setUploadedDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const typedStampUrl = useMemo(() => {
    if (sigSource !== "type") return null;
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 140;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = penColor;
    ctx.font = 'italic 58px "Segoe Script", "Brush Script MT", Georgia, serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(typedName.trim() || "Signature", canvas.width / 2, canvas.height / 2);
    return canvas.toDataURL("image/png");
  }, [sigSource, typedName, penColor]);

  const activeStampUrl =
    sigSource === "type"
      ? typedStampUrl
      : sigSource === "upload"
        ? uploadedDataUrl
        : drawnDataUrl;

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const stage = stageRef.current;
    if (!d || !stage) return;
    const rect = stage.getBoundingClientRect();
    const dx = (e.clientX - d.startX) / Math.max(1, rect.width);
    const dy = (e.clientY - d.startY) / Math.max(1, rect.height);
    if (d.mode === "move") {
      setBox({
        ...d.origBox,
        x: Math.min(1 - d.origBox.w, Math.max(0, d.origBox.x + dx)),
        y: Math.min(1 - d.origBox.h, Math.max(0, d.origBox.y + dy)),
      });
    } else {
      setBox({
        ...d.origBox,
        w: Math.min(1 - d.origBox.x, Math.max(0.08, d.origBox.w + dx)),
        h: Math.min(1 - d.origBox.y, Math.max(0.04, d.origBox.h + dy)),
      });
    }
  };

  const handleApply = async () => {
    if (isBusy) return;
    if (!useSignature && !useWatermark && !usePageNumbers) {
      onNotify("error", "Enable a signature/stamp, text watermark, or page numbers first.");
      return;
    }
    if (useSignature && !activeStampUrl) {
      onNotify("error", "Draw, type, or upload a signature/stamp image first.");
      return;
    }
    const defaultOut = buildDefaultOutputPath(activePdf.path, "signed");
    const outputPath = await api.pickSaveFile("Save Signed / Watermarked PDF", defaultOut, [
      { name: "PDF Document", extensions: ["pdf"] },
    ]);
    if (!outputPath) return;
    const jobId = crypto.randomUUID();
    onStartJob(jobId, "Applying signature & watermark…");
    try {
      const res = await api.stampPdf({
        jobId,
        path: activePdf.path,
        outputPath,
        pageRange: pageRange.trim(),
        imageStamp:
          useSignature && activeStampUrl
            ? {
                imageBase64: activeStampUrl,
                pageNumber: stampScope === "all" ? 0 : previewPage,
                xRatio: box.x,
                yRatio: box.y,
                widthRatio: box.w,
                heightRatio: box.h,
                opacity: sigOpacity,
              }
            : null,
        textWatermark:
          useWatermark && wmText.trim()
            ? {
                text: wmText.trim(),
                opacity: wmOpacity,
                angleDeg: wmAngle,
                fontSize: wmSize,
                colorHex: wmColor,
                position: wmPos,
              }
            : null,
        pageNumbers: usePageNumbers
          ? {
              format: pnFormat,
              position: pnPos,
              fontSize: 10,
              opacity: 0.78,
              colorHex: "#334155",
            }
          : null,
      });
      onFinishJob(res, "Stamp / Sign");
    } catch (err) {
      onCancelBusy();
      onNotify("error", String(err));
    }
  };

  return (
    <div className="pdf-sign-layout">
      <div className="pdf-options-card pdf-sign-controls">
        <div className="pdf-subhead">
          <label className="media-check">
            <input
              type="checkbox"
              checked={useSignature}
              onChange={(e) => setUseSignature(e.target.checked)}
            />
            <strong>
              <PenTool size={13} /> Signature / Stamp
            </strong>
          </label>
        </div>

        {useSignature && (
          <>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn ${sigSource === "draw" ? "is-active" : ""}`}
                onClick={() => setSigSource("draw")}
              >
                Draw
              </button>
              <button
                type="button"
                className={`segmented-btn ${sigSource === "type" ? "is-active" : ""}`}
                onClick={() => setSigSource("type")}
              >
                <Type size={12} /> Type
              </button>
              <button
                type="button"
                className={`segmented-btn ${sigSource === "upload" ? "is-active" : ""}`}
                onClick={() => setSigSource("upload")}
              >
                <Upload size={12} /> Image
              </button>
            </div>

            <div className="pdf-sig-pad-wrap" hidden={sigSource !== "draw"}>
              <canvas
                ref={padRef}
                width={480}
                height={160}
                className="pdf-sig-pad"
                onPointerDown={handlePadPointerDown}
                onPointerMove={handlePadPointerMove}
                onPointerUp={handlePadPointerUp}
                onPointerLeave={handlePadPointerUp}
              />
              <div className="pdf-sig-pad-actions">
                {["#0f172a", "#1d4ed8", "#dc2626"].map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`color-dot-btn ${penColor === c ? "is-active" : ""}`}
                    style={{ background: c }}
                    aria-label={`Pen color ${c}`}
                    onClick={() => setPenColor(c)}
                  />
                ))}
                <div className="grow" />
                <button type="button" className="media-text-btn" onClick={clearPad}>
                  <Eraser size={12} /> Clear
                </button>
              </div>
            </div>

            {sigSource === "type" && (
              <div className="pdf-field">
                Typed signature
                <input
                  className="aui-input"
                  value={typedName}
                  onChange={(e) => setTypedName(e.target.value)}
                />
              </div>
            )}

            {sigSource === "upload" && (
              <label className="aui-btn aui-btn-sm">
                <Stamp size={13} /> Choose PNG stamp
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(e) => handleUploadStamp(e.target.files?.[0])}
                />
              </label>
            )}

            <div className="pdf-panel-toolbar">
              <div className="segmented">
                <button
                  type="button"
                  className={`segmented-btn ${stampScope === "current" ? "is-active" : ""}`}
                  onClick={() => setStampScope("current")}
                >
                  Page {previewPage}
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${stampScope === "all" ? "is-active" : ""}`}
                  onClick={() => setStampScope("all")}
                >
                  All pages
                </button>
              </div>
              <label className="pdf-inline-slider">
                Opacity {Math.round(sigOpacity * 100)}%
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={sigOpacity}
                  onChange={(e) => setSigOpacity(Number(e.target.value))}
                />
              </label>
            </div>
          </>
        )}

        <hr className="pdf-divider" />

        <label className="media-check">
          <input
            type="checkbox"
            checked={useWatermark}
            onChange={(e) => setUseWatermark(e.target.checked)}
          />
          <strong>Text watermark</strong>
        </label>
        {useWatermark && (
          <div className="pdf-options-subgrid">
            <input
              className="aui-input"
              value={wmText}
              placeholder="CONFIDENTIAL"
              onChange={(e) => setWmText(e.target.value)}
            />
            <div className="pdf-panel-toolbar">
              <div className="segmented">
                {(["diagonal", "header", "footer"] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`segmented-btn ${wmPos === p ? "is-active" : ""}`}
                    onClick={() => setWmPos(p)}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <input
                type="color"
                value={wmColor}
                onChange={(e) => setWmColor(e.target.value)}
                title="Watermark color"
              />
            </div>
            <div className="qr-grid-2">
              <label className="pdf-inline-slider">
                Opacity {Math.round(wmOpacity * 100)}%
                <input
                  type="range"
                  min={0.05}
                  max={0.85}
                  step={0.05}
                  value={wmOpacity}
                  onChange={(e) => setWmOpacity(Number(e.target.value))}
                />
              </label>
              <label className="pdf-inline-slider">
                Size {wmSize}pt
                <input
                  type="range"
                  min={14}
                  max={96}
                  step={2}
                  value={wmSize}
                  onChange={(e) => setWmSize(Number(e.target.value))}
                />
              </label>
            </div>
            {wmPos === "diagonal" && (
              <label className="pdf-inline-slider">
                Angle {wmAngle}°
                <input
                  type="range"
                  min={-60}
                  max={60}
                  step={5}
                  value={wmAngle}
                  onChange={(e) => setWmAngle(Number(e.target.value))}
                />
              </label>
            )}
          </div>
        )}

        <hr className="pdf-divider" />

        <label className="media-check">
          <input
            type="checkbox"
            checked={usePageNumbers}
            onChange={(e) => setUsePageNumbers(e.target.checked)}
          />
          <strong>Page numbers</strong>
        </label>
        {usePageNumbers && (
          <div className="qr-grid-2">
            <input
              className="aui-input"
              value={pnFormat}
              onChange={(e) => setPnFormat(e.target.value)}
              title="Supports {n} and {total}"
            />
            <select
              className="aui-input"
              value={pnPos}
              onChange={(e) =>
                setPnPos(e.target.value as "bottom-center" | "bottom-right" | "top-right")
              }
            >
              <option value="bottom-center">Bottom center</option>
              <option value="bottom-right">Bottom right</option>
              <option value="top-right">Top right</option>
            </select>
          </div>
        )}

        <label className="pdf-field">
          Target pages (blank = all 1–{activePdf.pageCount})
          <input
            className="aui-input"
            placeholder="e.g. 1, 3-end"
            value={pageRange}
            onChange={(e) => setPageRange(e.target.value)}
          />
        </label>

        <button
          type="button"
          className="aui-btn aui-btn-primary"
          disabled={isBusy}
          onClick={() => void handleApply()}
        >
          Apply &amp; save PDF
        </button>
      </div>

      <div className="pdf-sign-preview-wrap">
        <div className="pdf-panel-toolbar">
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            disabled={previewPage <= 1}
            onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
          >
            Prev
          </button>
          <span>
            Page {previewPage} / {activePdf.pageCount}
          </span>
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            disabled={previewPage >= activePdf.pageCount}
            onClick={() => setPreviewPage((p) => Math.min(activePdf.pageCount, p + 1))}
          >
            Next
          </button>
          <span className="grow" />
          <small>Drag signature box to place</small>
        </div>

        <div
          ref={stageRef}
          className="pdf-sign-stage"
          style={{ aspectRatio: String(pageAspect) }}
          onPointerMove={handleStagePointerMove}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerLeave={() => {
            dragRef.current = null;
          }}
        >
          {pageDataUrl ? (
            <img src={pageDataUrl} alt={`Page ${previewPage}`} draggable={false} />
          ) : (
            <div className="pdf-blank-placeholder">Loading page preview…</div>
          )}

          {useWatermark && wmText.trim() && (
            <div
              className={`pdf-wm-preview is-${wmPos}`}
              style={{
                color: wmColor,
                opacity: wmOpacity,
                transform: wmPos === "diagonal" ? `translate(-50%, -50%) rotate(${-wmAngle}deg)` : undefined,
              }}
            >
              {wmText}
            </div>
          )}

          {useSignature && (
            <div
              className="pdf-sig-box"
              style={{
                left: `${box.x * 100}%`,
                top: `${box.y * 100}%`,
                width: `${box.w * 100}%`,
                height: `${box.h * 100}%`,
                opacity: sigOpacity,
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                dragRef.current = {
                  mode: "move",
                  startX: e.clientX,
                  startY: e.clientY,
                  origBox: box,
                };
              }}
            >
              {activeStampUrl ? (
                <img src={activeStampUrl} alt="Signature preview" draggable={false} />
              ) : (
                <span>Signature area</span>
              )}
              <div
                className="pdf-sig-resize-handle"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  dragRef.current = {
                    mode: "resize",
                    startX: e.clientX,
                    startY: e.clientY,
                    origBox: box,
                  };
                }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
