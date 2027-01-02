import { listen } from "@tauri-apps/api/event";
import {
  ArrowDown,
  ArrowUp,
  Download,
  FileImage,
  FilePlus2,
  FolderOpen,
  Info,
  Layers,
  Lock,
  PenTool,
  Scissors,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
} from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import {
  IMAGE_ACCEPTED_EXTS,
  PDF_ACCEPTED_EXTS,
  filterSupportedPaths,
  formatBytes,
  formatSavings,
} from "../../lib/mediaTools";
import { buildDefaultOutputPath, validateSplitRanges } from "../../lib/pdfTools";
import { api } from "../../lib/tauri";
import type { PdfFileInfo, PdfOperationResult, PdfProgressEvent } from "../../types";
import type { OrganizedPageItem } from "./PdfThumbnailGrid";

const PdfThumbnailGrid = lazy(() =>
  import("./PdfThumbnailGrid").then((m) => ({ default: m.PdfThumbnailGrid })),
);
const PdfExportPanel = lazy(() =>
  import("./PdfExportPanel").then((m) => ({ default: m.PdfExportPanel })),
);
const PdfSignWatermarkPanel = lazy(() =>
  import("./PdfSignWatermarkPanel").then((m) => ({ default: m.PdfSignWatermarkPanel })),
);

export type PdfTab =
  | "merge"
  | "split"
  | "organize"
  | "images"
  | "export"
  | "sign"
  | "optimize"
  | "security";

interface MergeRow extends PdfFileInfo {
  pageRange: string;
}

