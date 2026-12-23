import { listen } from "@tauri-apps/api/event";
import {
  Camera,
  Copy,
  Crop,
  FolderOpen,
  History,
  Info,
  Keyboard,
  LayoutGrid,
  Link,
  List,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatBytes } from "../../lib/mediaTools";
import {
  FILENAME_TOKENS,
  SCREENSHOT_DELAY_OPTIONS,
  SCREENSHOT_FORMAT_OPTIONS,
  SCREENSHOT_HOTKEY_META,
  SUBFOLDER_OPTIONS,
  defaultAdditionalFormat,
  defaultScreenshotConfig,
  filterScreenshotHistory,
  findHotkeyConflicts,
  formatAcceleratorForDisplay,
  formatHistoryFormatsSummary,
  formatScreenshotTimestamp,
  getEffectiveScreenshotFormats,
  getScreenshotModeLabel,
  keyboardEventToAccelerator,
  mergeScreenshotCapture,
  previewFilenamePatterns,
  selectPrimaryFormatPatch,
  toggleAdditionalFormatPatch,
  totalHistoryItemBytes,
  type ScreenshotHotkeyActionId,
} from "../../lib/screenshot";
import {
  createScreenshotSettings,
  type EditableScreenshotSettings,
} from "../../lib/screenshotSettings";
import { ScreenshotThumbnail } from "./ScreenshotThumbnail";
import { api } from "../../lib/tauri";
import type {
  DuplicateAction,
  HotkeyStatus,
  ScreenshotCaptureResult,
  ScreenshotConfig,
  ScreenshotFormat,
  ScreenshotHistoryItem,
  ScreenshotMode,
  SubfolderPattern,
} from "../../types";
import { ScreenshotLightbox } from "./ScreenshotLightbox";

type ScreenshotTab = "history" | "capture" | "destinations" | "hotkeys";
type HistoryViewMode = "grid" | "list";

interface ScreenshotPageProps {
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
}

const isMacOs =
  typeof navigator !== "undefined" && /Mac|iPod|iPhone|iPad/i.test(navigator.userAgent);

function folderTail(path: string | null): string {
  if (!path) return "Screenshots";
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || path;
}

