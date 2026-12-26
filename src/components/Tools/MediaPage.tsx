import { onDemand } from "../../lib/onDemand";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Crop,
  FileText,
  Image as ImageIcon,
  Mic,
  Minimize2,
  Music,
  Pin,
  Pipette,
  QrCode,
  Search,
  Send,
  Wrench,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MEDIA_TOOLS,
  detectDroppedTool,
  filterMediaTools,
  type MediaCategory,
  type MediaToolId,
} from "../../lib/mediaTools";
import { useLocal } from "../../lib/workbench";
import type { PdfTab } from "./PdfStudioTool";
import type { UtilitiesTab, UtilityToolId } from "./UtilitiesPage";

const ApiClientTool = onDemand(() => import("./ApiClientTool").then((m) => m.ApiClientTool));
const ArchiveStudioTool = onDemand(() =>
  import("./ArchiveStudioTool").then((m) => m.ArchiveStudioTool),
);
const AudioExtractorTool = onDemand(() =>
  import("./AudioExtractorTool").then((m) => m.AudioExtractorTool),
);
const ColorStudioTool = onDemand(() => import("./ColorStudioTool").then((m) => m.ColorStudioTool));
const ImageConverterTool = onDemand(() =>
  import("./ImageConverterTool").then((m) => m.ImageConverterTool),
);
const ImageEditorTool = onDemand(() => import("./ImageEditorTool").then((m) => m.ImageEditorTool));
const ImageOptimizerTool = onDemand(() =>
  import("./ImageOptimizerTool").then((m) => m.ImageOptimizerTool),
);
const PdfStudioTool = onDemand(() => import("./PdfStudioTool").then((m) => m.PdfStudioTool));
const QrStudioTool = onDemand(() => import("./QrStudioTool").then((m) => m.QrStudioTool));
const SoundRecorderTool = onDemand(() =>
  import("./SoundRecorderTool").then((m) => m.SoundRecorderTool),
);
const UtilitiesPage = onDemand(() => import("./UtilitiesPage").then((m) => m.UtilitiesPage));

interface MediaPageProps {
  initialTool?: MediaToolId | null;
  initialEditorImagePath?: string | null;
  onConsumedEditorImagePath?: () => void;
  initialPdfTab?: PdfTab;
  utilTab?: UtilitiesTab;
  utilTool?: UtilityToolId;
  onSelectTool?: (tool: MediaToolId | null) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

const CATEGORIES: { id: MediaCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "image", label: "Images" },
  { id: "pdf", label: "PDF" },
  { id: "everyday", label: "Everyday" },
  { id: "audio", label: "Audio & video" },
  { id: "dev", label: "Developer" },
];