interface PdfStudioToolProps {
  initialTab?: PdfTab;
  isDragOver: boolean;
  registerDropHandler: (handler: (paths: string[]) => void) => void;
  onBusyChange?: (busy: boolean) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

const PDF_TABS: { id: PdfTab; label: string; icon: typeof Layers }[] = [
  { id: "merge", label: "Merge", icon: Layers },
  { id: "split", label: "Split", icon: Scissors },
  { id: "organize", label: "Organize", icon: Sparkles },
  { id: "images", label: "Images → PDF", icon: FileImage },
  { id: "export", label: "Export", icon: Download },
  { id: "sign", label: "Sign & Mark", icon: PenTool },
  { id: "optimize", label: "Compress", icon: Info },
  { id: "security", label: "Security", icon: Lock },
];

export function PdfStudioTool({
  initialTab = "merge",
  isDragOver,
  registerDropHandler,
  onBusyChange,
  onNotify,
}: PdfStudioToolProps) {
  const [tab, setTab] = useState<PdfTab>(initialTab);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [progressMsg, setProgressMsg] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const [lastResult, setLastResult] = useState<PdfOperationResult | null>(null);

  // Merge state
  const [mergeList, setMergeList] = useState<MergeRow[]>([]);
  const [addBookmarks, setAddBookmarks] = useState(true);

  // Single-PDF state (shared by Split / Organize / Info)
  const [activePdf, setActivePdf] = useState<PdfFileInfo | null>(null);
  const [splitMode, setSplitMode] = useState<"eachPage" | "everyN" | "ranges">("everyN");
  const [everyN, setEveryN] = useState(1);
  const [splitRanges, setSplitRanges] = useState("1-2; 3-end");
  const [splitPrefix, setSplitPrefix] = useState("");

  // Organize state
  const [orgPages, setOrgPages] = useState<OrganizedPageItem[]>([]);

  // Images -> PDF state
  const [imagePaths, setImagePaths] = useState<string[]>([]);
  const [imgPageSize, setImgPageSize] = useState<"a4" | "letter" | "fit">("a4");
  const [imgOrientation, setImgOrientation] = useState<"auto" | "portrait" | "landscape">("auto");
  const [imgMargin, setImgMargin] = useState(24);

  // Metadata / Optimize / Compress state
  const [metaTitle, setMetaTitle] = useState("");
  const [metaAuthor, setMetaAuthor] = useState("");
  const [metaSubject, setMetaSubject] = useState("");
  const [metaKeywords, setMetaKeywords] = useState("");
  const [compressStreams, setCompressStreams] = useState(true);
  const [compressPreset, setCompressPreset] = useState<
    "stream" | "light" | "balanced" | "compact" | "custom"
  >("balanced");
  const [compressMaxEdge, setCompressMaxEdge] = useState(1350);
  const [compressQuality, setCompressQuality] = useState(72);
  const [stripMeta, setStripMeta] = useState(false);

  // Security state
  const [lockPassword, setLockPassword] = useState("");
  const [lockOwnerPassword, setLockOwnerPassword] = useState("");
  const [lockAlgo, setLockAlgo] = useState<"aes256" | "aes128">("aes256");
  const [allowPrint, setAllowPrint] = useState(true);
  const [allowCopy, setAllowCopy] = useState(true);
  const [allowModify, setAllowModify] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState("");

  const isBusy = Boolean(busyJobId);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  const busyJobIdRef = useRef<string | null>(null);
  busyJobIdRef.current = busyJobId;
  const exportCancelRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<PdfProgressEvent>("pdf-job-progress", (event) => {
      if (!active || event.payload.jobId !== busyJobIdRef.current) return;
      setProgressPct(event.payload.progress);
      setProgressMsg(event.payload.message);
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

  const loadSinglePdf = useCallback(
    async (path: string) => {
      try {
        const [info] = await api.probePdfFiles([path]);
        if (!info) return;
        if (info.error) {
          onNotify("error", info.error);
          return;
        }
        setActivePdf(info);
        if (info.encrypted) {
          onNotify("info", `${info.name} is password-protected. Use the Security tab to unlock it.`);
        }
        setMetaTitle(info.title ?? "");
        setMetaAuthor(info.author ?? "");
        setMetaSubject(info.subject ?? "");
        setMetaKeywords(info.keywords ?? "");
        setSplitPrefix(info.name.replace(/\.pdf$/i, ""));
        setOrgPages(
          Array.from({ length: info.pageCount }, (_, i) => ({
            id: `p-${i + 1}-${crypto.randomUUID().slice(0, 6)}`,
            sourcePage: i + 1,
            rotateDeg: 0,
            selected: false,
          })),
        );
      } catch (err) {
        onNotify("error", String(err));
      }
    },
    [onNotify],
  );

  const addMergePdfs = useCallback(
    async (paths: string[]) => {
      const { valid, rejected } = filterSupportedPaths(paths, PDF_ACCEPTED_EXTS);
      if (rejected.length > 0) {
        onNotify("error", `Skipped ${rejected.length} non-PDF file(s).`);
      }
      if (valid.length === 0) return;
      try {
        const probed = await api.probePdfFiles(valid);
        setMergeList((prev) => {
          const seen = new Set(prev.map((i) => i.path.toLowerCase()));
          const additions: MergeRow[] = [];
          for (const info of probed) {
            if (info.error) {
              onNotify("error", `${info.name}: ${info.error}`);
              continue;
            }
            const key = info.path.toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              additions.push({ ...info, pageRange: "" });
            }
          }
          return [...prev, ...additions];
        });
      } catch (err) {
        onNotify("error", String(err));
      }
    },
    [onNotify],
  );

  useEffect(() => {
    registerDropHandler((paths) => {
      if (tab === "images") {
        const { valid } = filterSupportedPaths(paths, IMAGE_ACCEPTED_EXTS);
        if (valid.length > 0) setImagePaths((prev) => [...prev, ...valid]);
        return;
      }
      if (tab === "merge") {
        void addMergePdfs(paths);
        return;
      }
      const { valid } = filterSupportedPaths(paths, PDF_ACCEPTED_EXTS);
      if (valid[0]) void loadSinglePdf(valid[0]);
    });
  }, [addMergePdfs, loadSinglePdf, registerDropHandler, tab]);

  const finishJob = (res: PdfOperationResult, label: string) => {
    setBusyJobId(null);
    setProgressPct(0);
    setProgressMsg("");
    setLastResult(res);
    if (res.cancelled) {
      onNotify("info", `${label} cancelled.`);
    } else {
      onNotify("success", `${label} complete (${res.pageCount} page(s)).`);
    }
  };

  const handleMerge = async () => {
    if (mergeList.length === 0 || isBusy) return;
    const defaultOut = buildDefaultOutputPath(mergeList[0].path, "merged");
    const outputPath = await api.pickSaveFile("Save Merged PDF", defaultOut, [
      { name: "PDF Document", extensions: ["pdf"] },
    ]);
    if (!outputPath) return;
    const jobId = crypto.randomUUID();
    setBusyJobId(jobId);
    setProgressMsg("Starting merge…");
    try {
      const res = await api.mergePdfs({
        jobId,
        inputs: mergeList.map((m) => ({
          path: m.path,
          pageRange: m.pageRange.trim() || null,
        })),
        outputPath,
        addBookmarks,
      });
      finishJob(res, "Merge");
    } catch (err) {
      setBusyJobId(null);
      onNotify("error", String(err));
    }
  };

  const handleSplit = async () => {
    if (!activePdf || isBusy) return;
    if (splitMode === "ranges") {
      const valid = validateSplitRanges(splitRanges, activePdf.pageCount);
      if (!valid.ok) {
        onNotify("error", valid.error);
        return;
      }
    }
    const outputDir = await api.pickFolder("Select folder for split PDFs");
    if (!outputDir) return;
    const jobId = crypto.randomUUID();
    setBusyJobId(jobId);
    setProgressMsg("Splitting PDF…");
    try {
      const res = await api.splitPdf({
        jobId,
        path: activePdf.path,
        outputDir,
        mode: splitMode,
        everyN: splitMode === "everyN" ? Math.max(1, everyN) : null,
        ranges: splitMode === "ranges" ? splitRanges : null,
        prefix: splitPrefix.trim() || null,
      });
      finishJob(res, `Split into ${res.outputPaths.length} file(s)`);
    } catch (err) {
      setBusyJobId(null);
      onNotify("error", String(err));
    }
  };

  const handleOrganizeSave = async (selectedOnly: boolean) => {
    if (!activePdf || isBusy) return;
    const items = selectedOnly ? orgPages.filter((p) => p.selected) : orgPages;
    if (items.length === 0) {
      onNotify("error", "Select at least one page first.");
      return;
    }
    const defaultOut = buildDefaultOutputPath(
      activePdf.path,
      selectedOnly ? "extracted" : "organized",
    );
    const outputPath = await api.pickSaveFile("Save PDF", defaultOut, [
      { name: "PDF Document", extensions: ["pdf"] },
    ]);
    if (!outputPath) return;
    const jobId = crypto.randomUUID();
    setBusyJobId(jobId);
    setProgressMsg("Saving PDF…");
    try {
      const res = await api.organizePdf({
        jobId,
        path: activePdf.path,
        pages: items.map((p) => ({ sourcePage: p.sourcePage, rotateDeg: p.rotateDeg })),
        outputPath,
      });
      finishJob(res, selectedOnly ? "Extract" : "Organize");
    } catch (err) {
      setBusyJobId(null);
      onNotify("error", String(err));
    }
  };

  const handleImagesToPdf = async () => {
    if (imagePaths.length === 0 || isBusy) return;
    const defaultOut = buildDefaultOutputPath(imagePaths[0], "images");
    const outputPath = await api.pickSaveFile("Save PDF", defaultOut, [
      { name: "PDF Document", extensions: ["pdf"] },
    ]);
    if (!outputPath) return;
    const jobId = crypto.randomUUID();
    setBusyJobId(jobId);
    setProgressMsg("Building PDF…");
    try {
      const res = await api.imagesToPdf({
        jobId,
        paths: imagePaths,
        outputPath,
        pageSize: imgPageSize,
        orientation: imgOrientation,
        marginPt: imgMargin,
      });
      finishJob(res, "Images to PDF");
    } catch (err) {
      setBusyJobId(null);
      onNotify("error", String(err));
    }
  };

  const handleUpdateMetadata = async () => {
    if (!activePdf || isBusy) return;
    const defaultOut = buildDefaultOutputPath(activePdf.path, "optimized");
    const outputPath = await api.pickSaveFile("Save Optimized PDF", defaultOut, [
      { name: "PDF Document", extensions: ["pdf"] },
    ]);
    if (!outputPath) return;
    const jobId = crypto.randomUUID();
    setBusyJobId(jobId);
    setProgressMsg("Optimizing PDF…");
    try {
      const res = await api.updatePdfMetadata({
        jobId,
        path: activePdf.path,
        outputPath,
        title: metaTitle,
        author: metaAuthor,
        subject: metaSubject,
        keywords: metaKeywords,
        compress: compressStreams,
      });
      finishJob(res, "Optimize");
    } catch (err) {
      setBusyJobId(null);
      onNotify("error", String(err));
    }
  };

  const handleCompressPdf = async () => {
    if (!activePdf || isBusy) return;
    const defaultOut = buildDefaultOutputPath(activePdf.path, "compressed");
    const outputPath = await api.pickSaveFile("Save Compressed PDF", defaultOut, [
      { name: "PDF Document", extensions: ["pdf"] },
    ]);
    if (!outputPath) return;
    const jobId = crypto.randomUUID();
    setBusyJobId(jobId);
    setProgressMsg("Compressing PDF images…");
    try {
      const res = await api.compressPdfImages({
        jobId,
        path: activePdf.path,
        outputPath,
        preset: compressPreset,
        maxImageEdge: compressPreset === "custom" ? compressMaxEdge : null,
        jpegQuality: compressPreset === "custom" ? compressQuality : null,
        stripMetadata: stripMeta,
      });
      finishJob(res, "Compress");
    } catch (err) {
      setBusyJobId(null);
      onNotify("error", String(err));
    }
  };

  const handleEncryptPdf = async () => {
    if (!activePdf || isBusy) return;
    if (!lockPassword) {
      onNotify("error", "Enter a user password to lock the PDF.");
      return;
    }
    const defaultOut = buildDefaultOutputPath(activePdf.path, "locked");
    const outputPath = await api.pickSaveFile("Save Locked PDF", defaultOut, [
      { name: "PDF Document", extensions: ["pdf"] },
    ]);
    if (!outputPath) return;
    const jobId = crypto.randomUUID();
    setBusyJobId(jobId);
    setProgressMsg("Encrypting PDF…");
    try {
      const res = await api.encryptPdf({
        jobId,
        path: activePdf.path,
        outputPath,
        userPassword: lockPassword,
        ownerPassword: lockOwnerPassword || null,
        algorithm: lockAlgo,
        allowPrint,
        allowCopy,
        allowModify,
      });
      finishJob(res, "Lock PDF");
    } catch (err) {
      setBusyJobId(null);
      onNotify("error", String(err));
    }
  };

  const handleDecryptPdf = async () => {
    if (!activePdf || isBusy) return;
    if (!unlockPassword) {
      onNotify("error", "Enter the password to unlock this PDF.");
      return;
    }
    const defaultOut = buildDefaultOutputPath(activePdf.path, "unlocked");
    const outputPath = await api.pickSaveFile("Save Unlocked PDF", defaultOut, [
      { name: "PDF Document", extensions: ["pdf"] },
    ]);
    if (!outputPath) return;
    const jobId = crypto.randomUUID();
    setBusyJobId(jobId);
    setProgressMsg("Unlocking PDF…");
    try {
      const res = await api.decryptPdf({
        jobId,
        path: activePdf.path,
        outputPath,
        password: unlockPassword,
      });
      finishJob(res, "Unlock PDF");
    } catch (err) {
      setBusyJobId(null);
      onNotify("error", String(err));
    }
  };

  const moveItem = <T,>(arr: T[], idx: number, delta: -1 | 1): T[] => {
    const target = idx + delta;
    if (target < 0 || target >= arr.length) return arr;
    const next = [...arr];
    const [m] = next.splice(idx, 1);
    next.splice(target, 0, m);
    return next;
  };

  const renderSinglePdfPicker = () => (
    <div className={`pdf-source-bar ${isDragOver ? "is-drag-over" : ""}`}>
      {activePdf ? (
        <>
          <div className="grow">
            <strong title={activePdf.path}>
              {activePdf.name} {activePdf.encrypted && <span className="pdf-lock-badge">Locked</span>}
            </strong>
            <small>
              {activePdf.pageCount} page(s) · PDF {activePdf.pdfVersion} ·{" "}
              {formatBytes(activePdf.sizeBytes)}
            </small>
          </div>
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            disabled={isBusy}
            onClick={() => {
              void api
                .pickPdfFiles(false, "Choose PDF")
                .then((p) => {
                  if (p[0]) void loadSinglePdf(p[0]);
                });
            }}
          >
            Change PDF
          </button>
        </>
      ) : (
        <button
          type="button"
          className="media-dropzone pdf-compact-drop"
          onClick={() => {
            void api
              .pickPdfFiles(false, "Choose PDF")
              .then((p) => {
                if (p[0]) void loadSinglePdf(p[0]);
              });
          }}
        >
          <span className="media-dropzone-icon">
            <Upload size={24} />
          </span>
          <span className="media-dropzone-copy">
            <strong>Choose or drop a PDF</strong>
            <small>Processed locally with pure Rust — no uploads</small>
          </span>
        </button>
      )}
    </div>
  );

  return (
    <div className="media-workspace">
      <header className="media-tool-header">
        <div>
          <h2>PDF Studio</h2>
          <p>PDFsam-style local toolkit powered by pure Rust — no uploads or installs.</p>
        </div>
        <div className="segmented pdf-tabs" role="tablist" aria-label="PDF operations">
          {PDF_TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`segmented-btn ${tab === id ? "is-active" : ""}`}
              onClick={() => setTab(id)}
            >
              <Icon size={13} /> {label}
            </button>
          ))}
        </div>
      </header>

