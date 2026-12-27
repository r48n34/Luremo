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
  Layers,
  LayoutGrid,
  Mic,
  Minimize2,
  Music,
  Pin,
  Pipette,
  QrCode,
  Search,
  Send,
  Wrench,
  X,
} from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MEDIA_CATEGORIES,
  MEDIA_TOOLS,
  detectDroppedTool,
  filterMediaCategories,
  filterMediaTools,
  groupMediaToolsByCategory,
  type MediaCategoryId,
  type MediaToolId,
  type MediaToolMeta,
  type ToolsNavSelection,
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

const VALID_NAV = new Set<string>(["all", "pinned", ...MEDIA_CATEGORIES.map((c) => c.id)]);

function renderCategoryIcon(id: MediaCategoryId, size = 16) {
  switch (id) {
    case "image":
      return <ImageIcon size={size} strokeWidth={1.75} />;
    case "pdf":
      return <FileText size={size} strokeWidth={1.75} />;
    case "audio":
      return <Music size={size} strokeWidth={1.75} />;
    case "everyday":
      return <Layers size={size} strokeWidth={1.75} />;
    case "dev":
      return <Wrench size={size} strokeWidth={1.75} />;
  }
}

function renderToolIcon(id: MediaToolId, size = 20) {
  switch (id) {
    case "image-converter":
      return <ImageIcon size={size} strokeWidth={1.65} />;
    case "image-editor":
      return <Crop size={size} strokeWidth={1.65} />;
    case "image-optimizer":
      return <Minimize2 size={size} strokeWidth={1.65} />;
    case "pdf-studio":
      return <FileText size={size} strokeWidth={1.65} />;
    case "qr-studio":
      return <QrCode size={size} strokeWidth={1.65} />;
    case "color-studio":
      return <Pipette size={size} strokeWidth={1.65} />;
    case "archive-studio":
      return <Archive size={size} strokeWidth={1.65} />;
    case "audio-extractor":
      return <Music size={size} strokeWidth={1.65} />;
    case "sound-recorder":
      return <Mic size={size} strokeWidth={1.65} />;
    case "api-client":
      return <Send size={size} strokeWidth={1.65} />;
    default:
      return <Wrench size={size} strokeWidth={1.65} />;
  }
}

