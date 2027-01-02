import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  PlusSquare,
  RotateCcw,
  RotateCw,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { formatPdfRotation } from "../../lib/pdfTools";
import { api } from "../../lib/tauri";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export interface OrganizedPageItem {
  id: string;
  sourcePage: number | null; // 1-indexed, null = blank page
  rotateDeg: number;
  selected: boolean;
}

interface PdfThumbnailGridProps {
  pdfPath: string;
  pages: OrganizedPageItem[];
  disabled?: boolean;
  onChange: (next: OrganizedPageItem[]) => void;
}

export function PdfThumbnailGrid({
  pdfPath,
  pages,
  disabled = false,
  onChange,
}: PdfThumbnailGridProps) {
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(false);
  const [thumbError, setThumbError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let pdfTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;

    async function loadThumbs() {
      setLoading(true);
      setThumbError(null);
      setThumbs({});
      try {
        const bytes = await api.readPdfForPreview(pdfPath);
        if (!active) return;
        pdfTask = pdfjsLib.getDocument({ data: bytes });
        const doc = await pdfTask.promise;
        const maxPages = Math.min(doc.numPages, 60);
        for (let p = 1; p <= maxPages; p += 1) {
          if (!active) return;
          const page = await doc.getPage(p);
          if (!active) {
            page.cleanup();
            return;
          }
          const viewport = page.getViewport({ scale: 0.36 });
          const canvas = document.createElement("canvas");
          try {
            canvas.width = Math.max(1, Math.round(viewport.width));
            canvas.height = Math.max(1, Math.round(viewport.height));
            const ctx = canvas.getContext("2d");
            if (ctx) {
              await page.render({ canvas, canvasContext: ctx, viewport }).promise;
              const url = canvas.toDataURL("image/jpeg", 0.72);
              if (active) {
                setThumbs((prev) => ({ ...prev, [p]: url }));
              }
            }
          } finally {
            canvas.width = 0;
            canvas.height = 0;
            page.cleanup();
          }
        }
      } catch (err) {
        if (active) {
          setThumbError(
            err instanceof Error ? err.message : "Could not render visual thumbnails for this PDF.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadThumbs();
    return () => {
      active = false;
      void pdfTask?.destroy?.().catch(() => undefined);
    };
  }, [pdfPath]);

  const moveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= pages.length) return;
    const next = [...pages];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    onChange(next);
  };

  const rotateItem = (id: string, delta: number) => {
    onChange(
      pages.map((p) =>
        p.id === id ? { ...p, rotateDeg: (((p.rotateDeg + delta) % 360) + 360) % 360 } : p,
      ),
    );
  };

  const removeItem = (id: string) => {
    onChange(pages.filter((p) => p.id !== id));
  };

  const toggleSelect = (id: string) => {
    onChange(pages.map((p) => (p.id === id ? { ...p, selected: !p.selected } : p)));
  };

  const insertBlankAfter = (index: number) => {
    const blank: OrganizedPageItem = {
      id: `blank-${crypto.randomUUID()}`,
      sourcePage: null,
      rotateDeg: 0,
      selected: false,
    };
    const next = [...pages];
    next.splice(index + 1, 0, blank);
    onChange(next);
  };

  const duplicateItem = (index: number) => {
    const src = pages[index];
    if (!src) return;
    const copy: OrganizedPageItem = {
      ...src,
      id: `dup-${crypto.randomUUID().slice(0, 8)}`,
      selected: false,
    };
    const next = [...pages];
    next.splice(index + 1, 0, copy);
    onChange(next);
  };

  return (
    <div className="pdf-thumb-section">
      {(loading || thumbError) && (
        <div className="pdf-thumb-status">
          {loading ? "Rendering local page previews…" : `Preview note: ${thumbError}`}
        </div>
      )}

      <div className="pdf-thumb-grid">
        {pages.map((item, idx) => {
          const thumb = item.sourcePage ? thumbs[item.sourcePage] : null;
          return (
            <div
              key={item.id}
              className={`pdf-page-card ${item.selected ? "is-selected" : ""}`}
            >
              <button
                type="button"
                className="pdf-page-preview"
                aria-pressed={item.selected}
                disabled={disabled}
                onClick={() => toggleSelect(item.id)}
                title="Click to select/deselect page"
              >
                {item.sourcePage === null ? (
                  <span className="pdf-blank-placeholder">Blank page</span>
                ) : thumb ? (
                  <img
                    src={thumb}
                    alt={`Page ${item.sourcePage}`}
                    style={{ transform: `rotate(${item.rotateDeg}deg)` }}
                  />
                ) : (
                  <span className="pdf-blank-placeholder">Page {item.sourcePage}</span>
                )}
                <span className="pdf-page-badge">#{idx + 1}</span>
                {item.rotateDeg !== 0 && (
                  <span className="pdf-rot-badge">{formatPdfRotation(item.rotateDeg)}</span>
                )}
              </button>

              <div className="pdf-page-meta">
                <span>
                  {item.sourcePage === null ? "Blank" : `Orig. p.${item.sourcePage}`}
                </span>
                <div className="pdf-page-actions">
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Move left"
                    disabled={disabled || idx === 0}
                    onClick={() => moveItem(idx, -1)}
                  >
                    <ArrowLeft size={12} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Move right"
                    disabled={disabled || idx === pages.length - 1}
                    onClick={() => moveItem(idx, 1)}
                  >
                    <ArrowRight size={12} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Rotate left 90°"
                    disabled={disabled}
                    onClick={() => rotateItem(item.id, -90)}
                  >
                    <RotateCcw size={12} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Rotate right 90°"
                    disabled={disabled}
                    onClick={() => rotateItem(item.id, 90)}
                  >
                    <RotateCw size={12} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Insert blank page after"
                    disabled={disabled}
                    onClick={() => insertBlankAfter(idx)}
                  >
                    <PlusSquare size={12} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Duplicate page"
                    disabled={disabled}
                    onClick={() => duplicateItem(idx)}
                  >
                    <Copy size={12} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn danger"
                    title="Remove page"
                    disabled={disabled || pages.length <= 1}
                    onClick={() => removeItem(item.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