      {isBusy && (
        <div className="pdf-progress-bar">
          <div className="media-label-row">
            <span>{progressMsg || "Working…"}</span>
            <button
              type="button"
              className="media-text-btn"
              onClick={() => {
                exportCancelRef.current?.();
                if (busyJobId) void api.cancelPdfJob(busyJobId);
              }}
            >
              Cancel
            </button>
          </div>
          <div className="media-row-progress is-static">
            <div style={{ width: `${Math.max(8, progressPct)}%` }} />
          </div>
        </div>
      )}

      {lastResult && !lastResult.cancelled && lastResult.outputPaths.length > 0 && (
        <div className="pdf-result-banner">
          <span>
            Saved {lastResult.outputPaths.length} file(s) · {lastResult.pageCount} page(s)
            {lastResult.inputSizeBytes > 0 && (
              <>
                {" "}
                · {formatBytes(lastResult.inputSizeBytes)} → {formatBytes(lastResult.outputSizeBytes)}
                {formatSavings(lastResult.inputSizeBytes, lastResult.outputSizeBytes)
                  ? ` (${formatSavings(lastResult.inputSizeBytes, lastResult.outputSizeBytes)})`
                  : ""}
              </>
            )}
            {lastResult.inputSizeBytes === 0 && (
              <> · {formatBytes(lastResult.outputSizeBytes)}</>
            )}
          </span>
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            onClick={() =>
              void api
                .revealMediaInOs(lastResult.outputPaths[0])
                .catch((err) => onNotify("error", String(err)))
            }
          >
            <FolderOpen size={13} /> Reveal
          </button>
        </div>
      )}