function formatPreviewLine(formats: readonly string[]): string {
  const limit = 4;
  if (formats.length <= limit) return formats.join(" · ");
  return `${formats.slice(0, limit).join(" · ")} +${formats.length - limit}`;
}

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
  const [groupQuery, setGroupQuery] = useState("");
  const [query, setQuery] = useState("");
  const [rawSelectedNav, setRawSelectedNav] = useLocal<ToolsNavSelection>(
    "tools.category",
    "all",
  );
  const [isDragOver, setIsDragOver] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherQuery, setSwitcherQuery] = useState("");
  const [pinnedIds, setPinnedIds] = useLocal<MediaToolId[]>("tools.pinned", []);

  const contentRef = useRef<HTMLDivElement | null>(null);
  const activeToolRef = useRef<MediaToolId | null>(activeTool);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const switcherBtnRef = useRef<HTMLButtonElement | null>(null);
  const dropHandlersRef = useRef<Partial<Record<MediaToolId, (paths: string[]) => void>>>({});
  const pendingDropsRef = useRef<Partial<Record<MediaToolId, string[]>>>({});

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const selectedNav: ToolsNavSelection = useMemo(() => {
    if (!VALID_NAV.has(rawSelectedNav)) return "all";
    if (rawSelectedNav === "pinned" && pinnedIds.length === 0) return "all";
    return rawSelectedNav;
  }, [rawSelectedNav, pinnedIds.length]);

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

  const selectCategory = useCallback(
    (next: ToolsNavSelection) => {
      setRawSelectedNav(next);
      contentRef.current?.scrollTo({ top: 0 });
    },
    [setRawSelectedNav],
  );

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

  const visibleCategories = useMemo(
    () => filterMediaCategories(groupQuery, MEDIA_TOOLS),
    [groupQuery],
  );

  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<MediaCategoryId, number>> = {};
    for (const tool of MEDIA_TOOLS) {
      counts[tool.category] = (counts[tool.category] ?? 0) + 1;
    }
    return counts;
  }, []);

  const categoryBusy = useMemo(() => {
    const running: Partial<Record<MediaCategoryId, boolean>> = {};
    for (const tool of MEDIA_TOOLS) {
      if (busyTools[tool.id]) running[tool.category] = true;
    }
    return running;
  }, [busyTools]);

  const anyPinnedBusy = useMemo(
    () => pinnedIds.some((id) => Boolean(busyTools[id])),
    [pinnedIds, busyTools],
  );

  const activeCategoryMeta = useMemo(
    () =>
      selectedNav !== "all" && selectedNav !== "pinned"
        ? (MEDIA_CATEGORIES.find((c) => c.id === selectedNav) ?? null)
        : null,
    [selectedNav],
  );

  const pinnedTools = useMemo(
    () => MEDIA_TOOLS.filter((tool) => pinnedSet.has(tool.id)),
    [pinnedSet],
  );

  const filteredTools = useMemo(() => {
    if (selectedNav === "pinned") {
      return filterMediaTools(query, "all").filter((tool) => pinnedSet.has(tool.id));
    }
    return filterMediaTools(query, selectedNav);
  }, [query, selectedNav, pinnedSet]);

  const groupedTools = useMemo(
    () => groupMediaToolsByCategory(filteredTools),
    [filteredTools],
  );

  const crossCategoryGroups = useMemo(() => {
    if (selectedNav === "all" || !query.trim() || filteredTools.length > 0) return [];
    return groupMediaToolsByCategory(filterMediaTools(query, "all"));
  }, [selectedNav, query, filteredTools.length]);

  const switcherGroups = useMemo(
    () => groupMediaToolsByCategory(filterMediaTools(switcherQuery, "all")),
    [switcherQuery],
  );

  const switcherFlat = useMemo(
    () => switcherGroups.flatMap((group) => group.tools),
    [switcherGroups],
  );

  const activeMeta = useMemo(
    () => MEDIA_TOOLS.find((t) => t.id === activeTool) ?? null,
    [activeTool],
  );

  const backLabel = activeCategoryMeta
    ? activeCategoryMeta.label
    : selectedNav === "pinned"
      ? "Pinned"
      : "All tools";

  const headingTitle = activeCategoryMeta
    ? activeCategoryMeta.label
    : selectedNav === "pinned"
      ? "Pinned tools"
      : "All tools";

  const headingDescription = activeCategoryMeta
    ? activeCategoryMeta.description
    : selectedNav === "pinned"
      ? "Quick access to the tools you pinned for frequent use."
      : "Browse tools by category on the left, or search across every local utility below.";

  const searchPlaceholder = activeCategoryMeta
    ? activeCategoryMeta.searchPlaceholder
    : selectedNav === "pinned"
      ? "Search pinned tools..."
      : "Search all tools or formats (pdf, qr, crop, png, mp3, json)...";

  const renderToolCard = (tool: MediaToolMeta) => {
    const isRunning = Boolean(busyTools[tool.id]);
    const isPinned = pinnedSet.has(tool.id);
    return (
      <div
        key={tool.id}
        className={`tools-item-card-wrap ${isPinned ? "is-pinned" : ""}`}
      >
        <button
          type="button"
          className="tools-item-card"
          onClick={() => selectTool(tool.id)}
        >
          <span className="tools-item-icon" aria-hidden="true">
            {renderToolIcon(tool.id, 20)}
          </span>
          <span className="tools-item-body">
            <span className="tools-item-title-row">
              <strong>{tool.shortName}</strong>
              <ArrowRight
                className="tools-item-arrow"
                size={15}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </span>
            <span className="tools-item-desc">{tool.subtitle}</span>
            <span className="tools-item-meta-row">
              <span className="tools-item-formats">
                {formatPreviewLine(tool.outputFormats)}
              </span>
              {isRunning && (
                <span className="tools-item-running">
                  <span className="media-tab-dot" aria-hidden="true" />
                  Running
                </span>
              )}
            </span>
          </span>
        </button>
        <button
          type="button"
          className={`tools-item-pin ${isPinned ? "is-pinned" : ""}`}
          aria-label={isPinned ? `Unpin ${tool.shortName}` : `Pin ${tool.shortName}`}
          title={isPinned ? "Unpin tool" : "Pin tool"}
          onClick={(e) => {
            e.stopPropagation();
            togglePin(tool.id);
          }}
        >
          <Pin size={13} />
        </button>
      </div>
    );
  };

  if (!activeTool) {
    return (
      <div className="tools-shell">
        <nav className="tools-nav" aria-label="Tool categories">
          <div className="tools-nav-header">
            <h1>Tools</h1>
            <p>{MEDIA_TOOLS.length} local Rust utilities</p>
          </div>

          <div className="aui-input-wrap tools-nav-search">
            <span className="aui-input-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              type="search"
              className="aui-input has-icon tools-search-input"
              placeholder="Search categories..."
              aria-label="Search tool categories"
              value={groupQuery}
              onChange={(e) => setGroupQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setGroupQuery("");
                } else if (e.key === "Enter" && visibleCategories.length === 1) {
                  selectCategory(visibleCategories[0].id);
                }
              }}
            />
            {groupQuery && (
              <button
                type="button"
                className="tools-search-clear"
                aria-label="Clear category search"
                onClick={() => setGroupQuery("")}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="tools-nav-section-label">Group by</div>

          <div className="tools-nav-list">
            {!groupQuery.trim() && (
              <>
                <button
                  type="button"
                  aria-current={selectedNav === "all" ? "true" : undefined}
                  className={`tools-nav-item ${selectedNav === "all" ? "is-active" : ""}`}
                  onClick={() => selectCategory("all")}
                >
                  <span className="tools-nav-item-icon" aria-hidden="true">
                    <LayoutGrid size={15} strokeWidth={1.75} />
                  </span>
                  <span className="tools-nav-item-copy">
                    <span className="tools-nav-item-label">All tools</span>
                    <span className="tools-nav-item-sub">Browse every category</span>
                  </span>
                  <span className="tools-nav-count">{MEDIA_TOOLS.length}</span>
                </button>

                {pinnedIds.length > 0 && (
                  <button
                    type="button"
                    aria-current={selectedNav === "pinned" ? "true" : undefined}
                    className={`tools-nav-item ${selectedNav === "pinned" ? "is-active" : ""}`}
                    onClick={() => selectCategory("pinned")}
                  >
                    <span className="tools-nav-item-icon" aria-hidden="true">
                      <Pin size={15} strokeWidth={1.75} />
                    </span>
                    <span className="tools-nav-item-copy">
                      <span className="tools-nav-item-label">Pinned</span>
                      <span className="tools-nav-item-sub">Your saved tools</span>
                    </span>
                    <span className="tools-nav-item-tail">
                      {anyPinnedBusy && <span className="media-tab-dot" aria-label="Running" />}
                      <span className="tools-nav-count">{pinnedTools.length}</span>
                    </span>
                  </button>
                )}

                <div className="tools-nav-divider" aria-hidden="true" />
              </>
            )}

            {visibleCategories.length === 0 ? (
              <div className="tools-nav-empty">
                <p>No categories match &ldquo;{groupQuery.trim()}&rdquo;.</p>
                <button
                  type="button"
                  className="media-text-btn"
                  onClick={() => setGroupQuery("")}
                >
                  Clear filter
                </button>
              </div>
            ) : (
              visibleCategories.map((cat) => {
                const isActive = selectedNav === cat.id;
                const count = categoryCounts[cat.id] ?? 0;
                const isRunning = Boolean(categoryBusy[cat.id]);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-current={isActive ? "true" : undefined}
                    className={`tools-nav-item ${isActive ? "is-active" : ""}`}
                    onClick={() => selectCategory(cat.id)}
                  >
                    <span className="tools-nav-item-icon" aria-hidden="true">
                      {renderCategoryIcon(cat.id, 15)}
                    </span>
                    <span className="tools-nav-item-copy">
                      <span className="tools-nav-item-label">{cat.label}</span>
                      <span className="tools-nav-item-sub">{cat.summary}</span>
                    </span>
                    <span className="tools-nav-item-tail">
                      {isRunning && <span className="media-tab-dot" aria-label="Running" />}
                      <span className="tools-nav-count">{count}</span>
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="tools-nav-footer">
            Drop an image, PDF, archive, or audio file anywhere on the right to jump straight to its
            matching tool.
          </div>
        </nav>

        <div
          ref={contentRef}
          className={`tools-content ${isDragOver ? "is-drag-over" : ""}`}
        >
          <div className="tools-content-inner">
            <header className="tools-content-header">
              <div className="tools-content-heading">
                <h2>{headingTitle}</h2>
                <p>{headingDescription}</p>
              </div>
              <span className="tools-content-count" aria-live="polite">
                {filteredTools.length} {filteredTools.length === 1 ? "tool" : "tools"}
              </span>
            </header>

            <div className="aui-input-wrap tools-item-search">
              <span className="aui-input-icon" aria-hidden="true">
                <Search size={14} />
              </span>
              <input
                type="search"
                className="aui-input has-icon tools-search-input tools-item-search-input"
                placeholder={searchPlaceholder}
                aria-label={
                  activeCategoryMeta
                    ? `Search tools in ${activeCategoryMeta.label}`
                    : selectedNav === "pinned"
                      ? "Search pinned tools"
                      : "Search tools"
                }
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
              {query && (
                <button
                  type="button"
                  className="tools-search-clear"
                  aria-label="Clear tool search"
                  onClick={() => setQuery("")}
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {filteredTools.length === 0 ? (
              <div className="media-empty-state" role="status">
                <p>
                  No tools in {headingTitle} match &ldquo;{query.trim()}&rdquo;.
                </p>
                {crossCategoryGroups.length > 0 && (
                  <div className="tools-empty-matches">
                    <span>Matches in other categories:</span>
                    <div className="tools-empty-actions">
                      {crossCategoryGroups.map((group) => (
                        <button
                          key={group.category.id}
                          type="button"
                          className="aui-btn aui-btn-sm"
                          onClick={() => selectCategory(group.category.id)}
                        >
                          {renderCategoryIcon(group.category.id, 13)}
                          <span>
                            {group.category.label} ({group.tools.length})
                          </span>
                        </button>
                      ))}
                      <button
                        type="button"
                        className="aui-btn aui-btn-primary aui-btn-sm"
                        onClick={() => selectCategory("all")}
                      >
                        Show all matches
                      </button>
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  className="media-text-btn"
                  onClick={() => {
                    setQuery("");
                    if (crossCategoryGroups.length === 0) selectCategory("all");
                  }}
                >
                  Clear search
                </button>
              </div>
            ) : selectedNav === "all" ? (
              <div className="tools-groups-stack">
                {!query.trim() && pinnedTools.length > 0 && (
                  <section className="tools-group-section" aria-label="Pinned tools">
                    <div className="tools-group-head">
                      <span className="tools-group-head-title">
                        <Pin size={14} aria-hidden="true" />
                        <h3>Pinned</h3>
                        <span className="tools-group-count">{pinnedTools.length}</span>
                      </span>
                      <button
                        type="button"
                        className="media-text-btn"
                        onClick={() => selectCategory("pinned")}
                      >
                        View only
                      </button>
                    </div>
                    <div className="tools-item-grid">{pinnedTools.map(renderToolCard)}</div>
                  </section>
                )}

                {groupedTools.map((group) => (
                  <section
                    key={group.category.id}
                    className="tools-group-section"
                    aria-label={group.category.label}
                  >
                    <div className="tools-group-head">
                      <span className="tools-group-head-title">
                        {renderCategoryIcon(group.category.id, 15)}
                        <h3>{group.category.label}</h3>
                        <span className="tools-group-count">{group.tools.length}</span>
                      </span>
                      <button
                        type="button"
                        className="media-text-btn"
                        onClick={() => selectCategory(group.category.id)}
                      >
                        View only
                      </button>
                    </div>
                    <div className="tools-item-grid">{group.tools.map(renderToolCard)}</div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="tools-item-grid">{filteredTools.map(renderToolCard)}</div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="tools panel-scroll">
      <div className="tool-page media-page is-tool-open">
        <nav className="media-subnav" aria-label="Tools navigation">
          <button type="button" className="media-back-btn" onClick={() => selectTool(null)}>
            <ArrowLeft size={14} />
            {backLabel}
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
                  type="search"
                  className="aui-input tool-switcher-search tools-search-input"
                  placeholder="Jump to tool..."
                  autoFocus
                  value={switcherQuery}
                  onChange={(e) => setSwitcherQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setSwitcherOpen(false);
                    if (e.key === "Enter" && switcherFlat.length > 0) {
                      selectTool(switcherFlat[0].id);
                    }
                  }}
                />
                <div className="tool-switcher-list">
                  {switcherGroups.map((group) => (
                    <div key={group.category.id} className="tool-switcher-group">
                      <div className="tool-switcher-group-label">{group.category.label}</div>
                      {group.tools.map((tool) => (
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
                  ))}
                  {switcherGroups.length === 0 && (
                    <div className="tool-switcher-empty">No matching tools.</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </nav>

        <Suspense fallback={<div role="status">Loading tool...</div>}>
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
