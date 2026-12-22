import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ArrowLeft, ArrowRight, Image as ImageIcon, Music, Search, Wrench } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MEDIA_TOOLS,
  detectDroppedTool,
  filterMediaTools,
  type MediaCategory,
  type MediaToolId,
} from "../../lib/mediaTools";
import { AudioExtractorTool } from "./AudioExtractorTool";
import { ImageConverterTool } from "./ImageConverterTool";
import { UtilitiesPage, type UtilitiesTab, type UtilityToolId } from "./UtilitiesPage";

interface MediaPageProps {
  initialTool?: MediaToolId | null;
  utilTab?: UtilitiesTab;
  utilTool?: UtilityToolId;
  onSelectTool?: (tool: MediaToolId | null) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

const CATEGORIES: { id: MediaCategory; label: string }[] = [
  { id: "all", label: "All tools" },
  { id: "image", label: "Images" },
  { id: "audio", label: "Audio & Video" },
  { id: "dev", label: "Developer" },
];

export function MediaPage({
  initialTool = null,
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

  const activeToolRef = useRef<MediaToolId | null>(activeTool);
  const dropHandlersRef = useRef<Partial<Record<MediaToolId, (paths: string[]) => void>>>({});
  const pendingDropsRef = useRef<Partial<Record<MediaToolId, string[]>>>({});

  useEffect(() => {
    activeToolRef.current = activeTool;
  }, [activeTool]);

  const selectTool = useCallback(
    (next: MediaToolId | null) => {
      setActiveTool(next);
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

  const registerImageDrop = useCallback((handler: (paths: string[]) => void) => {
    dropHandlersRef.current["image-converter"] = handler;
    const queued = pendingDropsRef.current["image-converter"];
    if (queued?.length) {
      delete pendingDropsRef.current["image-converter"];
      handler(queued);
    }
  }, []);

  const registerAudioDrop = useCallback((handler: (paths: string[]) => void) => {
    dropHandlersRef.current["audio-extractor"] = handler;
    const queued = pendingDropsRef.current["audio-extractor"];
    if (queued?.length) {
      delete pendingDropsRef.current["audio-extractor"];
      handler(queued);
    }
  }, []);

  const handleImageBusy = useCallback((busy: boolean) => {
    setBusyTools((prev) => (prev["image-converter"] === busy ? prev : { ...prev, "image-converter": busy }));
  }, []);

  const handleAudioBusy = useCallback((busy: boolean) => {
    setBusyTools((prev) => (prev["audio-extractor"] === busy ? prev : { ...prev, "audio-extractor": busy }));
  }, []);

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
            if (current && current !== "dev-utilities") {
              dropHandlersRef.current[current]?.(payload.paths);
              return;
            }
            if (current === "dev-utilities") {
              return;
            }
            const inferred = detectDroppedTool(payload.paths);
            if (!inferred) {
              onNotify(
                "error",
                "No supported image, audio, or video files found in the drop.",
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

  const filteredTools = useMemo(
    () => filterMediaTools(query, category),
    [query, category],
  );

  const renderToolIcon = (id: MediaToolId, size = 20) => {
    if (id === "image-converter") return <ImageIcon size={size} strokeWidth={1.75} />;
    if (id === "audio-extractor") return <Music size={size} strokeWidth={1.75} />;
    return <Wrench size={size} strokeWidth={1.75} />;
  };

  return (
    <div className="tools panel-scroll">
      <div className="tool-page media-page">
        <header className="media-page-header">
          <div>
            <h1>Tools</h1>
            <p>
              Local tools for images, audio, video, transforms, and clipboard history — no uploads required.
            </p>
          </div>
          {activeTool && (
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              onClick={() => selectTool(null)}
            >
              <ArrowLeft size={13} /> All tools
            </button>
          )}
        </header>

        <div className="media-search-row">
          <div className="aui-input-wrap grow">
            <span className="aui-input-icon">
              <Search size={14} />
            </span>
            <input
              className="aui-input has-icon"
              placeholder="Search tools or formats (e.g. png, webp, mp3, json, jwt, clipboard)…"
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
          {activeTool && (
            <div className="media-quick-switcher" role="tablist" aria-label="Switch tool">
              {MEDIA_TOOLS.map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTool === tool.id}
                  className={`monitor-toggle-chip ${activeTool === tool.id ? "is-on" : ""}`}
                  onClick={() => selectTool(tool.id)}
                >
                  {busyTools[tool.id] && <span className="media-tab-dot" aria-label="Running" />}
                  {tool.shortName}
                </button>
              ))}
            </div>
          )}
        </div>

        {activeTool && query.trim().length > 0 && (
          <div className="media-search-dropdown" role="listbox" aria-label="Matching tools">
            {filteredTools.length === 0 ? (
              <div className="media-search-empty">No matching tools for &ldquo;{query.trim()}&rdquo;.</div>
            ) : (
              filteredTools.map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  role="option"
                  aria-selected={activeTool === tool.id}
                  className="media-search-option"
                  onClick={() => {
                    selectTool(tool.id);
                    setQuery("");
                  }}
                >
                  <span className="media-tool-icon-sm">{renderToolIcon(tool.id, 16)}</span>
                  <span className="grow">
                    <strong>{tool.name}</strong>
                    <small>{tool.outputFormats.join(", ")}</small>
                  </span>
                  <ArrowRight size={14} />
                </button>
              ))
            )}
          </div>
        )}

        {!activeTool && (
          <>
            <div className="media-category-strip" role="group" aria-label="Filter by tool category">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`monitor-toggle-chip ${category === cat.id ? "is-on" : ""}`}
                  onClick={() => setCategory(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {filteredTools.length === 0 ? (
              <div className="tool-card media-empty-state">
                <p>No tools match &ldquo;{query.trim()}&rdquo;.</p>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => {
                    setQuery("");
                    setCategory("all");
                  }}
                >
                  Reset search
                </button>
              </div>
            ) : (
              <div className={`media-hub-grid ${isDragOver ? "is-drag-over" : ""}`}>
                {filteredTools.map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    className="tool-card media-tool-card"
                    onClick={() => selectTool(tool.id)}
                  >
                    <div className="media-tool-card-head">
                      <span className="media-tool-icon">{renderToolIcon(tool.id)}</span>
                      <span className="media-runtime-tag">
                        {busyTools[tool.id]
                          ? "Running…"
                          : tool.category === "dev"
                            ? "Local"
                            : "Rust runtime"}
                      </span>
                    </div>
                    <h2>{tool.name}</h2>
                    <p>{tool.description}</p>
                    <div className="media-format-chips">
                      {tool.outputFormats.map((fmt) => (
                        <span className="media-format-chip" key={fmt}>
                          {fmt}
                        </span>
                      ))}
                    </div>
                    <div className="media-tool-card-foot">
                      <small>{tool.maxSizeLabel}</small>
                      <span className="media-open-cta">
                        Open tool <ArrowRight size={13} />
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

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
      </div>
    </div>
  );
}
