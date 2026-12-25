import { listen } from "@tauri-apps/api/event";
import {
  Camera,
  CheckSquare,
  Copy,
  Crop,
  FolderOpen,
  History,
  Info,
  Keyboard,
  LayoutGrid,
  Link,
  List,
  Pencil,
  Pin,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatBytes } from "../../lib/mediaTools";
import {
  FILENAME_TOKENS,
  PNG_COMPRESSION_OPTIONS,
  PREVIEW_POPUP_DURATION_OPTIONS,
  SCREENSHOT_DELAY_OPTIONS,
  SCREENSHOT_FORMAT_OPTIONS,
  SCREENSHOT_HOTKEY_META,
  SUBFOLDER_OPTIONS,
  defaultAdditionalFormat,
  defaultScreenshotConfig,
  filterScreenshotHistory,
  findHotkeyConflicts,
  formatAcceleratorForDisplay,
  formatExt,
  formatHistoryFormatsSummary,
  formatScreenshotTimestamp,
  getEffectiveScreenshotFormats,
  getScreenshotModeLabel,
  keyboardEventToAccelerator,
  mergeScreenshotCapture,
  normalizeShortcutKey,
  previewFilenamePatterns,
  selectPrimaryFormatPatch,
  stripFileExtension,
  toggleAdditionalFormatPatch,
  toggleSelectionWithRange,
  totalHistoryItemBytes,
  type ScreenshotHistoryFilter,
  type ScreenshotHotkeyActionId,
} from "../../lib/screenshot";
import {
  createScreenshotSettings,
  type EditableScreenshotSettings,
} from "../../lib/screenshotSettings";
import {
  ScreenshotThumbnail,
  invalidateScreenshotThumbnails,
  primeScreenshotThumbnail,
} from "./ScreenshotThumbnail";
import { api } from "../../lib/tauri";
import type {
  DuplicateAction,
  HotkeyStatus,
  PngCompression,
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
  onEditImage?: (filePath: string) => void;
  initialPreviewId?: string | null;
  onConsumedPreviewId?: () => void;
}

const isMacOs =
  typeof navigator !== "undefined" && /Mac|iPod|iPhone|iPad/i.test(navigator.userAgent);

function folderTail(path: string | null): string {
  if (!path) return "Screenshots";
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || path;
}

