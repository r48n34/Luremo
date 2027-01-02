import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Copy, Download, FileText, Image as ImageIcon } from "lucide-react";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { parsePageRanges } from "../../lib/pdfTools";
import { api } from "../../lib/tauri";
import type { PdfFileInfo, PdfOperationResult } from "../../types";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

interface PdfExportPanelProps {
  activePdf: PdfFileInfo;
  isBusy: boolean;
  cancelRef?: MutableRefObject<(() => void) | null>;
  onStartJob: (jobId: string, message: string) => void;
  onFinishJob: (result: PdfOperationResult, label: string) => void;
  onCancelBusy: () => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

export function PdfExportPanel({
  activePdf,
  isBusy,
  cancelRef,
  onStartJob,
  onFinishJob,
  onCancelBusy,
  onNotify,
}: PdfExportPanelProps) {
  const [pageRange, setPageRange] = useState("");
  const [dpi, setDpi] = useState<72 | 150 | 200 | 300>(150);
  const [format, setFormat] = useState<"png" | "jpeg" | "webp">("png");
  const [overwrite, setOverwrite] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [extractingText, setExtractingText] = useState(false);
  const [extractedText, setExtractedText] = useState("");
  const cancelExportRef = useRef(false);

  useEffect(() => {
    if (!cancelRef) return;
    cancelRef.current = () => {
      cancelExportRef.current = true;
    };
    return () => {
      cancelRef.current = null;
    };
  }, [cancelRef]);

  const handleExportImages = async () => {
    if (isBusy) return;
    const parsed = parsePageRanges(pageRange, activePdf.pageCount);
    if (!parsed.ok) {
      onNotify("error", parsed.error);
      return;
    }
    const outputDir = await api.pickFolder("Select folder for exported page images");
    if (!outputDir) return;

    cancelExportRef.current = false;
    const jobId = crypto.randomUUID();
    onStartJob(jobId, "Rendering & saving PDF pages…");
    let pdfTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    const savedPaths: string[] = [];
    let totalBytes = 0;
    try {
      const bytes = await api.readPdfForPreview(activePdf.path);
      pdfTask = pdfjsLib.getDocument({ data: bytes });
      const doc = await pdfTask.promise;
      const scale = dpi / 72;
      const mime =
        format === "jpeg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png";
      const quality = format === "png" ? undefined : 0.9;
      const prefix = activePdf.name.replace(/\.pdf$/i, "");
      const total = parsed.pages.length;

      // Stream-render and flush one page at a time to avoid buffering huge 300 DPI arrays in RAM/IPC
      for (let idx = 0; idx < total; idx += 1) {
        if (cancelExportRef.current) {
          onFinishJob(
            {
              outputPaths: savedPaths,
              pageCount: savedPaths.length,
              inputSizeBytes: 0,
              outputSizeBytes: totalBytes,
              cancelled: true,
            },
            "Export",
          );
          return;
        }
        const pageNum = parsed.pages[idx];
        setExportStatus(`Rendering & saving page ${idx + 1} / ${total}…`);
        const page = await doc.getPage(pageNum);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;
        if (format === "jpeg") {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        const imageBase64 = canvas.toDataURL(mime, quality);
        // Release backing store immediately after encoding
        canvas.width = 0;
        canvas.height = 0;

        const batchRes = await api.savePdfExportedPages({
          jobId: `${jobId}-${pageNum}`,
          outputDir,
          prefix,
          format,
          pages: [{ pageNumber: pageNum, imageBase64 }],
          overwrite,
        });
        if (batchRes.cancelled) {
          onFinishJob(
            {
              outputPaths: savedPaths,
              pageCount: savedPaths.length,
              inputSizeBytes: 0,
              outputSizeBytes: totalBytes,
              cancelled: true,
            },
            "Export",
          );
          return;
        }
        savedPaths.push(...batchRes.outputPaths);
        totalBytes += batchRes.outputSizeBytes;
      }

      onFinishJob(
        {
          outputPaths: savedPaths,
          pageCount: savedPaths.length,
          inputSizeBytes: 0,
          outputSizeBytes: totalBytes,
          cancelled: false,
        },
        `Exported ${savedPaths.length} image(s)`,
      );
    } catch (err) {
      onCancelBusy();
      onNotify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setExportStatus(null);
      cancelExportRef.current = false;
      void pdfTask?.destroy?.().catch(() => undefined);
    }
  };

  const handleExtractText = async () => {
    if (extractingText) return;
    const parsed = parsePageRanges(pageRange, activePdf.pageCount);
    if (!parsed.ok) {
      onNotify("error", parsed.error);
      return;
    }
    setExtractingText(true);
    let pdfTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    try {
      const bytes = await api.readPdfForPreview(activePdf.path);
      pdfTask = pdfjsLib.getDocument({ data: bytes });
      const doc = await pdfTask.promise;
      const chunks: string[] = [];
      for (const pageNum of parsed.pages) {
        const page = await doc.getPage(pageNum);
        const tc = await page.getTextContent();
        const text = tc.items
          .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : ""))
          .join("")
          .trim();
        chunks.push(`--- Page ${pageNum} ---\n${text}`);
      }
      setExtractedText(chunks.join("\n\n"));
      onNotify("success", `Extracted text from ${parsed.pages.length} page(s).`);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setExtractingText(false);
      void pdfTask?.destroy?.().catch(() => undefined);
    }
  };