export function MediaPage({
  initialTool = null,
  initialEditorImagePath = null,
  onConsumedEditorImagePath,
  initialPdfTab = "merge",
  utilTab = "transforms",
  utilTool = "json",
  onSelectTool,
  onNotify,
}: MediaPageProps) {
  const [activeTool, setActiveTool] = useState<MediaToolId | null>(initialTool);
  const [visited, setVisited] = useState<Partial<Record<MediaToolId, boolean>>>(() =>
    initialTool ? { [initialTool]: true } : {},
  );
  const [busyTools, setBusyTools] = useState<Partial<Record<MediaToolId, boolean>>>({});
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<MediaCategory>("all");
  const [isDragOver, setIsDragOver] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherQuery, setSwitcherQuery] = useState("");
  const [pinnedIds, setPinnedIds] = useLocal<MediaToolId[]>("tools.pinned", []);

  const activeToolRef = useRef<MediaToolId | null>(activeTool);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const switcherBtnRef = useRef<HTMLButtonElement | null>(null);
  const dropHandlersRef = useRef<Partial<Record<MediaToolId, (paths: string[]) => void>>>({});
  const pendingDropsRef = useRef<Partial<Record<MediaToolId, string[]>>>({});

  useEffect(() => {
    activeToolRef.current = activeTool;
  }, [activeTool]);

  useEffect(() => {
    if (!switcherOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSwitcherOpen(false);
        switcherBtnRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [switcherOpen]);

  const selectTool = useCallback(
    (next: MediaToolId | null) => {
      setActiveTool(next);
      setSwitcherOpen(false);
      setSwitcherQuery("");
      if (next) {
        setVisited((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
      }
      onSelectTool?.(next);
    },
    [onSelectTool],
  );

  useEffect(() => {
    const next = initialTool ?? null;
    setActiveTool(next);
    if (next) {
      setVisited((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
    }
  }, [initialTool]);

  const registerDropFor = useCallback(
    (id: MediaToolId) => (handler: (paths: string[]) => void) => {
      dropHandlersRef.current[id] = handler;
      const queued = pendingDropsRef.current[id];
      if (queued?.length) {
        delete pendingDropsRef.current[id];
        handler(queued);
      }
    },
    [],
  );

  const registerImageDrop = useMemo(() => registerDropFor("image-converter"), [registerDropFor]);
  const registerEditorDrop = useMemo(() => registerDropFor("image-editor"), [registerDropFor]);
  const registerOptimizerDrop = useMemo(
    () => registerDropFor("image-optimizer"),
    [registerDropFor],
  );
  const registerPdfDrop = useMemo(() => registerDropFor("pdf-studio"), [registerDropFor]);
  const registerQrDrop = useMemo(() => registerDropFor("qr-studio"), [registerDropFor]);
  const registerColorDrop = useMemo(() => registerDropFor("color-studio"), [registerDropFor]);
  const registerArchiveDrop = useMemo(() => registerDropFor("archive-studio"), [registerDropFor]);
  const registerAudioDrop = useMemo(() => registerDropFor("audio-extractor"), [registerDropFor]);

  const makeBusyHandler = useCallback(
    (id: MediaToolId) => (busy: boolean) => {
      setBusyTools((prev) => (prev[id] === busy ? prev : { ...prev, [id]: busy }));
    },
    [],
  );

  const handleImageBusy = useMemo(() => makeBusyHandler("image-converter"), [makeBusyHandler]);
  const handleOptimizerBusy = useMemo(() => makeBusyHandler("image-optimizer"), [makeBusyHandler]);
  const handlePdfBusy = useMemo(() => makeBusyHandler("pdf-studio"), [makeBusyHandler]);
  const handleArchiveBusy = useMemo(() => makeBusyHandler("archive-studio"), [makeBusyHandler]);
  const handleAudioBusy = useMemo(() => makeBusyHandler("audio-extractor"), [makeBusyHandler]);
  const handleRecorderBusy = useMemo(() => makeBusyHandler("sound-recorder"), [makeBusyHandler]);
  const handleApiBusy = useMemo(() => makeBusyHandler("api-client"), [makeBusyHandler]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    try {
      void getCurrentWebview()
        .onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === "enter" || payload.type === "over") {
            setIsDragOver(true);
          } else if (payload.type === "leave") {
            setIsDragOver(false);
          } else if (payload.type === "drop") {
            setIsDragOver(false);
            if (payload.paths.length === 0) return;
            const current = activeToolRef.current;
            if (
              current &&
              current !== "dev-utilities" &&
              current !== "sound-recorder" &&
              current !== "api-client"
            ) {
              dropHandlersRef.current[current]?.(payload.paths);
              return;
            }
            if (
              current === "dev-utilities" ||
              current === "sound-recorder" ||
              current === "api-client"
            ) {
              return;
            }
            const inferred = detectDroppedTool(payload.paths);
            if (!inferred) {
              onNotify(
                "error",
                "No supported image, PDF, archive, audio, or video files found in the drop.",
              );
              return;
            }
            const handler = dropHandlersRef.current[inferred];
            if (handler) {
              handler(payload.paths);
            } else {
              pendingDropsRef.current[inferred] = payload.paths;
            }
            selectTool(inferred);
          }
        })
        .then((fn) => {
          if (!active) {
            fn();
            return;
          }
          unlisten = fn;
        })
        .catch(() => undefined);
    } catch {
      // Ignore outside Tauri runtime (e.g. plain browser tests)
    }
    return () => {
      active = false;
      unlisten?.();
    };
  }, [onNotify, selectTool]);

  const togglePin = useCallback(
    (id: MediaToolId) => {
      setPinnedIds((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
      );
    },
    [setPinnedIds],
  );

  const filteredTools = useMemo(() => {
    const base = filterMediaTools(query, category);
    const pinnedSet = new Set(pinnedIds);
    return [...base].sort((a, b) => Number(pinnedSet.has(b.id)) - Number(pinnedSet.has(a.id)));
  }, [query, category, pinnedIds]);

  const switcherItems = useMemo(() => filterMediaTools(switcherQuery, "all"), [switcherQuery]);

  const activeMeta = useMemo(
    () => MEDIA_TOOLS.find((t) => t.id === activeTool) ?? null,
    [activeTool],
  );

  const renderToolIcon = (id: MediaToolId, size = 40) => {
    switch (id) {
      case "image-converter":
        return <ImageIcon size={size} strokeWidth={1.35} />;
      case "image-editor":
        return <Crop size={size} strokeWidth={1.35} />;
      case "image-optimizer":
        return <Minimize2 size={size} strokeWidth={1.35} />;
      case "pdf-studio":
        return <FileText size={size} strokeWidth={1.35} />;
      case "qr-studio":
        return <QrCode size={size} strokeWidth={1.35} />;
      case "color-studio":
        return <Pipette size={size} strokeWidth={1.35} />;
      case "archive-studio":
        return <Archive size={size} strokeWidth={1.35} />;
      case "audio-extractor":
        return <Music size={size} strokeWidth={1.35} />;
      case "sound-recorder":
        return <Mic size={size} strokeWidth={1.35} />;
      case "api-client":
        return <Send size={size} strokeWidth={1.35} />;
      default:
        return <Wrench size={size} strokeWidth={1.35} />;
    }
  };

  return (
    <div className="tools panel-scroll">
      <div className={`tool-page media-page ${activeTool ? "is-tool-open" : ""}`}>
        {!activeTool ? (
          <>
            <header className="media-hub-header">
              <h1>Tools</h1>
              <p>Local utilities powered by Rust — no uploads or external installs.</p>
            </header>

            <div className="media-hub-toolbar">
              <div className="aui-input-wrap grow">
                <span className="aui-input-icon">
                  <Search size={14} />
                </span>
                <input
                  className="aui-input has-icon"
                  placeholder="Search tools or formats (pdf, qr, crop, png, mp3, json)..."
                  aria-label="Search tools"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setQuery("");
                    } else if (e.key === "Enter" && filteredTools.length === 1) {
                      selectTool(filteredTools[0].id);
                      setQuery("");
                    }
                  }}
                />
              </div>

              <div
                className="segmented media-cat-segmented"
                role="group"
                aria-label="Filter by tool category"
              >
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={category === cat.id}
                    className={`segmented-btn ${category === cat.id ? "is-active" : ""}`}
                    onClick={() => setCategory(cat.id)}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredTools.length === 0 ? (
              <div className="media-empty-state">
                <p>No tools match &ldquo;{query.trim()}&rdquo;.</p>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => {
                    setQuery("");
                    setCategory("all");
                  }}
                >
                  Reset filters
                </button>
              </div>
            ) : (
              <div className={`media-gallery-grid ${isDragOver ? "is-drag-over" : ""}`}>
                {filteredTools.map((tool) => {
                  const isRunning = Boolean(busyTools[tool.id]);
                  const isPinned = pinnedIds.includes(tool.id);
                  return (
                    <div
                      key={tool.id}
                      className={`media-gallery-card-wrap ${isPinned ? "is-pinned" : ""}`}
                    >
                      <button
                        type="button"
                        className="media-gallery-card"
                        onClick={() => selectTool(tool.id)}
                      >
                        <span className="media-gallery-media" aria-hidden="true">
                          <span className="media-gallery-icon">{renderToolIcon(tool.id)}</span>
                        </span>
                        <span className="media-gallery-meta">
                          <span className="media-gallery-title-row">
                            <strong>{tool.shortName}</strong>
                            <ArrowRight
                              className="media-gallery-arrow"
                              size={16}
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                          </span>
                          <small className="media-gallery-sub">
                            {tool.outputFormats.slice(0, 4).join(" · ")}
                          </small>
                          {isRunning && <span className="media-gallery-count">Running</span>}
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`media-card-pin ${isPinned ? "is-pinned" : ""}`}
                        aria-label={isPinned ? `Unpin ${tool.shortName}` : `Pin ${tool.shortName}`}
                        title={isPinned ? "Unpin tool" : "Pin to top"}
                        onClick={(e) => {
                          e.stopPropagation();
                          togglePin(tool.id);
                        }}
                      >
                        <Pin size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <nav className="media-subnav" aria-label="Tools navigation">
            <button type="button" className="media-back-btn" onClick={() => selectTool(null)}>
              <ArrowLeft size={14} />
              All tools
            </button>

            <div className="tool-switcher-wrap" ref={switcherRef}>
              <button
                ref={switcherBtnRef}
                type="button"
                className="aui-btn aui-btn-sm tool-switcher-trigger"
                aria-haspopup="listbox"
                aria-expanded={switcherOpen}
                onClick={() => setSwitcherOpen((open) => !open)}
              >
                {activeMeta && renderToolIcon(activeMeta.id, 14)}
                <span>{activeMeta?.shortName ?? "Switch tool"}</span>
                {activeTool && busyTools[activeTool] && <span className="media-tab-dot" />}
                <ChevronDown size={13} />
              </button>

              {switcherOpen && (
                <div className="tool-switcher-menu" role="listbox" aria-label="Switch tool">
                  <input
                    className="aui-input tool-switcher-search"
                    placeholder="Jump to tool…"
                    autoFocus
                    value={switcherQuery}
                    onChange={(e) => setSwitcherQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setSwitcherOpen(false);
                      if (e.key === "Enter" && switcherItems.length > 0) {
                        selectTool(switcherItems[0].id);
                      }
                    }}
                  />
                  <div className="tool-switcher-list">
                    {switcherItems.map((tool) => (
                      <button
                        key={tool.id}
                        type="button"
                        role="option"
                        aria-selected={activeTool === tool.id}
                        className={`tool-switcher-item ${activeTool === tool.id ? "is-active" : ""}`}
                        onClick={() => selectTool(tool.id)}
                      >
                        {renderToolIcon(tool.id, 15)}
                        <span className="grow">{tool.shortName}</span>
                        {busyTools[tool.id] && (
                          <span className="media-tab-dot" aria-label="Running" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </nav>
        )}

        <Suspense fallback={<div role="status">Loading tool…</div>}>
          {visited["image-converter"] && (
            <div hidden={activeTool !== "image-converter"}>
              <ImageConverterTool
                isDragOver={isDragOver && activeTool === "image-converter"}
                registerDropHandler={registerImageDrop}
                onBusyChange={handleImageBusy}
                onNotify={onNotify}
              />
            </div>
          )}

          {visited["image-editor"] && (
            <div hidden={activeTool !== "image-editor"}>
              <ImageEditorTool
                initialImagePath={initialEditorImagePath}
                onConsumedInitialPath={onConsumedEditorImagePath}
                isDragOver={isDragOver && activeTool === "image-editor"}
                registerDropHandler={registerEditorDrop}
                onNotify={onNotify}
              />
            </div>
          )}

          {visited["image-optimizer"] && (
            <div hidden={activeTool !== "image-optimizer"}>
              <ImageOptimizerTool
                isDragOver={isDragOver && activeTool === "image-optimizer"}
                registerDropHandler={registerOptimizerDrop}
                onBusyChange={handleOptimizerBusy}
                onNotify={onNotify}
              />
            </div>
          )}

          {visited["pdf-studio"] && (
            <div hidden={activeTool !== "pdf-studio"}>
              <PdfStudioTool
                initialTab={initialPdfTab}
                isDragOver={isDragOver && activeTool === "pdf-studio"}
                registerDropHandler={registerPdfDrop}
                onBusyChange={handlePdfBusy}
                onNotify={onNotify}
              />
            </div>
          )}

          {visited["qr-studio"] && (
            <div hidden={activeTool !== "qr-studio"}>
              <QrStudioTool
                isDragOver={isDragOver && activeTool === "qr-studio"}
                registerDropHandler={registerQrDrop}
                onNotify={onNotify}
              />
            </div>
          )}

          {visited["color-studio"] && (
            <div hidden={activeTool !== "color-studio"}>
              <ColorStudioTool
                isDragOver={isDragOver && activeTool === "color-studio"}
                registerDropHandler={registerColorDrop}
                onNotify={onNotify}
              />
            </div>
          )}

          {visited["archive-studio"] && (
            <div hidden={activeTool !== "archive-studio"}>
              <ArchiveStudioTool
                isDragOver={isDragOver && activeTool === "archive-studio"}
                registerDropHandler={registerArchiveDrop}
                onBusyChange={handleArchiveBusy}
                onNotify={onNotify}
              />
            </div>
          )}

          {visited["audio-extractor"] && (
            <div hidden={activeTool !== "audio-extractor"}>
              <AudioExtractorTool
                isDragOver={isDragOver && activeTool === "audio-extractor"}
                registerDropHandler={registerAudioDrop}
                onBusyChange={handleAudioBusy}
                onNotify={onNotify}
              />
            </div>
          )}

          {visited["sound-recorder"] && (
            <div hidden={activeTool !== "sound-recorder"}>
              <SoundRecorderTool onBusyChange={handleRecorderBusy} onNotify={onNotify} />
            </div>
          )}

          {visited["api-client"] && (
            <div hidden={activeTool !== "api-client"}>
              <ApiClientTool onBusyChange={handleApiBusy} onNotify={onNotify} />
            </div>
          )}

          {visited["dev-utilities"] && (
            <div hidden={activeTool !== "dev-utilities"}>
              <UtilitiesPage
                embedded
                initialTab={utilTab}
                initialTool={utilTool}
                onNotify={onNotify}
              />
            </div>
          )}
        </Suspense>
      </div>
    </div>
  );
}