export function ScreenshotPage({
  onNotify,
  onEditImage,
  initialPreviewId,
  onConsumedPreviewId,
}: ScreenshotPageProps) {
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
  const [filter, setFilter] = useState<ScreenshotHistoryFilter>("all");
  const [viewMode, setViewMode] = useState<HistoryViewMode>("grid");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewItem = history.find((item) => item.id === previewId);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearDeleteFiles, setClearDeleteFiles] = useState(false);
  const [clearKeepPinned, setClearKeepPinned] = useState(true);

  // Batch multi-select state
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [batchDeleteFiles, setBatchDeleteFiles] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);

  // Inline rename state on History cards/rows
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const renameBusyRef = useRef(false);
  const favSeqRef = useRef<Map<string, number>>(new Map());
  const shiftSelectRef = useRef(false);

  // Hotkey live recorder
  const [recordingAction, setRecordingAction] = useState<ScreenshotHotkeyActionId | null>(null);
  const activeRecorderRef = useRef<HTMLButtonElement | null>(null);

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
    let unlistenDelete: (() => void) | undefined;
    void listen<ScreenshotCaptureResult>("screenshot-captured", ({ payload }) => {
      if (!active) return;
      ++historySeq.current;
      if (payload.removedIds.length > 0) {
        invalidateScreenshotThumbnails(payload.removedIds);
      }
      if (payload.thumbnailDataUrl) {
        primeScreenshotThumbnail(payload.item.id, payload.thumbnailDataUrl);
      }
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
    void listen<string>("screenshot-deleted", ({ payload: deletedId }) => {
      if (!active || !deletedId) return;
      ++historySeq.current;
      invalidateScreenshotThumbnails([deletedId]);
      setHistory((prev) => prev.filter((item) => item.id !== deletedId));
      setSelectedIds((prev) => {
        if (!prev.has(deletedId)) return prev;
        const next = new Set(prev);
        next.delete(deletedId);
        return next;
      });
      setPreviewId((id) => (id === deletedId ? null : id));
    })
      .then((fn) => {
        if (!active) return fn();
        unlistenDelete = fn;
      })
      .catch(() => undefined);
    return () => {
      active = false;
      ++historySeq.current;
      unlisten?.();
      unlistenDelete?.();
    };
  }, [onNotify, refreshHistory]);

  useEffect(() => {
    if (tab !== "hotkeys") setRecordingAction(null);
    if (tab !== "history") {
      setClearConfirmOpen(false);
      setClearDeleteFiles(false);
      setRenamingId(null);
    }
  }, [tab]);

  useEffect(() => {
    if (!initialPreviewId) return;
    setTab("history");
    setPreviewId(initialPreviewId);
    if (history.some((item) => item.id === initialPreviewId)) {
      const visible = filterScreenshotHistory(history, query, filter).some(
        (item) => item.id === initialPreviewId,
      );
      if (!visible) {
        setQuery("");
        setFilter("all");
      }
    }
    onConsumedPreviewId?.();
  }, [filter, history, initialPreviewId, onConsumedPreviewId, query]);

  useEffect(() => {
    if (selectedIds.size === 0) return;
    const alive = new Set(history.map((i) => i.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (alive.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [history, selectedIds.size]);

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
  const filteredIds = useMemo(() => filteredHistory.map((i) => i.id), [filteredHistory]);
  const previewIndex = previewId ? filteredHistory.findIndex((item) => item.id === previewId) : -1;
  const pinnedCount = useMemo(() => history.filter((item) => item.pinned).length, [history]);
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
    if (filter === "missing" && !missingCount) setFilter("all");
    if (filter === "pinned" && !pinnedCount) setFilter("all");
  }, [filter, missingCount, pinnedCount]);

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
      void applyHotkey(recordingAction, true, acc);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (
        activeRecorderRef.current &&
        e.target instanceof Node &&
        activeRecorderRef.current.contains(e.target)
      ) {
        return;
      }
      setRecordingAction(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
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
      const prevIdx = history.findIndex((x) => x.id === item.id);
      const wasSelected = selectedIds.has(item.id);
      const wasPreview = previewId === item.id;
      ++historySeq.current;
      setHistory((prev) => prev.filter((x) => x.id !== item.id));
      setSelectedIds((prev) => {
        if (!prev.has(item.id)) return prev;
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      setPreviewId((id) => (id === item.id ? null : id));
      try {
        await api.deleteScreenshotEntry(item.id, deleteFile);
        invalidateScreenshotThumbnails([item.id]);
        onNotify("info", deleteFile ? "Deleted screenshot and file" : "Removed from history");
      } catch (err) {
        // Roll back immediately, then refresh from backend to reconcile.
        setHistory((prev) => {
          if (prev.some((x) => x.id === item.id)) return prev;
          const next = [...prev];
          if (prevIdx >= 0 && prevIdx <= next.length) {
            next.splice(prevIdx, 0, item);
          } else {
            next.unshift(item);
          }
          return next;
        });
        if (wasSelected) {
          setSelectedIds((prev) => new Set(prev).add(item.id));
        }
        if (wasPreview) setPreviewId(item.id);
        onNotify("error", String(err));
        void refreshHistory();
      }
    },
    [history, onNotify, previewId, refreshHistory, selectedIds],
  );

  const handleToggleFavorite = useCallback(
    (item: ScreenshotHistoryItem) => {
      const next = !item.pinned;
      const seq = (favSeqRef.current.get(item.id) ?? 0) + 1;
      favSeqRef.current.set(item.id, seq);
      setHistory((prev) => prev.map((x) => (x.id === item.id ? { ...x, pinned: next } : x)));
      void api.toggleScreenshotPin(item.id, next).catch((err) => {
        if (favSeqRef.current.get(item.id) === seq) {
          setHistory((prev) => prev.map((x) => (x.id === item.id ? { ...x, pinned: !next } : x)));
          onNotify("error", String(err));
        }
      });
    },
    [onNotify],
  );

  const handlePinToScreen = useCallback(
    (item: ScreenshotHistoryItem) => {
      void api
        .pinScreenshotEntry(item.id)
        .then(() => onNotify("success", `Pinned ${item.fileName} to screen`))
        .catch((err) => onNotify("error", String(err)));
    },
    [onNotify],
  );

  const handleRename = useCallback(
    async (item: ScreenshotHistoryItem, newStem: string): Promise<boolean> => {
      const trimmed = newStem.trim();
      if (!trimmed) return false;
      renameBusyRef.current = true;
      setRenameBusy(true);
      const prevItem = item;
      const optimisticName = `${trimmed}.${formatExt(item.format)}`;
      setHistory((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, fileName: optimisticName } : x)),
      );
      try {
        const updated = await api.renameScreenshotEntry(item.id, trimmed);
        ++historySeq.current;
        setHistory((prev) => prev.map((x) => (x.id === item.id ? updated : x)));
        setRenamingId(null);
        onNotify("success", `Renamed to ${updated.fileName}`);
        return true;
      } catch (err) {
        setHistory((prev) => prev.map((x) => (x.id === item.id ? prevItem : x)));
        onNotify("error", String(err));
        return false;
      } finally {
        renameBusyRef.current = false;
        setRenameBusy(false);
      }
    },
    [onNotify],
  );

  const toggleSelectItem = useCallback(
    (id: string, shiftKey: boolean) => {
      setSelectedIds((prev) =>
        toggleSelectionWithRange(filteredIds, prev, id, lastSelectedId, shiftKey),
      );
      setLastSelectedId(id);
    },
    [filteredIds, lastSelectedId],
  );

  const handleBatchPin = useCallback(
    async (pinned: boolean) => {
      const ids = [...selectedIds];
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const prevPinned = new Map(history.filter((x) => idSet.has(x.id)).map((x) => [x.id, x.pinned]));
      setBatchBusy(true);
      setHistory((prev) => prev.map((x) => (idSet.has(x.id) ? { ...x, pinned } : x)));
      try {
        await api.setScreenshotsPinned(ids, pinned);
        onNotify(
          "success",
          `${pinned ? "Favorited" : "Unfavorited"} ${ids.length} screenshot${ids.length === 1 ? "" : "s"}`,
        );
      } catch (err) {
        setHistory((prev) =>
          prev.map((x) => (prevPinned.has(x.id) ? { ...x, pinned: prevPinned.get(x.id) } : x)),
        );
        onNotify("error", String(err));
      } finally {
        setBatchBusy(false);
      }
    },
    [history, onNotify, selectedIds],
  );

  const handleBatchCopyPaths = useCallback(() => {
    const paths = history
      .filter((x) => selectedIds.has(x.id) && x.filePath)
      .map((x) => x.filePath as string);
    if (paths.length === 0) {
      onNotify("info", "No saved file paths in selection.");
      return;
    }
    void api
      .copyScreenshotText(paths.join("\n"))
      .then(() =>
        onNotify(
          "success",
          `Copied ${paths.length} file path${paths.length === 1 ? "" : "s"}`,
        ),
      )
      .catch(() => onNotify("error", "Could not copy paths to clipboard."));
  }, [history, onNotify, selectedIds]);

  const handleBatchDelete = useCallback(async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const snapshot = history;
    const deleteFiles = batchDeleteFiles;
    setBatchBusy(true);
    ++historySeq.current;
    setHistory((prev) => prev.filter((x) => !idSet.has(x.id)));
    setSelectedIds(new Set());
    setSelectMode(false);
    setBatchDeleteFiles(false);
    try {
      const removedIds = await api.clearScreenshotHistory(deleteFiles, ids, false);
      invalidateScreenshotThumbnails(removedIds);
      onNotify(
        "info",
        deleteFiles
          ? `Deleted ${ids.length} screenshot${ids.length === 1 ? "" : "s"} and files`
          : `Removed ${ids.length} screenshot${ids.length === 1 ? "" : "s"} from history`,
      );
    } catch (err) {
      setHistory(snapshot);
      onNotify("error", String(err));
      void refreshHistory();
    } finally {
      setBatchBusy(false);
    }
  }, [batchDeleteFiles, history, onNotify, refreshHistory, selectedIds]);

  const handleClearHistory = useCallback(async () => {
    const keepPinned = clearKeepPinned && pinnedCount > 0;
    const deleteFiles = clearDeleteFiles;
    const snapshot = history;
    const toRemove = history.filter((item) => !(keepPinned && item.pinned)).map((item) => item.id);
    const idsSet = new Set(toRemove);
    setClearing(true);
    setClearConfirmOpen(false);
    setClearDeleteFiles(false);
    ++historySeq.current;
    setHistory((prev) => prev.filter((item) => !idsSet.has(item.id)));
    try {
      const removedIds = await api.clearScreenshotHistory(deleteFiles, undefined, keepPinned);
      invalidateScreenshotThumbnails(removedIds);
      onNotify(
        "info",
        deleteFiles
          ? keepPinned
            ? "Cleared unpinned history and deleted files"
            : "Cleared history and deleted saved files"
          : keepPinned
            ? "Cleared unpinned screenshot history"
            : "Cleared screenshot history",
      );
    } catch (err) {
      setHistory(snapshot);
      onNotify("error", String(err));
      void refreshHistory();
    } finally {
      setClearing(false);
    }
  }, [clearDeleteFiles, clearKeepPinned, history, onNotify, pinnedCount, refreshHistory]);

  const captureBusy = Boolean(capturingMode);

  const isDefaultHotkeys = useMemo(
    () =>
      SCREENSHOT_HOTKEY_META.every((meta) => {
        const current = config.hotkeys[meta.key];
        const def = meta.defaultBinding;
        return (
          current.enabled === def.enabled &&
          normalizeShortcutKey(current.shortcut) === normalizeShortcutKey(def.shortcut)
        );
      }),
    [config.hotkeys],
  );
  const hasHotkeyError = SCREENSHOT_HOTKEY_META.some((meta) =>
    Boolean(hotkeyStatuses[meta.actionId]?.error),
  );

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

              {(missingCount > 0 || pinnedCount > 0) && (
                <div className="segmented" role="group" aria-label="Filter screenshot history">
                  <button
                    type="button"
                    aria-pressed={filter === "all"}
                    className={`segmented-btn ${filter === "all" ? "is-active" : ""}`}
                    onClick={() => setFilter("all")}
                  >
                    All
                  </button>
                  {pinnedCount > 0 && (
                    <button
                      type="button"
                      aria-pressed={filter === "pinned"}
                      className={`segmented-btn ${filter === "pinned" ? "is-active" : ""}`}
                      onClick={() => setFilter("pinned")}
                    >
                      <Star size={12} /> Pinned ({pinnedCount})
                    </button>
                  )}
                  {missingCount > 0 && (
                    <button
                      type="button"
                      aria-pressed={filter === "missing"}
                      className={`segmented-btn ${filter === "missing" ? "is-active" : ""}`}
                      onClick={() => setFilter("missing")}
                    >
                      Missing ({missingCount})
                    </button>
                  )}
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

              {history.length > 0 && (
                <button
                  type="button"
                  className={`aui-btn aui-btn-sm ${selectMode ? "aui-btn-primary" : ""}`}
                  aria-pressed={selectMode}
                  onClick={() => {
                    setSelectMode((v) => !v);
                    setSelectedIds(new Set());
                    setLastSelectedId(null);
                    setBatchDeleteFiles(false);
                  }}
                >
                  <CheckSquare size={13} /> {selectMode ? "Done" : "Select"}
                </button>
              )}

              {history.length > 0 && !clearConfirmOpen && !selectMode && (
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

            {selectMode && (
              <div className="aui-card ss-batch-bar" role="region" aria-label="Batch selection actions">
                <span className="ss-batch-count">
                  {selectedIds.size} selected
                </span>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={batchBusy || filteredIds.length === 0}
                  onClick={() =>
                    setSelectedIds((prev) =>
                      filteredIds.length > 0 && filteredIds.every((id) => prev.has(id))
                        ? new Set()
                        : new Set(filteredIds),
                    )
                  }
                >
                  {filteredIds.length > 0 && filteredIds.every((id) => selectedIds.has(id))
                    ? "Deselect all"
                    : "Select all"}
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={batchBusy || selectedIds.size === 0}
                  onClick={() => void handleBatchPin(true)}
                >
                  <Star size={12} /> Favorite
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={batchBusy || selectedIds.size === 0}
                  onClick={() => void handleBatchPin(false)}
                >
                  Unfavorite
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={batchBusy || selectedIds.size === 0}
                  onClick={handleBatchCopyPaths}
                >
                  <Link size={12} /> Copy paths
                </button>
                <label className="ss-check-inline">
                  <input
                    type="checkbox"
                    disabled={batchBusy}
                    checked={batchDeleteFiles}
                    onChange={(e) => setBatchDeleteFiles(e.target.checked)}
                  />
                  <span>Delete files</span>
                </label>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm aui-btn-danger"
                  disabled={batchBusy || selectedIds.size === 0}
                  onClick={() => void handleBatchDelete()}
                >
                  <Trash2 size={12} /> Delete selected
                </button>
              </div>
            )}

            {clearConfirmOpen && (
              <div className="aui-card ss-clear-banner">
                <span>
                  Clear {clearKeepPinned && pinnedCount > 0 ? history.length - pinnedCount : history.length}{" "}
                  screenshot history entries?
                </span>
                {pinnedCount > 0 && (
                  <label className="ss-check-inline">
                    <input
                      type="checkbox"
                      disabled={clearing}
                      checked={clearKeepPinned}
                      onChange={(e) => setClearKeepPinned(e.target.checked)}
                    />
                    <span>Keep {pinnedCount} pinned favorite{pinnedCount === 1 ? "" : "s"}</span>
                  </label>
                )}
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
                    Clear {clearKeepPinned && pinnedCount > 0 ? "unpinned" : "all"}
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
                  const isSelected = selectedIds.has(item.id);
                  const isRenaming = renamingId === item.id;
                  return (
                    <article
                      key={item.id}
                      className={`aui-card ss-card ${isMissing ? "is-missing" : ""} ${
                        isSelected ? "is-selected" : ""
                      }`}
                    >
                      <button
                        type="button"
                        className="ss-card-thumb"
                        onClick={(e) => {
                          if (selectMode) {
                            toggleSelectItem(item.id, e.shiftKey);
                          } else {
                            setPreviewId(item.id);
                          }
                        }}
                        aria-label={selectMode ? `Select ${item.fileName}` : `Preview ${item.fileName}`}
                      >
                        <ScreenshotThumbnail item={item} size={24} />
                        {selectMode ? (
                          <span
                            className={`ss-select-check ${isSelected ? "is-checked" : ""}`}
                            aria-hidden="true"
                          >
                            {isSelected ? "✓" : ""}
                          </span>
                        ) : (
                          <span className="ss-card-mode">{getScreenshotModeLabel(item.mode)}</span>
                        )}
                        {item.pinned && (
                          <span className="ss-card-star" title="Favorite screenshot">
                            <Star size={11} fill="currentColor" />
                          </span>
                        )}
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
                        {isRenaming ? (
                          <form
                            className="ss-rename-inline"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleRename(item, renameDraft);
                            }}
                          >
                            <input
                              className="aui-input ss-rename-input"
                              value={renameDraft}
                              disabled={renameBusy}
                              autoFocus
                              aria-label="Rename screenshot"
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onFocus={(e) => e.currentTarget.select()}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  e.preventDefault();
                                  setRenamingId(null);
                                }
                              }}
                              onBlur={() => {
                                if (!renameBusyRef.current) setRenamingId(null);
                              }}
                            />
                          </form>
                        ) : (
                          <strong
                            className="ss-card-name"
                            title={item.filePath ?? item.fileName}
                            onDoubleClick={() => {
                              setRenamingId(item.id);
                              setRenameDraft(stripFileExtension(item.fileName));
                            }}
                          >
                            {item.fileName}
                          </strong>
                        )}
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
                        <button
                          type="button"
                          className={`aui-icon-btn ${item.pinned ? "is-starred" : ""}`}
                          title={item.pinned ? "Remove favorite" : "Favorite"}
                          aria-label={item.pinned ? "Remove favorite" : "Favorite"}
                          aria-pressed={Boolean(item.pinned)}
                          onClick={() => handleToggleFavorite(item)}
                        >
                          <Star size={13} fill={item.pinned ? "currentColor" : "none"} />
                        </button>
                        <button
                          type="button"
                          className="aui-icon-btn"
                          title="Pin to screen"
                          aria-label="Pin to screen"
                          onClick={() => handlePinToScreen(item)}
                        >
                          <Pin size={13} />
                        </button>
                        {item.filePath && item.fileExists && (
                          <>
                            {onEditImage && (
                              <button
                                type="button"
                                className="aui-icon-btn"
                                title="Edit in Fast Image Editor"
                                aria-label="Edit image"
                                onClick={() => onEditImage(item.filePath!)}
                              >
                                <Crop size={13} />
                              </button>
                            )}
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
                          className="aui-icon-btn"
                          title="Rename screenshot"
                          aria-label="Rename screenshot"
                          onClick={() => {
                            setRenamingId(item.id);
                            setRenameDraft(stripFileExtension(item.fileName));
                          }}
                        >
                          <Pencil size={12} />
                        </button>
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
                      {selectMode && <th aria-label="Select" style={{ width: 32 }} />}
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
                      const isSelected = selectedIds.has(item.id);
                      const isRenaming = renamingId === item.id;
                      return (
                        <tr
                          key={item.id}
                          className={[
                            isMissing ? "is-missing" : "",
                            isSelected ? "is-selected" : "",
                          ]
                            .filter(Boolean)
                            .join(" ") || undefined}
                        >
                          {selectMode && (
                            <td>
                              <input
                                type="checkbox"
                                checked={isSelected}
                                aria-label={`Select ${item.fileName}`}
                                onClick={(e) => {
                                  shiftSelectRef.current = e.shiftKey;
                                }}
                                onKeyDown={(e) => {
                                  shiftSelectRef.current = e.shiftKey;
                                }}
                                onChange={() => {
                                  toggleSelectItem(item.id, shiftSelectRef.current);
                                  shiftSelectRef.current = false;
                                }}
                              />
                            </td>
                          )}
                          <td>
                            <button
                              type="button"
                              className="ss-list-thumb"
                              onClick={(e) => {
                                if (selectMode) {
                                  toggleSelectItem(item.id, e.shiftKey);
                                } else {
                                  setPreviewId(item.id);
                                }
                              }}
                              aria-label={`Preview ${item.fileName}`}
                            >
                              <ScreenshotThumbnail item={item} size={16} />
                            </button>
                          </td>
                          <td>
                            {isRenaming ? (
                              <form
                                className="ss-rename-inline"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void handleRename(item, renameDraft);
                                }}
                              >
                                <input
                                  className="aui-input ss-rename-input"
                                  value={renameDraft}
                                  disabled={renameBusy}
                                  autoFocus
                                  aria-label="Rename screenshot"
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                      e.preventDefault();
                                      setRenamingId(null);
                                    }
                                  }}
                                  onBlur={() => {
                                    if (!renameBusyRef.current) setRenamingId(null);
                                  }}
                                />
                              </form>
                            ) : (
                              <button
                                type="button"
                                className="ss-list-name-btn"
                                title={item.filePath ?? item.fileName}
                                onClick={() => setPreviewId(item.id)}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  setRenamingId(item.id);
                                  setRenameDraft(stripFileExtension(item.fileName));
                                }}
                              >
                                {item.pinned && (
                                  <Star
                                    size={11}
                                    fill="currentColor"
                                    className="ss-inline-star"
                                  />
                                )}
                                {item.fileName}
                              </button>
                            )}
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
                              <button
                                type="button"
                                className={`aui-icon-btn ${item.pinned ? "is-starred" : ""}`}
                                title={item.pinned ? "Remove favorite" : "Favorite"}
                                aria-label={item.pinned ? "Remove favorite" : "Favorite"}
                                onClick={() => handleToggleFavorite(item)}
                              >
                                <Star size={13} fill={item.pinned ? "currentColor" : "none"} />
                              </button>
                              <button
                                type="button"
                                className="aui-icon-btn"
                                title="Pin to screen"
                                aria-label="Pin to screen"
                                onClick={() => handlePinToScreen(item)}
                              >
                                <Pin size={13} />
                              </button>
                              {item.filePath && item.fileExists && (
                                <>
                                  {onEditImage && (
                                    <button
                                      type="button"
                                      className="aui-icon-btn"
                                      title="Edit image"
                                      aria-label="Edit image"
                                      onClick={() => onEditImage(item.filePath!)}
                                    >
                                      <Crop size={13} />
                                    </button>
                                  )}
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
                                className="aui-icon-btn"
                                title="Rename"
                                aria-label="Rename screenshot"
                                onClick={() => {
                                  setRenamingId(item.id);
                                  setRenameDraft(stripFileExtension(item.fileName));
                                }}
                              >
                                <Pencil size={12} />
                              </button>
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
                  <div className="settings-row-title">Show floating preview popup</div>
                  <div className="settings-row-desc">
                    Non-focus-stealing thumbnail popup with 1-click Copy, Pin, Edit, QR, and Reveal.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.showPreviewPopup}
                  onChange={(e) => void updateConfig({ showPreviewPopup: e.target.checked })}
                />
              </label>

              {config.showPreviewPopup && (
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Preview popup duration</div>
                    <div className="settings-row-desc">
                      Hovering the popup pauses the countdown automatically.
                    </div>
                  </div>
                  <select
                    className="aui-select"
                    value={config.previewPopupDurationSecs}
                    onChange={(e) =>
                      void updateConfig({ previewPopupDurationSecs: Number(e.target.value) })
                    }
                  >
                    {PREVIEW_POPUP_DURATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Auto-open in Fast Image Editor</div>
                  <div className="settings-row-desc">
                    Jump straight into cropping, redaction, framing, and annotations after capture.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.openInEditorAfterCapture}
                  onChange={(e) =>
                    void updateConfig({ openInEditorAfterCapture: e.target.checked })
                  }
                />
              </label>

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Show OS notification</div>
                  <div className="settings-row-desc">
                    Display a native notification with resolution and saved filename (used when
                    floating preview popup is off).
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

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Smart window hover-snap (Windows)</div>
                  <div className="settings-row-desc">
                    Highlight desktop windows under the cursor; single-click captures exact
                    shadow-free bounds. Hold <code>Alt</code> to suppress.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.regionWindowSnap}
                  onChange={(e) => void updateConfig({ regionWindowSnap: e.target.checked })}
                />
              </label>

              <label className="settings-row ss-toggle-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">
                    Adjust selection &amp; action bar before capture (Windows)
                  </div>
                  <div className="settings-row-desc">
                    Resize handles, arrow-key nudging, post-select annotation, and Copy / Pin / Edit
                    / QR bar after dragging. Turn off for instant release-to-capture.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.regionConfirmSelection}
                  onChange={(e) =>
                    void updateConfig({ regionConfirmSelection: e.target.checked })
                  }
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

              {effectiveFormats.includes("png") && (
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">PNG compression</div>
                    <div className="settings-row-desc">
                      {PNG_COMPRESSION_OPTIONS.find((o) => o.id === config.pngCompression)?.hint}
                    </div>
                  </div>
                  <div className="segmented" role="group" aria-label="PNG compression preset">
                    {PNG_COMPRESSION_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={config.pngCompression === opt.id}
                        className={`segmented-btn ${config.pngCompression === opt.id ? "is-active" : ""}`}
                        onClick={() =>
                          void updateConfig({ pngCompression: opt.id as PngCompression })
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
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

            <div className="aui-card ss-section-card ss-hotkeys-card">
              <div className="ss-hotkeys-head">
                <div>
                  <h2>Global hotkeys</h2>
                  <p className="ss-section-desc">Works system-wide, even when hidden.</p>
                </div>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={bindingBusy || (isDefaultHotkeys && !hasHotkeyError)}
                  title="Reset hotkeys to defaults"
                  onClick={() => void resetDefaultHotkeys()}
                >
                  <RotateCcw size={13} /> Reset
                </button>
              </div>

              <div className="ss-hotkey-list">
                {SCREENSHOT_HOTKEY_META.map((meta) => {
                  const binding = config.hotkeys[meta.key];
                  const status = hotkeyStatuses[meta.actionId];
                  const conflict = hotkeyConflicts[meta.actionId];
                  const errorMsg = conflict ?? status?.error;
                  const isRecording = recordingAction === meta.actionId;
                  const hasShortcut = binding.shortcut.trim().length > 0;
                  const canClear = hasShortcut || binding.enabled;
                  const keyParts = hasShortcut
                    ? formatAcceleratorForDisplay(binding.shortcut).split(" + ")
                    : [];
                  const label =
                    isMacOs && meta.mode === "lastRegion" ? "Reselect Region" : meta.label;
                  const description =
                    isMacOs && meta.mode === "lastRegion"
                      ? "Requires a new selection each time"
                      : meta.description;

                  return (
                    <div
                      key={meta.actionId}
                      className={`ss-hotkey-row ${!binding.enabled && !isRecording ? "is-disabled" : ""}`}
                    >
                      <div className="ss-hotkey-info">
                        <div className="ss-hotkey-title">{label}</div>
                        <div className="ss-hotkey-desc">{description}</div>
                        {errorMsg && <div className="ss-hotkey-err">{errorMsg}</div>}
                      </div>

                      <div className="ss-hotkey-controls">
                        <button
                          ref={isRecording ? activeRecorderRef : undefined}
                          type="button"
                          className={`ss-hotkey-pill ${isRecording ? "is-recording" : ""} ${
                            !hasShortcut && !isRecording ? "is-empty" : ""
                          } ${errorMsg && !isRecording ? "is-error" : ""}`}
                          disabled={bindingBusy}
                          title={
                            isRecording
                              ? "Press a key combination (Esc to cancel)"
                              : "Click to record shortcut"
                          }
                          aria-label={`${label} shortcut${
                            isRecording
                              ? ", recording"
                              : hasShortcut
                                ? `: ${formatAcceleratorForDisplay(binding.shortcut)}`
                                : ", not set"
                          }`}
                          onClick={() => setRecordingAction(isRecording ? null : meta.actionId)}
                        >
                          {isRecording ? (
                            <>
                              <span className="ss-hotkey-rec-dot" aria-hidden="true" />
                              <span>Press keys…</span>
                              <kbd className="ss-hotkey-esc">Esc</kbd>
                            </>
                          ) : hasShortcut ? (
                            keyParts.map((part, idx) => (
                              <kbd key={`${part}-${idx}`} className="ss-hotkey-kbd">
                                {part}
                              </kbd>
                            ))
                          ) : (
                            <span>Not set</span>
                          )}
                        </button>

                        <button
                          type="button"
                          className={`aui-icon-btn ss-hotkey-clear ${!canClear ? "is-hidden" : ""}`}
                          disabled={bindingBusy || !canClear}
                          tabIndex={canClear ? 0 : -1}
                          aria-hidden={!canClear}
                          title="Clear shortcut"
                          aria-label={`Clear ${label} shortcut`}
                          onClick={() => void applyHotkey(meta.actionId, false, "")}
                        >
                          <X size={13} />
                        </button>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={binding.enabled}
                          aria-label={`Enable ${label} hotkey`}
                          className={`aui-switch ${binding.enabled ? "is-on" : ""}`}
                          disabled={bindingBusy}
                          onClick={() => {
                            if (binding.enabled) {
                              void applyHotkey(meta.actionId, false, binding.shortcut);
                            } else if (hasShortcut) {
                              void applyHotkey(meta.actionId, true, binding.shortcut);
                            } else {
                              setRecordingAction(meta.actionId);
                            }
                          }}
                        />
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
            items={filteredHistory}
            activeIndex={previewIndex}
            onNavigate={(id) => setPreviewId(id)}
            onClose={() => setPreviewId(null)}
            onCopyImage={handleCopyImage}
            onCopyPath={handleCopyPath}
            onReveal={handleReveal}
            onPinToScreen={handlePinToScreen}
            onToggleFavorite={handleToggleFavorite}
            onRename={handleRename}
            onEditImage={onEditImage}
            onDelete={handleDelete}
            onNotify={onNotify}
          />
        )}
      </div>
    </div>
  );
}