      {tab === "merge" && (
        <div className="pdf-panel">
          <div className="pdf-panel-toolbar">
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              disabled={isBusy}
              onClick={() => {
                void api.pickPdfFiles(true, "Add PDFs to Merge").then((p) => void addMergePdfs(p));
              }}
            >
              <FilePlus2 size={13} /> Add PDFs
            </button>
            <label className="media-check">
              <input
                type="checkbox"
                checked={addBookmarks}
                onChange={(e) => setAddBookmarks(e.target.checked)}
              />
              <span>Add outline bookmark per file</span>
            </label>
            <div className="grow" />
            {mergeList.length > 0 && (
              <button
                type="button"
                className="media-text-btn"
                disabled={isBusy}
                onClick={() => setMergeList([])}
              >
                Clear
              </button>
            )}
            <button
              type="button"
              className="aui-btn aui-btn-primary aui-btn-sm"
              disabled={isBusy || mergeList.length === 0}
              onClick={() => void handleMerge()}
            >
              Merge {mergeList.length} PDF{mergeList.length === 1 ? "" : "s"}
            </button>
          </div>

          {mergeList.length === 0 ? (
            <button
              type="button"
              className={`media-dropzone pdf-compact-drop ${isDragOver ? "is-drag-over" : ""}`}
              onClick={() => {
                void api.pickPdfFiles(true, "Add PDFs to Merge").then((p) => void addMergePdfs(p));
              }}
            >
              <span className="media-dropzone-icon">
                <Layers size={26} />
              </span>
              <span className="media-dropzone-copy">
                <strong>Drop PDFs to merge</strong>
                <small>Reorder files and optionally specify page ranges like 1-3, 5, 7-end</small>
              </span>
            </button>
          ) : (
            <div className="pdf-queue-list">
              {mergeList.map((item, idx) => (
                <div className="pdf-queue-row" key={item.path}>
                  <div className="grow">
                    <strong title={item.path}>{item.name}</strong>
                    <small>
                      {item.pageCount} page(s) · {formatBytes(item.sizeBytes)}
                    </small>
                  </div>
                  <input
                    className="aui-input pdf-range-input"
                    placeholder="All pages (e.g. 1-3, 5)"
                    value={item.pageRange}
                    disabled={isBusy}
                    onChange={(e) => {
                      const val = e.target.value;
                      setMergeList((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, pageRange: val } : row)),
                      );
                    }}
                  />
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Move up"
                    disabled={idx === 0 || isBusy}
                    onClick={() => setMergeList((prev) => moveItem(prev, idx, -1))}
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Move down"
                    disabled={idx === mergeList.length - 1 || isBusy}
                    onClick={() => setMergeList((prev) => moveItem(prev, idx, 1))}
                  >
                    <ArrowDown size={13} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn danger"
                    title="Remove"
                    disabled={isBusy}
                    onClick={() => setMergeList((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "split" && (
        <div className="pdf-panel">
          {renderSinglePdfPicker()}
          {activePdf && (
            <div className="pdf-options-card">
              <div className="segmented" role="radiogroup" aria-label="Split mode">
                <button
                  type="button"
                  className={`segmented-btn ${splitMode === "eachPage" ? "is-active" : ""}`}
                  onClick={() => setSplitMode("eachPage")}
                >
                  Every page
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${splitMode === "everyN" ? "is-active" : ""}`}
                  onClick={() => setSplitMode("everyN")}
                >
                  Every N pages
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${splitMode === "ranges" ? "is-active" : ""}`}
                  onClick={() => setSplitMode("ranges")}
                >
                  Custom ranges
                </button>
              </div>

              {splitMode === "everyN" && (
                <label className="pdf-field">
                  Pages per file
                  <input
                    className="aui-input"
                    type="number"
                    min={1}
                    max={activePdf.pageCount}
                    value={everyN}
                    onChange={(e) => setEveryN(Math.max(1, Number(e.target.value) || 1))}
                  />
                </label>
              )}
              {splitMode === "ranges" && (
                <label className="pdf-field">
                  Ranges separated by semicolons (e.g. 1-3; 4-6; 7-end)
                  <input
                    className="aui-input"
                    value={splitRanges}
                    onChange={(e) => setSplitRanges(e.target.value)}
                  />
                </label>
              )}
              <label className="pdf-field">
                Output filename prefix
                <input
                  className="aui-input"
                  value={splitPrefix}
                  onChange={(e) => setSplitPrefix(e.target.value)}
                />
              </label>

              <div>
                <button
                  type="button"
                  className="aui-btn aui-btn-primary"
                  disabled={isBusy}
                  onClick={() => void handleSplit()}
                >
                  <Scissors size={14} /> Choose folder &amp; split
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "organize" && (
        <div className="pdf-panel">
          {renderSinglePdfPicker()}
          {activePdf && (
            <>
              <div className="pdf-panel-toolbar">
                <span>
                  {orgPages.length} page(s) · {orgPages.filter((p) => p.selected).length} selected
                </span>
                <button
                  type="button"
                  className="media-text-btn"
                  disabled={isBusy}
                  onClick={() => {
                    const allSelected = orgPages.every((p) => p.selected);
                    setOrgPages((prev) => prev.map((p) => ({ ...p, selected: !allSelected })));
                  }}
                >
                  {orgPages.every((p) => p.selected) ? "Clear selection" : "Select all"}
                </button>
                <button
                  type="button"
                  className="media-text-btn"
                  disabled={isBusy}
                  onClick={() =>
                    setOrgPages((prev) =>
                      prev.map((p) => ({ ...p, rotateDeg: (p.rotateDeg + 90) % 360 })),
                    )
                  }
                >
                  Rotate all +90°
                </button>
                <button
                  type="button"
                  className="media-text-btn"
                  disabled={isBusy}
                  onClick={() =>
                    setOrgPages(
                      Array.from({ length: activePdf.pageCount }, (_, i) => ({
                        id: `p-${i + 1}-${crypto.randomUUID().slice(0, 6)}`,
                        sourcePage: i + 1,
                        rotateDeg: 0,
                        selected: false,
                      })),
                    )
                  }
                >
                  Reset
                </button>
                <div className="grow" />
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={isBusy || orgPages.every((p) => !p.selected)}
                  onClick={() => void handleOrganizeSave(true)}
                >
                  Extract selected
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-primary aui-btn-sm"
                  disabled={isBusy || orgPages.length === 0}
                  onClick={() => void handleOrganizeSave(false)}
                >
                  Save organized PDF
                </button>
              </div>
              <Suspense fallback={<div className="pdf-thumb-status">Loading PDF preview engine…</div>}>
                <PdfThumbnailGrid
                  pdfPath={activePdf.path}
                  pages={orgPages}
                  disabled={isBusy}
                  onChange={setOrgPages}
                />
              </Suspense>
            </>
          )}
        </div>
      )}

      {tab === "images" && (
        <div className="pdf-panel">
          <div className="pdf-panel-toolbar">
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              disabled={isBusy}
              onClick={() => {
                void api
                  .pickMediaImages()
                  .then((picked) => picked.length > 0 && setImagePaths((p) => [...p, ...picked]));
              }}
            >
              <FilePlus2 size={13} /> Add images
            </button>
            <div className="segmented">
              {(["a4", "letter", "fit"] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  className={`segmented-btn ${imgPageSize === sz ? "is-active" : ""}`}
                  onClick={() => setImgPageSize(sz)}
                >
                  {sz === "fit" ? "Fit" : sz.toUpperCase()}
                </button>
              ))}
            </div>
            <div className="segmented">
              {(["auto", "portrait", "landscape"] as const).map((ori) => (
                <button
                  key={ori}
                  type="button"
                  disabled={imgPageSize === "fit"}
                  className={`segmented-btn ${imgOrientation === ori ? "is-active" : ""}`}
                  onClick={() => setImgOrientation(ori)}
                >
                  {ori}
                </button>
              ))}
            </div>
            <label className="pdf-margin-field">
              Margin
              <input
                className="aui-input"
                type="number"
                min={0}
                max={96}
                value={imgMargin}
                onChange={(e) => setImgMargin(Math.max(0, Math.min(96, Number(e.target.value) || 0)))}
              />
            </label>
            <div className="grow" />
            <button
              type="button"
              className="aui-btn aui-btn-primary aui-btn-sm"
              disabled={isBusy || imagePaths.length === 0}
              onClick={() => void handleImagesToPdf()}
            >
              Create PDF ({imagePaths.length})
            </button>
          </div>

          {imagePaths.length === 0 ? (
            <button
              type="button"
              className={`media-dropzone pdf-compact-drop ${isDragOver ? "is-drag-over" : ""}`}
              onClick={() => {
                void api
                  .pickMediaImages()
                  .then((picked) => picked.length > 0 && setImagePaths((p) => [...p, ...picked]));
              }}
            >
              <span className="media-dropzone-icon">
                <FileImage size={26} />
              </span>
              <span className="media-dropzone-copy">
                <strong>Drop images to pack into a PDF</strong>
                <small>PNG, JPEG, WebP, BMP, TIFF, GIF</small>
              </span>
            </button>
          ) : (
            <div className="pdf-queue-list">
              {imagePaths.map((p, idx) => (
                <div className="pdf-queue-row" key={`${p}-${idx}`}>
                  <div className="grow">
                    <strong title={p}>{p.split(/[\\/]/).pop()}</strong>
                    <small>Page {idx + 1}</small>
                  </div>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    disabled={idx === 0 || isBusy}
                    onClick={() => setImagePaths((prev) => moveItem(prev, idx, -1))}
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    disabled={idx === imagePaths.length - 1 || isBusy}
                    onClick={() => setImagePaths((prev) => moveItem(prev, idx, 1))}
                  >
                    <ArrowDown size={13} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn danger"
                    disabled={isBusy}
                    onClick={() => setImagePaths((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "export" && (
        <div className="pdf-panel">
          {renderSinglePdfPicker()}
          {activePdf && !activePdf.encrypted && (
            <Suspense fallback={<div className="media-empty">Loading PDF export tools…</div>}>
              <PdfExportPanel
                activePdf={activePdf}
                isBusy={isBusy}
                cancelRef={exportCancelRef}
                onStartJob={(id, msg) => {
                  setBusyJobId(id);
                  setProgressMsg(msg);
                }}
                onFinishJob={finishJob}
                onCancelBusy={() => setBusyJobId(null)}
                onNotify={onNotify}
              />
            </Suspense>
          )}
        </div>
      )}

      {tab === "sign" && (
        <div className="pdf-panel">
          {renderSinglePdfPicker()}
          {activePdf && !activePdf.encrypted && (
            <Suspense fallback={<div className="media-empty">Loading sign &amp; watermark tools…</div>}>
              <PdfSignWatermarkPanel
                activePdf={activePdf}
                isBusy={isBusy}
                onStartJob={(id, msg) => {
                  setBusyJobId(id);
                  setProgressMsg(msg);
                }}
                onFinishJob={finishJob}
                onCancelBusy={() => setBusyJobId(null)}
                onNotify={onNotify}
              />
            </Suspense>
          )}
        </div>
      )}

      {tab === "optimize" && (
        <div className="pdf-panel">
          {renderSinglePdfPicker()}
          {activePdf && (
            <div className="pdf-options-card">
              <div className="pdf-subhead">
                <strong>Real Image-Downsampling Compression</strong>
                <small>
                  Re-encodes oversized embedded photos as compact JPEG only when strictly smaller.
                </small>
              </div>
              <div className="segmented" role="radiogroup" aria-label="Compression preset">
                {(
                  [
                    ["stream", "Stream only"],
                    ["light", "Light"],
                    ["balanced", "Balanced"],
                    ["compact", "Compact"],
                    ["custom", "Custom"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`segmented-btn ${compressPreset === id ? "is-active" : ""}`}
                    onClick={() => setCompressPreset(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {compressPreset === "custom" && (
                <div className="qr-grid-2">
                  <label className="pdf-field">
                    Max image edge (px)
                    <input
                      className="aui-input"
                      type="number"
                      min={320}
                      max={4096}
                      value={compressMaxEdge}
                      onChange={(e) => setCompressMaxEdge(Number(e.target.value) || 1350)}
                    />
                  </label>
                  <label className="pdf-field">
                    JPEG quality ({compressQuality})
                    <input
                      type="range"
                      min={30}
                      max={95}
                      value={compressQuality}
                      onChange={(e) => setCompressQuality(Number(e.target.value))}
                    />
                  </label>
                </div>
              )}
              <label className="media-check">
                <input
                  type="checkbox"
                  checked={stripMeta}
                  onChange={(e) => setStripMeta(e.target.checked)}
                />
                <span>Strip PDF metadata (Title, Author, XMP)</span>
              </label>
              <div>
                <button
                  type="button"
                  className="aui-btn aui-btn-primary"
                  disabled={isBusy || activePdf.encrypted}
                  onClick={() => void handleCompressPdf()}
                >
                  Compress &amp; save PDF
                </button>
              </div>

              <hr className="pdf-divider" />

              <div className="pdf-subhead">
                <strong>Document Metadata</strong>
                <small>Edit Title, Author, Subject, and Keywords directly.</small>
              </div>
              <div className="qr-grid-2">
                <label className="pdf-field">
                  Title
                  <input
                    className="aui-input"
                    value={metaTitle}
                    onChange={(e) => setMetaTitle(e.target.value)}
                  />
                </label>
                <label className="pdf-field">
                  Author
                  <input
                    className="aui-input"
                    value={metaAuthor}
                    onChange={(e) => setMetaAuthor(e.target.value)}
                  />
                </label>
                <label className="pdf-field">
                  Subject
                  <input
                    className="aui-input"
                    value={metaSubject}
                    onChange={(e) => setMetaSubject(e.target.value)}
                  />
                </label>
                <label className="pdf-field">
                  Keywords
                  <input
                    className="aui-input"
                    value={metaKeywords}
                    onChange={(e) => setMetaKeywords(e.target.value)}
                  />
                </label>
              </div>
              <label className="media-check">
                <input
                  type="checkbox"
                  checked={compressStreams}
                  onChange={(e) => setCompressStreams(e.target.checked)}
                />
                <span>Prune unused objects and compress streams</span>
              </label>
              <div>
                <button
                  type="button"
                  className="aui-btn"
                  disabled={isBusy || activePdf.encrypted}
                  onClick={() => void handleUpdateMetadata()}
                >
                  Save metadata
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "security" && (
        <div className="pdf-panel">
          {renderSinglePdfPicker()}
          {activePdf && (
            <div className="qr-grid-2">
              <div className="pdf-options-card">
                <div className="pdf-subhead">
                  <strong>
                    <Lock size={14} /> Lock PDF
                  </strong>
                  <small>Encrypt with AES-256 (PDF 2.0) or AES-128 for older viewers.</small>
                </div>
                <label className="pdf-field">
                  Open password (required)
                  <input
                    className="aui-input"
                    type="password"
                    value={lockPassword}
                    onChange={(e) => setLockPassword(e.target.value)}
                    placeholder="Enter password"
                  />
                </label>
                <label className="pdf-field">
                  Owner password (optional)
                  <input
                    className="aui-input"
                    type="password"
                    value={lockOwnerPassword}
                    onChange={(e) => setLockOwnerPassword(e.target.value)}
                    placeholder="Defaults to open password"
                  />
                </label>
                <div className="segmented">
                  <button
                    type="button"
                    className={`segmented-btn ${lockAlgo === "aes256" ? "is-active" : ""}`}
                    onClick={() => setLockAlgo("aes256")}
                  >
                    AES-256
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${lockAlgo === "aes128" ? "is-active" : ""}`}
                    onClick={() => setLockAlgo("aes128")}
                  >
                    AES-128
                  </button>
                </div>
                <div className="pdf-perm-list">
                  <label className="media-check">
                    <input
                      type="checkbox"
                      checked={allowPrint}
                      onChange={(e) => setAllowPrint(e.target.checked)}
                    />
                    <span>Allow printing</span>
                  </label>
                  <label className="media-check">
                    <input
                      type="checkbox"
                      checked={allowCopy}
                      onChange={(e) => setAllowCopy(e.target.checked)}
                    />
                    <span>Allow copying text</span>
                  </label>
                  <label className="media-check">
                    <input
                      type="checkbox"
                      checked={allowModify}
                      onChange={(e) => setAllowModify(e.target.checked)}
                    />
                    <span>Allow editing &amp; annotations</span>
                  </label>
                </div>
                <button
                  type="button"
                  className="aui-btn aui-btn-primary"
                  disabled={isBusy || activePdf.encrypted || !lockPassword}
                  onClick={() => void handleEncryptPdf()}
                >
                  <Lock size={13} /> Lock &amp; save PDF
                </button>
              </div>

              <div className="pdf-options-card">
                <div className="pdf-subhead">
                  <strong>
                    <Unlock size={14} /> Unlock PDF
                  </strong>
                  <small>
                    {activePdf.encrypted
                      ? "This PDF is encrypted. Enter its password to save an unlocked copy."
                      : "Load a password-protected PDF to unlock it."}
                  </small>
                </div>
                <label className="pdf-field">
                  Current PDF password
                  <input
                    className="aui-input"
                    type="password"
                    value={unlockPassword}
                    onChange={(e) => setUnlockPassword(e.target.value)}
                    placeholder="Enter password to unlock"
                  />
                </label>
                <button
                  type="button"
                  className="aui-btn aui-btn-primary"
                  disabled={isBusy || !activePdf.encrypted || !unlockPassword}
                  onClick={() => void handleDecryptPdf()}
                >
                  <Unlock size={13} /> Unlock &amp; save PDF
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