export function ScreenshotPage({ onNotify }: ScreenshotPageProps) {
  const [tab, setTab] = useState<ScreenshotTab>("history");
  const [config, setConfig] = useState<ScreenshotConfig>(defaultScreenshotConfig);
  const [defaultDir, setDefaultDir] = useState<string>("");
  const [history, setHistory] = useState<ScreenshotHistoryItem[]>([]);
  const [ready, setReady] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [clearing, setClearing] = useState(false);
  const [bindingBusy, setBindingBusy] = useState(false);
  const [hotkeyStatuses, setHotkeyStatuses] = useState<Record<string, HotkeyStatus>>({});
  const [scratchpadShortcut, setScratchpadShortcut] = useState<string | null>(null);
  const [capturingMode, setCapturingMode] = useState<ScreenshotMode | null>(null);
  const [delayOverride, setQuickDelay] = useState<number | null>(null);
  const quickDelay = delayOverride ?? config.delaySecs;

  // History filters & UI
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "missing">("all");
  const [viewMode, setViewMode] = useState<HistoryViewMode>("grid");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewItem = history.find((item) => item.id === previewId);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearDeleteFiles, setClearDeleteFiles] = useState(false);

  // Hotkey editor drafts & live recorder
  const [recordingAction, setRecordingAction] = useState<ScreenshotHotkeyActionId | null>(null);
  const [hotkeyDrafts, setHotkeyDrafts] = useState<Record<string, string>>({});

  const settings = useRef<ReturnType<typeof createScreenshotSettings> | null>(null);
  const historySeq = useRef(0);
  const updateConfig = useCallback(
    (patch: EditableScreenshotSettings, debounceMs = 0) =>
      settings.current?.update(patch, debounceMs),
    [],
  );

  const refreshHistory = useCallback(async () => {
    const seq = ++historySeq.current;
    try {
      const items = await api.getScreenshotHistory();
      if (seq === historySeq.current) setHistory(items);
    } catch (err) {
      if (seq === historySeq.current)
        onNotify("error", `Could not load screenshot history: ${String(err)}`);
    }
  }, [onNotify]);

  const refreshHotkeyStatuses = useCallback(async () => {
    try {
      const [list, scratchpad] = await Promise.all([
        api.getScreenshotHotkeyStatuses(),
        api
          .getScratchpadShortcutStatus()
          .catch(() => [null, null] as [string | null, string | null]),
      ]);
      const map: Record<string, HotkeyStatus> = {};
      for (const st of list) map[st.actionId] = st;
      setHotkeyStatuses(map);
      setScratchpadShortcut(scratchpad[0]);
    } catch {
      // ignore outside desktop
    }
  }, []);

  useEffect(() => {
    let active = true;
    setLoadFailed(false);
    void Promise.all([api.getScreenshotConfig(), api.getDefaultScreenshotDir()])
      .then(([cfg, defDir]) => {
        if (!active) return;
        settings.current = createScreenshotSettings(
          cfg,
          api.saveScreenshotConfig,
          setConfig,
          (err) => onNotify("error", `Could not save screenshot settings: ${String(err)}`),
        );
        setConfig(cfg);
        setDefaultDir(defDir);
        setReady(true);
      })
      .catch((err) => {
        if (!active) return;
        setLoadFailed(true);
        onNotify("error", `Failed loading screenshot settings: ${String(err)}`);
      });
    void refreshHotkeyStatuses();
    return () => {
      active = false;
      void settings.current?.flush();
    };
  }, [onNotify, refreshHotkeyStatuses, reload]);

  useEffect(() => {
    let active = true;
    let initialLoad = true;
    let unlisten: (() => void) | undefined;
    void listen<ScreenshotCaptureResult>("screenshot-captured", ({ payload }) => {
      if (!active) return;
      ++historySeq.current;
      setHistory((prev) => mergeScreenshotCapture(prev, payload));
      if (payload.item.mode === "region")
        settings.current?.syncNative({ lastRegion: payload.lastRegion });
      if (initialLoad) void refreshHistory();
    })
      .then((fn) => {
        if (!active) return fn();
        unlisten = fn;
      })
      .catch((err) => {
        if (active) onNotify("error", String(err));
      })
      .finally(() => {
        if (active)
          void refreshHistory().finally(() => {
            initialLoad = false;
          });
      });
    return () => {
      active = false;
      ++historySeq.current;
      unlisten?.();
    };
  }, [onNotify, refreshHistory]);

  useEffect(() => {
    if (tab !== "hotkeys") setRecordingAction(null);
    if (tab !== "history") {
      setClearConfirmOpen(false);
      setClearDeleteFiles(false);
    }
  }, [tab]);

  const effectiveSaveDir = config.saveDir || defaultDir;
  const effectiveFormats = useMemo(() => getEffectiveScreenshotFormats(config), [config]);
  const filenamePreviews = useMemo(() => previewFilenamePatterns(config), [config]);
  const hotkeyConflicts = useMemo(
    () => findHotkeyConflicts(config.hotkeys, scratchpadShortcut),
    [config.hotkeys, scratchpadShortcut],
  );
  const filteredHistory = useMemo(
    () => filterScreenshotHistory(history, query, filter),
    [history, query, filter],
  );
  const missingCount = useMemo(
    () =>
      history.filter(
        (item) =>
          (item.filePath && !item.fileExists) ||
          (item.extraFiles?.some((ef) => !ef.fileExists) ?? false),
      ).length,
    [history],
  );

  useEffect(() => {
    if (!missingCount) setFilter("all");
  }, [missingCount]);

  const applyHotkey = useCallback(
    async (
      actionId: ScreenshotHotkeyActionId,
      enabled: boolean,
      shortcut: string,
      silent = false,
    ) => {
      setBindingBusy(true);
      setRecordingAction(null);
      try {
        const status = await api.setScreenshotHotkey(actionId, enabled, shortcut);
        setHotkeyStatuses((prev) => ({ ...prev, [actionId]: status }));
        const meta = SCREENSHOT_HOTKEY_META.find((m) => m.actionId === actionId);
        const store = settings.current;
        if (!meta || !store) return false;
        store.syncNative({
          hotkeys: { ...store.current.hotkeys, [meta.key]: { enabled, shortcut: shortcut.trim() } },
        });
        setHotkeyDrafts((prev) => ({ ...prev, [actionId]: shortcut.trim() }));
        if (!silent && enabled && status.shortcut) {
          onNotify("success", `Bound ${formatAcceleratorForDisplay(status.shortcut)}`);
        }
        return true;
      } catch (err) {
        onNotify("error", String(err));
        void refreshHotkeyStatuses();
        return false;
      } finally {
        setBindingBusy(false);
      }
    },
    [onNotify, refreshHotkeyStatuses],
  );

  // Global keydown listener for live hotkey recorder
  useEffect(() => {
    if (tab !== "hotkeys" || !recordingAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingAction(null);
        return;
      }
      const acc = keyboardEventToAccelerator(e);
      if (!acc) return;
      setRecordingAction(null);
      setHotkeyDrafts((prev) => ({ ...prev, [recordingAction]: acc }));
      void applyHotkey(recordingAction, true, acc);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [applyHotkey, recordingAction, tab]);

  const triggerCapture = useCallback(
    async (mode: ScreenshotMode) => {
      if (capturingMode) return;
      setCapturingMode(mode);
      try {
        if (!(await settings.current?.flush())) return;
        await api.triggerScreenshotCapture(mode, quickDelay, true);
      } catch (err) {
        onNotify("error", String(err));
      } finally {
        setCapturingMode(null);
      }
    },
    [capturingMode, onNotify, quickDelay],
  );

  const pickSaveDir = useCallback(async () => {
    try {
      const selected = await api.pickFolder("Choose Screenshot Save Folder");
      if (selected && (await updateConfig({ saveDir: selected }))) {
        onNotify("success", `Screenshots will save to ${selected}`);
      }
    } catch (err) {
      onNotify("error", String(err));
    }
  }, [onNotify, updateConfig]);

  const handleCopyImage = useCallback(
    (item: ScreenshotHistoryItem) => {
      void api
        .copyScreenshotImage(item.id)
        .then(() => onNotify("success", "Image copied to clipboard"))
        .catch((err) => onNotify("error", String(err)));
    },
    [onNotify],
  );

  const handleCopyPath = useCallback(
    (item: ScreenshotHistoryItem, format?: ScreenshotFormat) => {
      void api
        .copyScreenshotPath(item.id, format)
        .then(() => onNotify("success", "File path copied to clipboard"))
        .catch((err) => onNotify("error", String(err)));
    },
    [onNotify],
  );

  const handleReveal = useCallback(
    (item: ScreenshotHistoryItem, format?: ScreenshotFormat) => {
      void api
        .revealScreenshotInOs(item.id, format)
        .catch((err) => onNotify("error", String(err)));
    },
    [onNotify],
  );

  const handleDelete = useCallback(
    async (item: ScreenshotHistoryItem, deleteFile: boolean) => {
      try {
        await api.deleteScreenshotEntry(item.id, deleteFile);
        ++historySeq.current;
        setHistory((prev) => prev.filter((x) => x.id !== item.id));
        setPreviewId((id) => (id === item.id ? null : id));
        onNotify("info", deleteFile ? "Deleted screenshot and file" : "Removed from history");
      } catch (err) {
        onNotify("error", String(err));
        void refreshHistory();
      }
    },
    [onNotify, refreshHistory],
  );

  const handleClearHistory = useCallback(async () => {
    const ids = new Set(history.map((item) => item.id));
    setClearing(true);
    try {
      await api.clearScreenshotHistory(clearDeleteFiles, [...ids]);
      ++historySeq.current;
      setHistory((prev) => prev.filter((item) => !ids.has(item.id)));
      onNotify(
        "info",
        clearDeleteFiles ? "Cleared history and deleted saved files" : "Cleared screenshot history",
      );
    } catch (err) {
      onNotify("error", String(err));
      void refreshHistory();
    } finally {
      setClearing(false);
      setClearConfirmOpen(false);
      setClearDeleteFiles(false);
    }
  }, [clearDeleteFiles, history, onNotify, refreshHistory]);

  const captureBusy = Boolean(capturingMode);

  const resetDefaultHotkeys = async () => {
    // Free Last Region first in case it currently owns the default region shortcut.
    for (const meta of [...SCREENSHOT_HOTKEY_META].reverse()) {
      if (
        !(await applyHotkey(
          meta.actionId,
          meta.defaultBinding.enabled,
          meta.defaultBinding.shortcut,
          true,
        ))
      )
        return;
    }
    onNotify("info", "Reset screenshot hotkeys to defaults");
  };

  if (!ready) {
    return (
      <div className="tools panel-scroll" role="status">
        {loadFailed ? (
          <button type="button" className="aui-btn" onClick={() => setReload((n) => n + 1)}>
            Retry loading screenshot settings
          </button>
        ) : (
          "Loading screenshot settings…"
        )}
      </div>
    );
  }

  return (
    <div className="tools panel-scroll">
      <div className="tool-page ss-page">
        <header className="ss-header">
          <div>
            <h1>Screenshots</h1>
            <p>
              Instant native region capture with custom save folder, hotkeys, and local history.
            </p>
          </div>
          <div className="ss-save-pill">
            <FolderOpen size={14} className="ss-save-pill-icon" aria-hidden="true" />
            <span className="ss-save-pill-label" title={effectiveSaveDir}>
              {config.saveDir ? folderTail(config.saveDir) : `${folderTail(defaultDir)} (default)`}
            </span>
            <button type="button" className="aui-btn aui-btn-sm" onClick={() => void pickSaveDir()}>
              Change…
            </button>
            <button
              type="button"
              className="aui-icon-btn"
              title={`Open ${effectiveSaveDir}`}
              aria-label="Open screenshot folder"
              onClick={() =>
                void api.openScreenshotDir().catch((err) => onNotify("error", String(err)))
              }
            >
              <FolderOpen size={14} />
            </button>
          </div>
        </header>

        <section className="aui-card ss-capture-bar" aria-label="Quick capture actions">
          <div className="ss-capture-buttons">
            <button
              type="button"
              className="aui-btn aui-btn-primary ss-cap-btn"
              disabled={captureBusy}
              onClick={() => void triggerCapture("region")}
            >
              <Crop size={15} />
              <span>Region</span>
            </button>
            <button
              type="button"
              className="aui-btn ss-cap-btn"
              disabled={captureBusy || !config.lastRegion}
              title={
                isMacOs
                  ? "macOS requires a new selection for each capture."
                  : config.lastRegion
                    ? `Last region: ${config.lastRegion.width}×${config.lastRegion.height} at (${config.lastRegion.x}, ${config.lastRegion.y})`
                    : "Capture a region first to enable Last Region"
              }
              onClick={() => void triggerCapture("lastRegion")}
            >
              <RotateCcw size={15} />
              <span>{isMacOs ? "Reselect Region" : "Last Region"}</span>
            </button>
          </div>

          <div className="ss-quick-controls">
            <label className="ss-delay-select">
              <span>Format</span>
              <select
                className="aui-select"
                value={config.format}
                disabled={captureBusy}
                aria-label="Capture image format"
                onChange={(e) =>
                  void updateConfig(
                    selectPrimaryFormatPatch(config, e.target.value as ScreenshotFormat),
                  )
                }
              >
                {SCREENSHOT_FORMAT_OPTIONS.map((fmt) => (
                  <option key={fmt.id} value={fmt.id}>
                    {fmt.label}
                  </option>
                ))}
              </select>
            </label>
            {config.multiFormatEnabled && effectiveFormats.length > 1 && (
              <button
                type="button"
                className="ss-multi-badge"
                title={`Saving ${effectiveFormats.length} formats per capture: ${effectiveFormats
                  .map((f) => f.toUpperCase())
                  .join(", ")}. Click to configure.`}
                onClick={() => setTab("destinations")}
              >
                +{effectiveFormats.length - 1} more
              </button>
            )}
            <label className="ss-delay-select">
              <span>Delay</span>
              <select
                className="aui-select"
                value={quickDelay}
                disabled={captureBusy}
                aria-label="Capture delay in seconds"
                onChange={(e) => setQuickDelay(Number(e.target.value))}
              >
                {SCREENSHOT_DELAY_OPTIONS.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec === 0 ? "Instant" : `${sec}s`}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        <nav className="ss-tabs" role="tablist" aria-label="Screenshot sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "history"}
            className={`ss-tab ${tab === "history" ? "is-active" : ""}`}
            onClick={() => setTab("history")}
          >
            <History size={14} /> History
            {history.length > 0 && <span className="ss-tab-count">{history.length}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "capture"}
            className={`ss-tab ${tab === "capture" ? "is-active" : ""}`}
            onClick={() => setTab("capture")}
          >
            <SlidersHorizontal size={14} /> Capture &amp; After Capture
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "destinations"}
            className={`ss-tab ${tab === "destinations" ? "is-active" : ""}`}
            onClick={() => setTab("destinations")}
          >
            <Settings2 size={14} /> Destinations &amp; Naming
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "hotkeys"}
            className={`ss-tab ${tab === "hotkeys" ? "is-active" : ""}`}
            onClick={() => {
              setTab("hotkeys");
              void refreshHotkeyStatuses();
            }}
          >
            <Keyboard size={14} /> Hotkeys
          </button>
        </nav>

        {/* ===================== HISTORY TAB ===================== */}
        {tab === "history" && (
          <section className="ss-panel" role="tabpanel" aria-label="Screenshot history">
            <div className="ss-history-toolbar">
              <div className="aui-input-wrap grow">
                <span className="aui-input-icon">
                  <Search size={14} />
                </span>
                <input
                  className="aui-input has-icon"
                  placeholder="Search by filename, format, or path…"
                  aria-label="Search screenshot history"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>

              {missingCount > 0 && (
                <div className="segmented" role="group" aria-label="Filter screenshot history">
                  <button
                    type="button"
                    aria-pressed={filter === "all"}
                    className={`segmented-btn ${filter === "all" ? "is-active" : ""}`}
                    onClick={() => setFilter("all")}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    aria-pressed={filter === "missing"}
                    className={`segmented-btn ${filter === "missing" ? "is-active" : ""}`}
                    onClick={() => setFilter("missing")}
                  >
                    Missing ({missingCount})
                  </button>
                </div>
              )}

              <div className="segmented" role="group" aria-label="History view mode">
                <button
                  type="button"
                  aria-pressed={viewMode === "grid"}
                  className={`segmented-btn ${viewMode === "grid" ? "is-active" : ""}`}
                  title="Grid view"
                  aria-label="Grid view"
                  onClick={() => setViewMode("grid")}
                >
                  <LayoutGrid size={14} />
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === "list"}
                  className={`segmented-btn ${viewMode === "list" ? "is-active" : ""}`}
                  title="List view"
                  aria-label="List view"
                  onClick={() => setViewMode("list")}
                >
                  <List size={14} />
                </button>
              </div>

              {history.length > 0 && !clearConfirmOpen && (
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => setClearConfirmOpen(true)}
                >
                  <Trash2 size={13} /> Clear
                </button>
              )}
              <button
                type="button"
                className="aui-icon-btn"
                title="Refresh history"
                aria-label="Refresh history"
                onClick={() => void refreshHistory()}
              >
                <RotateCcw size={14} />
              </button>
            </div>

            {clearConfirmOpen && (
              <div className="aui-card ss-clear-banner">
                <span>Clear all {history.length} screenshot history entries?</span>
                <label className="ss-check-inline">
                  <input
                    type="checkbox"
                    disabled={clearing}
                    checked={clearDeleteFiles}
                    onChange={(e) => setClearDeleteFiles(e.target.checked)}
                  />
                  <span>Also delete saved image files from disk</span>
                </label>
                <div className="ss-clear-actions">
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm aui-btn-danger"
                    disabled={clearing}
                    onClick={handleClearHistory}
                  >
                    Clear all
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => {
                      setClearConfirmOpen(false);
                      setClearDeleteFiles(false);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {history.length === 0 ? (
              <div className="aui-card ss-empty">
                <Camera size={32} strokeWidth={1.35} aria-hidden="true" />
                <strong>No screenshots captured yet</strong>
                <p>
                  Click <b>Region</b> above
                  {hotkeyStatuses["screenshot.region"]?.active && (
                    <>
                      {" "}
                      or press{" "}
                      <code>{formatAcceleratorForDisplay(config.hotkeys.region.shortcut)}</code>
                    </>
                  )}
                  .
                </p>
              </div>
            ) : filteredHistory.length === 0 ? (
              <div className="aui-card ss-empty">
                <p>No screenshots match the current filter.</p>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => {
                    setQuery("");
                    setFilter("all");
                  }}
                >
                  Reset filters
                </button>
              </div>
            ) : viewMode === "grid" ? (
              <div className="ss-grid">
                {filteredHistory.map((item) => {
                  const extraFiles = item.extraFiles ?? [];
                  const isMissing = Boolean(item.filePath && !item.fileExists);
                  const hasAnyMissing = isMissing || extraFiles.some((ef) => !ef.fileExists);
                  const totalBytes = totalHistoryItemBytes(item);
                  const formatSummary = formatHistoryFormatsSummary(item);
                  return (
                    <article
                      key={item.id}
                      className={`aui-card ss-card ${isMissing ? "is-missing" : ""}`}
                    >
                      <button
                        type="button"
                        className="ss-card-thumb"
                        onClick={() => setPreviewId(item.id)}
                        aria-label={`Preview ${item.fileName}`}
                      >
                        <ScreenshotThumbnail item={item} size={24} />
                        <span className="ss-card-mode">{getScreenshotModeLabel(item.mode)}</span>
                        {extraFiles.length > 0 && (
                          <span
                            className="ss-card-multi"
                            title={`Saved in ${extraFiles.length + 1} formats: ${formatSummary}`}
                          >
                            {extraFiles.length + 1} formats
                          </span>
                        )}
                        {hasAnyMissing && (
                          <span className="ss-card-missing">
                            {isMissing ? "Missing" : "Partial"}
                          </span>
                        )}
                      </button>

                      <div className="ss-card-body">
                        <strong className="ss-card-name" title={item.filePath ?? item.fileName}>
                          {item.fileName}
                        </strong>
                        <span className="ss-card-meta" title={formatSummary}>
                          {item.width}×{item.height} · {formatSummary}
                          {!item.filePath
                            ? item.copiedToClipboard && !item.sizeBytes
                              ? " · Clipboard"
                              : " · Thumbnail only"
                            : ` · ${formatBytes(totalBytes)}`}
                        </span>
                        <span className="ss-card-time">
                          {formatScreenshotTimestamp(item.createdAt)}
                        </span>
                      </div>

                      <div className="ss-card-actions">
                        {item.filePath && item.fileExists && (
                          <>
                            <button
                              type="button"
                              className="aui-icon-btn"
                              title="Copy image to clipboard"
                              aria-label="Copy image"
                              onClick={() => handleCopyImage(item)}
                            >
                              <Copy size={13} />
                            </button>
                            <button
                              type="button"
                              className="aui-icon-btn"
                              title="Copy file path"
                              aria-label="Copy file path"
                              onClick={() => handleCopyPath(item)}
                            >
                              <Link size={13} />
                            </button>
                            <button
                              type="button"
                              className="aui-icon-btn"
                              title="Reveal in folder"
                              aria-label="Reveal in folder"
                              onClick={() => handleReveal(item)}
                            >
                              <FolderOpen size={13} />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="aui-icon-btn ss-del-btn"
                          title="Remove from history"
                          aria-label="Remove from history"
                          onClick={() => handleDelete(item, false)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="aui-card ss-list-wrap">
                <table className="ss-list-table">
                  <thead>
                    <tr>
                      <th>Preview</th>
                      <th>File</th>
                      <th>Mode</th>
                      <th>Size</th>
                      <th>Captured</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredHistory.map((item) => {
                      const extraFiles = item.extraFiles ?? [];
                      const isMissing = Boolean(item.filePath && !item.fileExists);
                      const hasAnyMissing = isMissing || extraFiles.some((ef) => !ef.fileExists);
                      const totalBytes = totalHistoryItemBytes(item);
                      const formatSummary = formatHistoryFormatsSummary(item);
                      return (
                        <tr key={item.id} className={isMissing ? "is-missing" : undefined}>
                          <td>
                            <button
                              type="button"
                              className="ss-list-thumb"
                              onClick={() => setPreviewId(item.id)}
                              aria-label={`Preview ${item.fileName}`}
                            >
                              <ScreenshotThumbnail item={item} size={16} />
                            </button>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="ss-list-name-btn"
                              title={item.filePath ?? item.fileName}
                              onClick={() => setPreviewId(item.id)}
                            >
                              {item.fileName}
                            </button>
                            <div className="ss-list-sub">{formatSummary}</div>
                            {hasAnyMissing && (
                              <span className="ss-missing-badge">
                                {isMissing ? "Missing on disk" : "Some formats missing"}
                              </span>
                            )}
                          </td>
                          <td>{getScreenshotModeLabel(item.mode)}</td>
                          <td className="ss-nowrap">
                            {item.width}×{item.height}
                            {totalBytes > 0 && (
                              <div className="ss-list-sub">{formatBytes(totalBytes)}</div>
                            )}
                          </td>
                          <td className="ss-nowrap">{formatScreenshotTimestamp(item.createdAt)}</td>
                          <td>
                            <div className="ss-list-actions">
                              {item.filePath && item.fileExists && (
                                <>
                                  <button
                                    type="button"
                                    className="aui-icon-btn"
                                    title="Copy image"
                                    aria-label="Copy image"
                                    onClick={() => handleCopyImage(item)}
                                  >
                                    <Copy size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    className="aui-icon-btn"
                                    title="Copy path"
                                    aria-label="Copy file path"
                                    onClick={() => handleCopyPath(item)}
                                  >
                                    <Link size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    className="aui-icon-btn"
                                    title="Reveal in folder"
                                    aria-label="Reveal in folder"
                                    onClick={() => handleReveal(item)}
                                  >
                                    <FolderOpen size={13} />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                className="aui-icon-btn ss-del-btn"
                                title="Remove from history"
                                aria-label="Remove from history"
                                onClick={() => handleDelete(item, false)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* ===================== CAPTURE & AFTER CAPTURE TAB ===================== */}
        {tab === "capture" && (
          <section
            className="ss-panel ss-settings-grid"
            role="tabpanel"
            aria-label="Capture settings"
          >
            <div className="aui-card ss-section-card">
              <h2>After capture tasks</h2>
              <p className="ss-section-desc">
                Choose what Luremo does immediately after taking a screenshot (ShareX-style
                workflow).
              </p>

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Copy image to clipboard</div>
                  <div className="settings-row-desc">
                    Paste captured screenshots straight into chats, docs, or editors.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.copyImageToClipboard}
                  onChange={(e) => void updateConfig({ copyImageToClipboard: e.target.checked })}
                />
              </label>

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Save image to file</div>
                  <div className="settings-row-desc">
                    Write the screenshot to your configured folder and format.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.saveToFile}
                  onChange={(e) => void updateConfig({ saveToFile: e.target.checked })}
                />
              </label>

              {!config.saveToFile && !config.copyImageToClipboard && (
                <p className="ss-inline-warn">
                  Both <b>Save image to file</b> and <b>Copy image to clipboard</b> are disabled —
                  captures will only record a thumbnail in history.
                </p>
              )}

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Copy file path to clipboard</div>
                  <div className="settings-row-desc">
                    Useful for pasting local paths into terminals. If image copy is also enabled,
                    image takes priority.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.copyFilePathToClipboard}
                  onChange={(e) => void updateConfig({ copyFilePathToClipboard: e.target.checked })}
                />
              </label>

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Show OS notification</div>
                  <div className="settings-row-desc">
                    Display a native notification with resolution and saved filename.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.showNotification}
                  onChange={(e) => void updateConfig({ showNotification: e.target.checked })}
                />
              </label>

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Hide Luremo while capturing</div>
                  <div className="settings-row-desc">
                    Temporarily hide the main window during capture, then restore it.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.hideMainWindow}
                  onChange={(e) => void updateConfig({ hideMainWindow: e.target.checked })}
                />
              </label>
            </div>

            <div className="aui-card ss-section-card">
              <h2>Capture options</h2>
              <p className="ss-section-desc">
                Fine-tune cursor visibility, default timer delay, and the region selector overlay.
              </p>

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Include mouse cursor</div>
                  <div className="settings-row-desc">
                    Render the system pointer onto captured screenshots.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.includeCursor}
                  onChange={(e) => void updateConfig({ includeCursor: e.target.checked })}
                />
              </label>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Default capture delay</div>
                  <div className="settings-row-desc">
                    Seconds to wait before capturing (also used when triggered by global hotkeys).
                  </div>
                </div>
                <select
                  className="aui-select"
                  value={config.delaySecs}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setQuickDelay(null);
                    void updateConfig({ delaySecs: next });
                  }}
                >
                  {SCREENSHOT_DELAY_OPTIONS.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec === 0 ? "Instant (0s)" : `${sec} seconds`}
                    </option>
                  ))}
                </select>
              </div>

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Region crosshair guides</div>
                  <div className="settings-row-desc">
                    Show horizontal and vertical alignment lines across the screen while selecting.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.regionShowCrosshair}
                  onChange={(e) => void updateConfig({ regionShowCrosshair: e.target.checked })}
                />
              </label>

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Region pixel magnifier</div>
                  <div className="settings-row-desc">
                    Show a 4× zoom loupe with pixel coordinates next to the cursor.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.regionShowMagnifier}
                  onChange={(e) => void updateConfig({ regionShowMagnifier: e.target.checked })}
                />
              </label>

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Dim unselected screen area</div>
                  <div className="settings-row-desc">
                    Shade the area outside your drag selection for sharper contrast.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.regionDimBackground}
                  onChange={(e) => void updateConfig({ regionDimBackground: e.target.checked })}
                />
              </label>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Capture toolbar tools (Windows)</div>
                  <div className="settings-row-desc">
                    Use the draggable toolbar directly on the frozen capture screen: Rect (
                    <code>R</code>), Ellipse (<code>E</code>), Freehand (<code>F</code>), Pen (
                    <code>P</code>), Highlighter (<code>H</code>), Line (<code>L</code>), Arrow (
                    <code>A</code>), Rect/Ellipse Outline (<code>O</code>/<code>C</code>), Step # (
                    <code>N</code>), Pixelate Mask (<code>M</code>), Solid Mask (<code>X</code>),
                    Undo (<code>Ctrl+Z</code>), Clear (<code>Del</code>), Capture Monitor (
                    <code>Enter</code>), Cancel (<code>Esc</code>).
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ===================== DESTINATIONS & NAMING TAB ===================== */}
        {tab === "destinations" && (
          <section
            className="ss-panel ss-settings-grid"
            role="tabpanel"
            aria-label="Destination settings"
          >
            <div className="aui-card ss-section-card">
              <h2>Save location</h2>
              <p className="ss-section-desc">
                Choose where screenshots are stored locally on this machine. Paths are never synced
                to GitHub.
              </p>

              <div className="ss-dest-row">
                <code className="ss-dest-code" title={effectiveSaveDir}>
                  {effectiveSaveDir || "Loading…"}
                </code>
                <div className="ss-dest-btns">
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => void pickSaveDir()}
                  >
                    Browse…
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() =>
                      void api.openScreenshotDir().catch((err) => onNotify("error", String(err)))
                    }
                  >
                    <FolderOpen size={13} /> Open
                  </button>
                  {config.saveDir && (
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => void updateConfig({ saveDir: null })}
                    >
                      Reset default
                    </button>
                  )}
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Date subfolder pattern</div>
                  <div className="settings-row-desc">
                    Automatically organize captures into subfolders by date.
                  </div>
                </div>
                <select
                  className="aui-select"
                  value={config.subfolderPattern}
                  onChange={(e) =>
                    void updateConfig({ subfolderPattern: e.target.value as SubfolderPattern })
                  }
                >
                  {SUBFOLDER_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                      {opt.example ? ` (${opt.example})` : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">When filename already exists</div>
                  <div className="settings-row-desc">
                    Prevent accidental overwrites by appending <code>_1</code>, <code>_2</code>,
                    etc.
                  </div>
                </div>
                <select
                  className="aui-select"
                  value={config.duplicateAction}
                  onChange={(e) =>
                    void updateConfig({ duplicateAction: e.target.value as DuplicateAction })
                  }
                >
                  <option value="appendNumber">Append number</option>
                  <option value="overwrite">Overwrite existing</option>
                </select>
              </div>
            </div>

            <div className="aui-card ss-section-card">
              <h2>File naming &amp; format</h2>
              <p className="ss-section-desc">
                Click any ShareX-style token to insert it into your filename template.
              </p>

              <div className="ss-field">
                <label htmlFor="ss-filename-pattern">Filename pattern</label>
                <input
                  id="ss-filename-pattern"
                  className="aui-input term-mono-input"
                  value={config.filenamePattern}
                  onChange={(e) => updateConfig({ filenamePattern: e.target.value }, 250)}
                  placeholder="screenshot_%y-%mo-%d_%h-%mi-%s"
                />
                <div className="ss-tokens">
                  {FILENAME_TOKENS.map((t) => (
                    <button
                      key={t.token}
                      type="button"
                      className="ss-token-chip"
                      title={`${t.label} (e.g. ${t.example})`}
                      onClick={() =>
                        void updateConfig({
                          filenamePattern: `${config.filenamePattern}${t.token}`,
                        })
                      }
                    >
                      <code>{t.token}</code>
                      <span>{t.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ss-preview-path">
                <span>{filenamePreviews.length > 1 ? "Previews" : "Preview"}</span>
                <div className="ss-preview-list">
                  {filenamePreviews.map((p) => (
                    <code key={p} title={p}>
                      {p}
                    </code>
                  ))}
                </div>
              </div>

              <div className="settings-row settings-row-stacked">
                <div className="settings-row-info">
                  <div className="settings-row-title">Image format</div>
                  <div className="settings-row-desc">
                    {SCREENSHOT_FORMAT_OPTIONS.find((f) => f.id === config.format)?.hint}
                  </div>
                </div>
                <div
                  className="segmented ss-format-grid"
                  role="group"
                  aria-label="Screenshot image format"
                >
                  {SCREENSHOT_FORMAT_OPTIONS.map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      aria-pressed={config.format === fmt.id}
                      className={`segmented-btn ${config.format === fmt.id ? "is-active" : ""}`}
                      onClick={() => void updateConfig(selectPrimaryFormatPatch(config, fmt.id))}
                    >
                      {fmt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Save multiple formats (optional)</div>
                  <div className="settings-row-desc">
                    Save the same capture in 2 or more image formats automatically.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.multiFormatEnabled}
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    const nextAdditional =
                      enabled && (config.additionalFormats ?? []).length === 0
                        ? [defaultAdditionalFormat(config.format)]
                        : config.additionalFormats;
                    void updateConfig({
                      multiFormatEnabled: enabled,
                      additionalFormats: nextAdditional,
                    });
                  }}
                />
              </label>

              {config.multiFormatEnabled && (
                <div className="ss-multi-formats">
                  <div className="ss-multi-formats-head">
                    <span>Formats saved per capture ({effectiveFormats.length})</span>
                    <span className="ss-multi-formats-hint">
                      Primary format is always included
                    </span>
                  </div>
                  <div
                    className="ss-format-chips"
                    role="group"
                    aria-label="Additional screenshot image formats"
                  >
                    {SCREENSHOT_FORMAT_OPTIONS.map((fmt) => {
                      const isPrimary = fmt.id === config.format;
                      const isChecked =
                        isPrimary || (config.additionalFormats ?? []).includes(fmt.id);
                      return (
                        <label
                          key={fmt.id}
                          className={`ss-format-chip ${isChecked ? "is-selected" : ""} ${
                            isPrimary ? "is-primary" : ""
                          }`}
                          title={isPrimary ? `${fmt.label} is the primary format` : fmt.hint}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={isPrimary}
                            onChange={() =>
                              void updateConfig({
                                additionalFormats: toggleAdditionalFormatPatch(config, fmt.id),
                              })
                            }
                          />
                          <span>{fmt.label}</span>
                          {isPrimary && <em className="ss-primary-tag">Primary</em>}
                        </label>
                      );
                    })}
                  </div>
                  {effectiveFormats.length < 2 && (
                    <p className="ss-inline-warn">
                      Select at least one additional format above to save multiple files per
                      capture (currently saving only{" "}
                      <b>{SCREENSHOT_FORMAT_OPTIONS.find((f) => f.id === config.format)?.label}</b>
                      ).
                    </p>
                  )}
                </div>
              )}

              {effectiveFormats.includes("jpeg") && (
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">JPEG quality ({config.jpegQuality}%)</div>
                    <div className="settings-row-desc">
                      Higher quality produces sharper UI text and larger files.
                    </div>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={config.jpegQuality}
                    aria-label="JPEG quality"
                    onChange={(e) =>
                      void updateConfig({ jpegQuality: Number(e.target.value) }, 150)
                    }
                  />
                </div>
              )}
            </div>
          </section>
        )}

        {/* ===================== HOTKEYS TAB ===================== */}
        {tab === "hotkeys" && (
          <section className="ss-panel" role="tabpanel" aria-label="Screenshot hotkeys">
            {isMacOs && (
              <div className="aui-card ss-info-banner">
                <Info size={16} />
                <div>
                  <strong>macOS Screen Recording Permission</strong>
                  <p>
                    On macOS, grant Screen Recording permission in{" "}
                    <b>System Settings → Privacy &amp; Security → Screen Recording</b> for Luremo.
                    Region capture uses Apple&apos;s native instant <code>screencapture -i</code>{" "}
                    selector.
                  </p>
                </div>
              </div>
            )}

            <div className="aui-card ss-section-card">
              <div className="ss-hotkeys-head">
                <div>
                  <h2>Global hotkeys</h2>
                  <p className="ss-section-desc">
                    Trigger screenshots system-wide even when Luremo is hidden. Shared safely with
                    Global Scratchpad (
                    <code>
                      {formatAcceleratorForDisplay(scratchpadShortcut || "CmdOrCtrl+Shift+Space")}
                    </code>
                    ).
                  </p>
                </div>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={bindingBusy}
                  onClick={() => void resetDefaultHotkeys()}
                >
                  <RotateCcw size={13} /> Reset defaults
                </button>
              </div>

              <div className="ss-hotkey-list">
                {SCREENSHOT_HOTKEY_META.map((meta) => {
                  const binding = config.hotkeys[meta.key];
                  const draft = hotkeyDrafts[meta.actionId] ?? binding.shortcut;
                  const status = hotkeyStatuses[meta.actionId];
                  const conflict = hotkeyConflicts[meta.actionId];
                  const isRecording = recordingAction === meta.actionId;

                  return (
                    <div key={meta.actionId} className="ss-hotkey-row">
                      <div className="ss-hotkey-info">
                        <label className="ss-hotkey-title">
                          <input
                            type="checkbox"
                            disabled={bindingBusy}
                            checked={binding.enabled}
                            onChange={(e) =>
                              void applyHotkey(meta.actionId, e.target.checked, draft)
                            }
                          />
                          <span>
                            {isMacOs && meta.mode === "lastRegion" ? "Reselect Region" : meta.label}
                          </span>
                        </label>
                        <div className="ss-hotkey-desc">
                          {isMacOs && meta.mode === "lastRegion"
                            ? "macOS requires a new selection for each capture."
                            : meta.description}
                        </div>
                        {(conflict || status?.error) && (
                          <div className="ss-hotkey-err">{conflict ?? status?.error}</div>
                        )}
                        {!conflict && !status?.error && binding.enabled && status?.active && (
                          <div className="ss-hotkey-ok">
                            Active: {formatAcceleratorForDisplay(status.shortcut ?? draft)}
                          </div>
                        )}
                      </div>

                      <div className="ss-hotkey-controls">
                        <button
                          type="button"
                          className={`aui-btn aui-btn-sm ss-record-btn ${isRecording ? "is-recording" : ""}`}
                          disabled={bindingBusy}
                          onClick={() => setRecordingAction(isRecording ? null : meta.actionId)}
                        >
                          {isRecording ? "Press keys… (Esc cancel)" : "Record"}
                        </button>
                        <input
                          className="aui-input term-mono-input ss-hotkey-input"
                          value={draft}
                          placeholder="e.g. CmdOrCtrl+Alt+S"
                          aria-label={`${meta.label} hotkey`}
                          onChange={(e) =>
                            setHotkeyDrafts((prev) => ({
                              ...prev,
                              [meta.actionId]: e.target.value,
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="aui-btn aui-btn-sm"
                          disabled={bindingBusy}
                          onClick={() => void applyHotkey(meta.actionId, binding.enabled, draft)}
                        >
                          Apply
                        </button>
                        <button
                          type="button"
                          className="aui-btn aui-btn-sm"
                          disabled={bindingBusy || (!draft && !binding.enabled)}
                          onClick={() => {
                            void applyHotkey(meta.actionId, false, "");
                          }}
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {previewItem && (
          <ScreenshotLightbox
            item={previewItem}
            onClose={() => setPreviewId(null)}
            onCopyImage={handleCopyImage}
            onCopyPath={handleCopyPath}
            onReveal={handleReveal}
            onDelete={handleDelete}
          />
        )}
      </div>
    </div>
  );
}