  const handleSaveText = async () => {
    if (!extractedText) return;
    const defaultPath = activePdf.path.replace(/\.pdf$/i, "") + ".txt";
    const outputPath = await api.pickSaveFile("Save Extracted Text", defaultPath, [
      { name: "Text File", extensions: ["txt"] },
    ]);
    if (!outputPath) return;
    try {
      const res = await api.savePdfExtractedText({ outputPath, text: extractedText });
      onFinishJob(res, "Save text");
    } catch (err) {
      onNotify("error", String(err));
    }
  };

  return (
    <div className="pdf-options-card">
      <div className="pdf-subhead">
        <strong>
          <ImageIcon size={14} /> Export pages as images
        </strong>
        <small>Rendered locally at crisp DPI using the built-in PDF engine.</small>
      </div>

      <div className="qr-grid-2">
        <label className="pdf-field">
          Page range (blank = all 1–{activePdf.pageCount})
          <input
            className="aui-input"
            placeholder="e.g. 1-3, 5, 8-end"
            value={pageRange}
            disabled={isBusy}
            onChange={(e) => setPageRange(e.target.value)}
          />
        </label>
        <div className="pdf-field">
          Resolution (DPI)
          <div className="segmented">
            {([72, 150, 200, 300] as const).map((val) => (
              <button
                key={val}
                type="button"
                className={`segmented-btn ${dpi === val ? "is-active" : ""}`}
                onClick={() => setDpi(val)}
              >
                {val}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="pdf-panel-toolbar">
        <div className="segmented">
          {(["png", "jpeg", "webp"] as const).map((f) => (
            <button
              key={f}
              type="button"
              className={`segmented-btn ${format === f ? "is-active" : ""}`}
              onClick={() => setFormat(f)}
            >
              {f.toUpperCase()}
            </button>
          ))}
        </div>
        <label className="media-check">
          <input
            type="checkbox"
            checked={overwrite}
            onChange={(e) => setOverwrite(e.target.checked)}
          />
          <span>Overwrite existing files</span>
        </label>
        <div className="grow" />
        {exportStatus && (
          <>
            <small>{exportStatus}</small>
            <button
              type="button"
              className="media-text-btn"
              onClick={() => {
                cancelExportRef.current = true;
              }}
            >
              Stop
            </button>
          </>
        )}
        <button
          type="button"
          className="aui-btn aui-btn-primary aui-btn-sm"
          disabled={isBusy}
          onClick={() => void handleExportImages()}
        >
          <Download size={13} /> Choose folder &amp; export
        </button>
      </div>

      <hr className="pdf-divider" />

      <div className="pdf-subhead">
        <strong>
          <FileText size={14} /> Extract text
        </strong>
        <small>Pull selectable text from the chosen page range — copy or save as `.txt`.</small>
      </div>

      <div className="pdf-panel-toolbar">
        <button
          type="button"
          className="aui-btn aui-btn-sm"
          disabled={extractingText}
          onClick={() => void handleExtractText()}
        >
          {extractingText ? "Extracting…" : "Extract text"}
        </button>
        {extractedText && (
          <>
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              onClick={() =>
                void navigator.clipboard
                  .writeText(extractedText)
                  .then(() => onNotify("info", "Extracted text copied"))
                  .catch(() => onNotify("error", "Could not copy text"))
              }
            >
              <Copy size={13} /> Copy all
            </button>
            <button
              type="button"
              className="aui-btn aui-btn-primary aui-btn-sm"
              onClick={() => void handleSaveText()}
            >
              Save .txt
            </button>
          </>
        )}
      </div>

      {extractedText && (
        <textarea
          className="util-pane-textarea pdf-text-out"
          rows={10}
          readOnly
          value={extractedText}
        />
      )}
    </div>
  );
}
