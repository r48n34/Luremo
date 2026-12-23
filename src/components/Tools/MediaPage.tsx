import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ArrowLeft, ArrowRight, Image as ImageIcon, Mic, Music, Search, Wrench } from "lucide-react";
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
import { SoundRecorderTool } from "./SoundRecorderTool";
import { UtilitiesPage, type UtilitiesTab, type UtilityToolId } from "./UtilitiesPage";

interface MediaPageProps {
  initialTool?: MediaToolId | null;
  utilTab?: UtilitiesTab;
  utilTool?: UtilityToolId;
  onSelectTool?: (tool: MediaToolId | null) => void;
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

const CATEGORIES: { id: MediaCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "image", label: "Images" },
  { id: "audio", label: "Audio & video" },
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

  const handleRecorderBusy = useCallback((busy: boolean) => {
    setBusyTools((prev) => (prev["sound-recorder"] === busy ? prev : { ...prev, "sound-recorder": busy }));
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
            if (current && current !== "dev-utilities" && current !== "sound-recorder") {
              dropHandlersRef.current[current]?.(payload.paths);
              return;
            }
            if (current === "dev-utilities" || current === "sound-recorder") {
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

  const renderToolIcon = (id: MediaToolId) => {
    if (id === "image-converter") return <ImageIcon size={40} strokeWidth={1.35} />;
    if (id === "audio-extractor") return <Music size={40} strokeWidth={1.35} />;
    if (id === "sound-recorder") return <Mic size={40} strokeWidth={1.35} />;
    return <Wrench size={40} strokeWidth={1.35} />;
  };

  return (
    <div className="tools panel-scroll">
      <div className={`tool-page media-page ${activeTool ? "is-tool-open" : ""}`}>
        {!activeTool ? (
          <>
            <header className="media-hub-header">
              <h1>Tools</h1>
              <p>Local utilities that run directly on your device with no uploads.</p>
            </header>

            <div className="media-hub-toolbar">
              <div className="aui-input-wrap grow">
                <span className="aui-input-icon">
                  <Search size={14} />
                </span>
                <input
                  className="aui-input has-icon"
                  placeholder="Search tools or formats (png, mp3, json, clipboard)..."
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

              <div className="segmented media-cat-segmented" role="group" aria-label="Filter by tool category">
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
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      className="media-gallery-card"
                      onClick={() => selectTool(tool.id)}
                    >
                      <span className="media-gallery-media" aria-hidden="true">
                        <span className="media-gallery-icon">
                          {renderToolIcon(tool.id)}
                        </span>
                      </span>
                      <span className="media-gallery-meta">
                        <span className="media-gallery-title-row">
                          <strong>{tool.name}</strong>
                          <ArrowRight
                            className="media-gallery-arrow"
                            size={16}
                            strokeWidth={1.6}
                            aria-hidden="true"
                          />
                        </span>
                        {isRunning && (
                          <span className="media-gallery-count">Running</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <nav className="media-subnav" aria-label="Tools navigation">
            <button
              type="button"
              className="media-back-btn"
              onClick={() => selectTool(null)}
            >
              <ArrowLeft size={14} />
              All tools
            </button>
            <div className="segmented media-switcher" role="tablist" aria-label="Switch tool">
              {MEDIA_TOOLS.map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTool === tool.id}
                  className={`segmented-btn ${activeTool === tool.id ? "is-active" : ""}`}
                  onClick={() => selectTool(tool.id)}
                >
                  {busyTools[tool.id] && <span className="media-tab-dot" aria-label="Running" />}
                  {tool.shortName}
                </button>
              ))}
            </div>
          </nav>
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

        {visited["sound-recorder"] && (
          <div hidden={activeTool !== "sound-recorder"}>
            <SoundRecorderTool
              onBusyChange={handleRecorderBusy}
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
