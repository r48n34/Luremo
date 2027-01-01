import "../../styles/screenshot.css";
import { localOsLabel } from "../../lib/platform";
import { listen } from "@tauri-apps/api/event";
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckSquare,
  ChevronDown,
  Copy,
  Crop,
  Crosshair,
  FileImage,
  FileText,
  FolderOpen,
  History,
  Info,
  Keyboard,
  LayoutGrid,
  Link,
  List,
  Loader2,
  Pencil,
  Pin,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Video,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { formatBytes } from "../../lib/mediaTools";
import {
  DEFAULT_SCREENSHOT_BEAUTIFY,
  FILENAME_TOKENS,
  PNG_COMPRESSION_OPTIONS,
  PREVIEW_POPUP_DURATION_OPTIONS,
  SCREENSHOT_BEAUTIFY_PRESETS,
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
  DEFAULT_SCREEN_RECORDER_SETTINGS,
  SCREEN_RECORD_DURATION_OPTIONS,
  SCREEN_RECORD_FORMAT_OPTIONS,
  SCREEN_RECORD_FPS_OPTIONS,
  formatRecordingDuration,
  getSupportedScreenRecordFormats,
  normalizeScreenRecorderPatch,
  pickFallbackScreenRecordFormat,
} from "../../lib/screenRecorder";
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
  ScreenRecordFormat,
  ScreenRecorderSettings,
  ScreenRecordingItem,
  ScreenshotCaptureResult,
  ScreenshotConfig,
  ScreenshotFormat,
  ScreenshotHistoryItem,
  ScreenshotMode,
  SubfolderPattern,
} from "../../types";
import {
  ScreenshotCardContextMenu,
  type ScreenshotCardMenuRequest,
} from "./ScreenshotCardContextMenu";
import { ScreenshotLightbox } from "./ScreenshotLightbox";

type ScreenshotTab = "history" | "recordings" | "capture" | "destinations" | "hotkeys";
type HistoryViewMode = "grid" | "list";

interface ScreenshotPageProps {
  onNotify: (kind: "info" | "success" | "error", text: string) => void;
  onEditImage?: (filePath: string) => void;
  initialPreviewId?: string | null;
  onConsumedPreviewId?: () => void;
}

const isMacOs = localOsLabel === "macOS";

const SUBFOLDER_LABELS: Record<SubfolderPattern, string> = {
  none: "Single folder (no subfolders)",
  yearMonth: "By month",
  yearSlashMonth: "By year & month",
  yearMonthDay: "By day",
};

const FILENAME_PRESETS = [
  { id: "datetime", label: "Date & time", pattern: "screenshot_%y-%mo-%d_%h-%mi-%s" },
  { id: "size", label: "Date & size", pattern: "screenshot_%y-%mo-%d_%wx%hpx" },
  { id: "compact", label: "Compact", pattern: "shot_%y%mo%d_%h%mi%s" },
  { id: "short", label: "Short ID", pattern: "screenshot_%y-%mo-%d_%rand" },
] as const;

const CAPTURE_TOOLBAR_SHORTCUTS = [
  { label: "Rectangle", keys: "R" },
  { label: "Ellipse", keys: "E" },
  { label: "Rect outline", keys: "O" },
  { label: "Circle outline", keys: "C" },
  { label: "Freehand", keys: "F" },
  { label: "Pen", keys: "P" },
  { label: "Highlighter", keys: "H" },
  { label: "Line", keys: "L" },
  { label: "Arrow", keys: "A" },
  { label: "Step number", keys: "N" },
  { label: "Pixelate mask", keys: "M" },
  { label: "Solid mask", keys: "X" },
  { label: "Undo", keys: "Ctrl+Z" },
  { label: "Clear drawings", keys: "Del" },
  { label: "Capture monitor", keys: "Enter" },
  { label: "Cancel", keys: "Esc" },
] as const;

function ToggleSettingRow({
  title,
  description,
  checked,
  onChange,
  badge,
  note,
}: {
  title: string;
  description: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  badge?: string;
  note?: ReactNode;
}) {
  const id = useId();
  const descId = `${id}-desc`;
  return (
    <div className="ss-setting-row">
      <label className="ss-setting-label" htmlFor={id}>
        <span className="ss-setting-title-row">
          <span className="ss-setting-title">{title}</span>
          {badge && <span className="ss-os-tag">{badge}</span>}
        </span>
        <span className="ss-setting-desc" id={descId}>
          {description}
        </span>
        {note && <span className="ss-setting-note">{note}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={descId}
        className={`aui-switch ${checked ? "is-on" : ""}`}
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}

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
  const [recSettings, setRecSettings] = useState<ScreenRecorderSettings>(
    DEFAULT_SCREEN_RECORDER_SETTINGS,
  );
  const [recordingHistory, setRecordings] = useState<ScreenRecordingItem[]>([]);
  const [deleting, setDeleting] = useState(new Set<string>());
  const recordings = useMemo(
    () => recordingHistory.filter((r) => !deleting.has(r.id)),
    [recordingHistory, deleting],
  );
  const recRead = useRef(0);
  const [recBusy, setRecBusy] = useState(false);
  const [recPreview, setRecPreview] = useState<{ item: ScreenRecordingItem; url: string } | null>(
    null,
  );
  const [recPreviewLoading, setRecPreviewLoading] = useState(false);
  const [recPreviewLoadingId, setRecPreviewLoadingId] = useState<string | null>(null);
  const [beautifyingId, setBeautifyingId] = useState<string | null>(null);
  const beautifyingRef = useRef(false);
  const recSettingsSeqRef = useRef(0);
  const recPreviewSeqRef = useRef(0);
  const supportedRecFormats = useMemo(() => getSupportedScreenRecordFormats(), []);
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

  // Right-click context menu on History cards/rows
  const [contextMenu, setContextMenu] = useState<ScreenshotCardMenuRequest | null>(null);
  const contextMenuSeqRef = useRef(0);
  const contextMenuOpenerRef = useRef<HTMLElement | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);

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

  const refreshRecordings = useCallback(async () => {
    try {
      const seq = ++recRead.current;
      const items = await api.getScreenRecordingsHistory();
      if (seq === recRead.current) setRecordings(items);
    } catch {
      // Ignore if unavailable during initial mount.
    }
  }, []);

  useEffect(() => {
    let active = true;
    const seq = recSettingsSeqRef.current;
    void api
      .getScreenRecorderSettings()
      .then((s) => {
        if (!active || seq !== recSettingsSeqRef.current) return;
        const safeFmt = pickFallbackScreenRecordFormat(s.format, supportedRecFormats);
        setRecSettings({ ...s, format: safeFmt });
      })
      .catch(() => undefined);
    void refreshRecordings();
    let unlistenSaved: (() => void) | undefined;
    let unlistenRecError: (() => void) | undefined;
    void listen<ScreenRecordingItem>("screen-recording-saved", (e) => {
      if (!active) return;
      void refreshRecordings();
      onNotify("success", `Recording saved: ${e.payload.fileName}`);
    }).then((fn) => {
      if (!active) return fn();
      unlistenSaved = fn;
    });
    void listen<string>("screen-recorder-error", (e) => {
      if (!active) return;
      onNotify("error", e.payload || "Screen recording failed.");
    }).then((fn) => {
      if (!active) return fn();
      unlistenRecError = fn;
    });
    return () => {
      active = false;
      unlistenSaved?.();
      unlistenRecError?.();
    };
  }, [onNotify, refreshRecordings, supportedRecFormats]);

  useEffect(() => {
    return () => {
      if (recPreview?.url) URL.revokeObjectURL(recPreview.url);
    };
  }, [recPreview]);

  useEffect(() => {
    if (!recPreview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        ++recPreviewSeqRef.current;
        setRecPreview(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [recPreview]);

  const recWrites = useRef(Promise.resolve());
  const recSettingsRef = useRef(recSettings);
  recSettingsRef.current = recSettings;
  const updateRecSettings = useCallback(
    (patch: Partial<ScreenRecorderSettings>) => {
      const seq = ++recSettingsSeqRef.current;
      const next = normalizeScreenRecorderPatch(recSettingsRef.current, patch);
      recSettingsRef.current = next;
      setRecSettings(next);
      recWrites.current = recWrites.current
        .then(() => api.saveScreenRecorderSettings(next))
        .then((saved) => {
          if (seq === recSettingsSeqRef.current) setRecSettings(saved);
        })
        .catch((err) => onNotify("error", String(err)));
    },
    [onNotify],
  );

  const handleStartRecording = useCallback(async () => {
    if (recBusy) return;
    setRecBusy(true);
    try {
      await recWrites.current;
      const fmt = pickFallbackScreenRecordFormat(recSettings.format, supportedRecFormats);
      await api.startScreenRecording(fmt, recSettings.fps, false);
    } catch (err) {
      onNotify("error", String(err));
    } finally {
      setRecBusy(false);
    }
  }, [onNotify, recBusy, recSettings.format, recSettings.fps, supportedRecFormats]);

  const handlePreviewRecording = useCallback(
    async (item: ScreenRecordingItem) => {
      if (!item.fileExists) {
        onNotify("error", "Recording file no longer exists on disk.");
        return;
      }
      const seq = ++recPreviewSeqRef.current;
      setRecPreviewLoading(true);
      setRecPreviewLoadingId(item.id);
      try {
        const bytes = await api.readScreenRecordingBytes(item.id);
        const mime =
          item.format === "mp4" ? "video/mp4" : item.format === "webm" ? "video/webm" : "image/gif";
        const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        if (seq !== recPreviewSeqRef.current) {
          URL.revokeObjectURL(url);
          return;
        }
        setRecPreview((prev) => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          return { item, url };
        });
      } catch (err) {
        if (seq === recPreviewSeqRef.current) onNotify("error", String(err));
      } finally {
        if (seq === recPreviewSeqRef.current) {
          setRecPreviewLoading(false);
          setRecPreviewLoadingId(null);
        }
      }
    },
    [onNotify],
  );

  const handleDeleteRecording = useCallback(
    async (item: ScreenRecordingItem, deleteFile: boolean) => {
      if (recPreview?.item.id === item.id || recPreviewLoadingId === item.id) {
        ++recPreviewSeqRef.current;
        setRecPreview(null);
        setRecPreviewLoading(false);
        setRecPreviewLoadingId(null);
      }
      try {
        setDeleting((prev) => new Set(prev).add(item.id));
        await api.deleteScreenRecording(item.id, deleteFile);
        setRecordings((prev) => prev.filter((r) => r.id !== item.id));
        // A save event may have started a read before this deletion was committed.
        void refreshRecordings();
        onNotify("info", deleteFile ? "Recording deleted." : "Removed from history.");
      } catch (err) {
        onNotify("error", String(err));
      } finally {
        setDeleting((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }
    },
    [onNotify, recPreview, recPreviewLoadingId, refreshRecordings],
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
      setContextMenu(null);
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
  const contextMenuItem = useMemo(
    () =>
      contextMenu ? (filteredHistory.find((item) => item.id === contextMenu.itemId) ?? null) : null,
    [contextMenu, filteredHistory],
  );
  useEffect(() => {
    if (contextMenu && !contextMenuItem) {
      setContextMenu(null);
    }
  }, [contextMenu, contextMenuItem]);
  const openCardContextMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>, item: ScreenshotHistoryItem) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      e.stopPropagation();
      const viaKeyboard = e.button === 0 && e.clientX === 0 && e.clientY === 0;
      const rect = viaKeyboard ? e.currentTarget.getBoundingClientRect() : null;
      contextMenuOpenerRef.current = e.currentTarget;
      setContextMenu({
        itemId: item.id,
        x: rect ? rect.left + 12 : e.clientX,
        y: rect ? rect.top + 12 : e.clientY,
        viaKeyboard,
        seq: ++contextMenuSeqRef.current,
      });
    },
    [],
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

  const handleCopyBeautified = useCallback(
    (item: ScreenshotHistoryItem) => {
      if (beautifyingRef.current) return;
      beautifyingRef.current = true;
      setBeautifyingId(item.id);
      void api
        .copyScreenshotBeautified(item.id)
        .then(() => onNotify("success", "Beautified image copied to clipboard."))
        .catch((err) => onNotify("error", String(err)))
        .finally(() => {
          beautifyingRef.current = false;
          setBeautifyingId(null);
        });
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
      void api.revealScreenshotInOs(item.id, format).catch((err) => onNotify("error", String(err)));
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
      const prevPinned = new Map(
        history.filter((x) => idSet.has(x.id)).map((x) => [x.id, x.pinned]),
      );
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
        onNotify("success", `Copied ${paths.length} file path${paths.length === 1 ? "" : "s"}`),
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
            <div className="ss-rec-controls">
              <button
                type="button"
                className="aui-btn ss-cap-btn"
                disabled={captureBusy || recBusy}
                title="Select a region and record video (MP4, WebM, or GIF)"
                onClick={() => void handleStartRecording()}
              >
                {recBusy ? (
                  <Loader2 size={15} className="spin" aria-hidden="true" />
                ) : (
                  <Video size={15} />
                )}
                <span>{recBusy ? "Selecting…" : "Record Region"}</span>
              </button>
              <select
                className="ss-rec-select"
                value={recSettings.format}
                aria-label="Recording format"
                onChange={(e) =>
                  updateRecSettings({ format: e.target.value as ScreenRecordFormat })
                }
              >
                {SCREEN_RECORD_FORMAT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id} disabled={!supportedRecFormats[opt.id]}>
                    {opt.label}
                    {!supportedRecFormats[opt.id] ? " (N/A)" : ""}
                  </option>
                ))}
              </select>
              <select
                className="ss-rec-select"
                value={recSettings.fps}
                aria-label="Recording FPS"
                onChange={(e) => updateRecSettings({ fps: Number(e.target.value) })}
              >
                {SCREEN_RECORD_FPS_OPTIONS.filter(
                  (fps) => recSettings.format !== "gif" || fps <= 20,
                ).map((fps) => (
                  <option key={fps} value={fps}>
                    {fps} fps
                  </option>
                ))}
              </select>
            </div>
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
            aria-selected={tab === "recordings"}
            className={`ss-tab ${tab === "recordings" ? "is-active" : ""}`}
            onClick={() => {
              setTab("recordings");
              void refreshRecordings();
            }}
          >
            <Video size={14} /> Recordings
            {recordings.length > 0 && <span className="ss-tab-count">{recordings.length}</span>}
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
              <div
                className="aui-card ss-batch-bar"
                role="region"
                aria-label="Batch selection actions"
              >
                <span className="ss-batch-count">{selectedIds.size} selected</span>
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
                  Clear{" "}
                  {clearKeepPinned && pinnedCount > 0
                    ? history.length - pinnedCount
                    : history.length}{" "}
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
                    <span>
                      Keep {pinnedCount} pinned favorite{pinnedCount === 1 ? "" : "s"}
                    </span>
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
                  const isContextTarget = contextMenuItem?.id === item.id;
                  return (
                    <article
                      key={item.id}
                      className={`aui-card ss-card ${isMissing ? "is-missing" : ""} ${
                        isSelected ? "is-selected" : ""
                      } ${isContextTarget ? "is-context-target" : ""}`}
                      onContextMenu={(e) => openCardContextMenu(e, item)}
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
                        aria-label={
                          selectMode ? `Select ${item.fileName}` : `Preview ${item.fileName}`
                        }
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
                              title="Copy beautified"
                              aria-label="Copy beautified"
                              disabled={beautifyingId === item.id}
                              onClick={() => handleCopyBeautified(item)}
                            >
                              {beautifyingId === item.id ? (
                                <Loader2 size={13} className="spin" aria-hidden="true" />
                              ) : (
                                <Sparkles size={13} />
                              )}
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
                      const isContextTarget = contextMenuItem?.id === item.id;
                      return (
                        <tr
                          key={item.id}
                          className={
                            [
                              isMissing ? "is-missing" : "",
                              isSelected ? "is-selected" : "",
                              isContextTarget ? "is-context-target" : "",
                            ]
                              .filter(Boolean)
                              .join(" ") || undefined
                          }
                          onContextMenu={(e) => openCardContextMenu(e, item)}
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
                                  <Star size={11} fill="currentColor" className="ss-inline-star" />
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
                                    title="Copy beautified"
                                    aria-label="Copy beautified"
                                    disabled={beautifyingId === item.id}
                                    onClick={() => handleCopyBeautified(item)}
                                  >
                                    {beautifyingId === item.id ? (
                                      <Loader2 size={13} className="spin" aria-hidden="true" />
                                    ) : (
                                      <Sparkles size={13} />
                                    )}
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
            className="ss-panel ss-settings-stack"
            role="tabpanel"
            aria-label="Capture and after capture settings"
          >
            {/* Live plain-English summary of what happens after a capture */}
            <div className="ss-flow-summary" aria-label="Current after capture workflow">
              <span className="ss-flow-label">After capture</span>
              {!config.copyImageToClipboard &&
              !config.saveToFile &&
              !config.copyFilePathToClipboard &&
              !config.showPreviewPopup &&
              !config.openInEditorAfterCapture &&
              !config.showNotification ? (
                <span className="ss-flow-chip is-warn">History thumbnail only</span>
              ) : (
                <div className="ss-flow-steps">
                  {config.copyImageToClipboard && (
                    <span className="ss-flow-chip is-active">Copy image</span>
                  )}
                  {config.saveToFile && (
                    <span className="ss-flow-chip is-active">
                      Save {formatExt(config.format).toUpperCase()}
                    </span>
                  )}
                  {config.copyFilePathToClipboard && !config.copyImageToClipboard && (
                    <span className="ss-flow-chip is-active">Copy path</span>
                  )}
                  {config.showPreviewPopup && (
                    <span className="ss-flow-chip is-active">Preview popup</span>
                  )}
                  {config.openInEditorAfterCapture && (
                    <span className="ss-flow-chip is-active">Open editor</span>
                  )}
                  {config.showNotification && !config.showPreviewPopup && (
                    <span className="ss-flow-chip is-active">Notification</span>
                  )}
                  {!config.copyImageToClipboard && !config.saveToFile && (
                    <>
                      <ArrowRight size={12} className="ss-flow-sep" aria-hidden="true" />
                      <span className="ss-flow-chip is-warn">Not saved or copied</span>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="aui-card ss-settings-card">
              <div className="ss-card-head">
                <span className="ss-card-icon" aria-hidden="true">
                  <Zap size={15} />
                </span>
                <div>
                  <h2>After you take a screenshot</h2>
                  <p>Choose what happens automatically once you finish selecting.</p>
                </div>
              </div>

              <div className="ss-subgroup">
                <h3 className="ss-subgroup-title">Save &amp; copy</h3>
                <div className="ss-setting-list">
                  <ToggleSettingRow
                    title="Copy image to clipboard"
                    description="Paste right away into chats, docs, or design tools."
                    checked={config.copyImageToClipboard}
                    onChange={(checked) => void updateConfig({ copyImageToClipboard: checked })}
                  />

                  <ToggleSettingRow
                    title="Save image to disk"
                    description="Keep a copy in your chosen folder and image format."
                    checked={config.saveToFile}
                    onChange={(checked) => void updateConfig({ saveToFile: checked })}
                  />

                  {!config.saveToFile && !config.copyImageToClipboard && (
                    <div className="ss-callout is-warn" role="alert">
                      <AlertTriangle size={14} aria-hidden="true" />
                      <span>
                        Neither <b>Copy image</b> nor <b>Save image</b> is turned on. Screenshots
                        will only keep a thumbnail in History.
                      </span>
                    </div>
                  )}

                  <ToggleSettingRow
                    title="Copy file path"
                    description="Useful for pasting saved locations into terminals or scripts."
                    checked={config.copyFilePathToClipboard}
                    onChange={(checked) => void updateConfig({ copyFilePathToClipboard: checked })}
                    note={
                      config.copyImageToClipboard && config.copyFilePathToClipboard
                        ? "Image copy takes priority on the clipboard when both are enabled."
                        : undefined
                    }
                  />
                </div>
              </div>

              <div className="ss-subgroup">
                <h3 className="ss-subgroup-title">Preview &amp; alerts</h3>
                <div className="ss-setting-list">
                  <ToggleSettingRow
                    title="Show preview popup"
                    description="A small floating card with quick Copy, Pin, Edit, QR, and Reveal actions."
                    checked={config.showPreviewPopup}
                    onChange={(checked) => void updateConfig({ showPreviewPopup: checked })}
                  />

                  {config.showPreviewPopup && (
                    <div className="ss-setting-row ss-nested-row">
                      <label className="ss-setting-label" htmlFor="ss-popup-duration">
                        <span className="ss-setting-title">Popup duration</span>
                        <span className="ss-setting-desc">
                          Pauses automatically while your cursor hovers over it.
                        </span>
                      </label>
                      <select
                        id="ss-popup-duration"
                        className="ss-select"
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

                  <ToggleSettingRow
                    title="Open in Fast Image Editor"
                    description="Jump straight into cropping, redaction, framing, and annotations."
                    checked={config.openInEditorAfterCapture}
                    onChange={(checked) => void updateConfig({ openInEditorAfterCapture: checked })}
                  />

                  <ToggleSettingRow
                    title="Show system notification"
                    description="Native OS alert showing resolution and saved filename."
                    checked={config.showNotification}
                    onChange={(checked) => void updateConfig({ showNotification: checked })}
                    note={
                      config.showPreviewPopup && config.showNotification
                        ? "Used only when the preview popup is turned off."
                        : undefined
                    }
                  />
                </div>
              </div>

              <div className="ss-subgroup">
                <h3 className="ss-subgroup-title">Window behavior</h3>
                <div className="ss-setting-list">
                  <ToggleSettingRow
                    title="Hide Luremo while capturing"
                    description="Minimizes this window briefly so it never gets in your screenshot."
                    checked={config.hideMainWindow}
                    onChange={(checked) => void updateConfig({ hideMainWindow: checked })}
                  />
                </div>
              </div>
            </div>

            <div className="aui-card ss-settings-card">
              <div className="ss-card-head">
                <span className="ss-card-icon" aria-hidden="true">
                  <Crosshair size={15} />
                </span>
                <div>
                  <h2>During capture</h2>
                  <p>Set timing, cursor visibility, and how the selection overlay looks.</p>
                </div>
              </div>

              <div className="ss-subgroup">
                <h3 className="ss-subgroup-title">Timing &amp; cursor</h3>
                <div className="ss-setting-list">
                  <div className="ss-setting-row">
                    <label className="ss-setting-label" htmlFor="ss-default-delay">
                      <span className="ss-setting-title">Default delay</span>
                      <span className="ss-setting-desc">
                        Wait before capturing, including when triggered by a hotkey.
                      </span>
                    </label>
                    <select
                      id="ss-default-delay"
                      className="ss-select"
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

                  <ToggleSettingRow
                    title="Include mouse cursor"
                    description="Show the pointer on top of captured screenshots."
                    checked={config.includeCursor}
                    onChange={(checked) => void updateConfig({ includeCursor: checked })}
                  />
                </div>
              </div>

              <div className="ss-subgroup">
                <h3 className="ss-subgroup-title">Selection guides</h3>
                <div className="ss-setting-list">
                  <ToggleSettingRow
                    title="Crosshair guides"
                    description="Show thin horizontal and vertical lines to align your selection."
                    checked={config.regionShowCrosshair}
                    onChange={(checked) => void updateConfig({ regionShowCrosshair: checked })}
                  />

                  <ToggleSettingRow
                    title="Pixel magnifier"
                    description="Display a 4× zoom loupe with pixel coordinates next to the cursor."
                    checked={config.regionShowMagnifier}
                    onChange={(checked) => void updateConfig({ regionShowMagnifier: checked })}
                  />

                  <ToggleSettingRow
                    title="Dim unselected area"
                    description="Softly shade the screen outside your selection for clearer edges."
                    checked={config.regionDimBackground}
                    onChange={(checked) => void updateConfig({ regionDimBackground: checked })}
                  />
                </div>
              </div>

              <div className="ss-subgroup">
                <h3 className="ss-subgroup-title">Smart helpers</h3>
                <div className="ss-setting-list">
                  <ToggleSettingRow
                    title="Snap to windows"
                    badge="Windows"
                    description={
                      <>
                        Hover a window and single-click to capture it cleanly. Hold{" "}
                        <kbd className="ss-inline-kbd">Alt</kbd> to drag freely.
                      </>
                    }
                    checked={config.regionWindowSnap}
                    onChange={(checked) => void updateConfig({ regionWindowSnap: checked })}
                  />

                  <ToggleSettingRow
                    title="Review & annotate before saving"
                    badge="Windows"
                    description="Resize handles, arrow-key nudging, drawings, and quick actions after dragging. Turn off for instant capture on mouse release."
                    checked={config.regionConfirmSelection}
                    onChange={(checked) => void updateConfig({ regionConfirmSelection: checked })}
                  />
                </div>

                <details className="ss-disclosure">
                  <summary className="ss-disclosure-trigger">
                    <span className="ss-disclosure-title">
                      Annotation toolbar shortcuts
                      <span className="ss-os-tag">Windows</span>
                    </span>
                    <ChevronDown size={14} className="ss-disclosure-chevron" aria-hidden="true" />
                  </summary>
                  <div className="ss-shortcut-grid">
                    {CAPTURE_TOOLBAR_SHORTCUTS.map((sc) => (
                      <div key={sc.label} className="ss-shortcut-item">
                        <span>{sc.label}</span>
                        <kbd className="ss-inline-kbd">{sc.keys}</kbd>
                      </div>
                    ))}
                  </div>
                </details>
              </div>
            </div>

            <div className="aui-card ss-settings-card">
              <div className="ss-card-head">
                <div className="ss-card-title-group">
                  <h2>
                    <Sparkles size={15} aria-hidden="true" /> Beautify preset (One-click copy)
                  </h2>
                  <p>
                    Frame any screenshot with a gradient backdrop, rounded corners, and a soft
                    shadow from the toast, history, lightbox, or pinned window.
                  </p>
                </div>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  title="Reset beautify preset to defaults"
                  onClick={() =>
                    void updateConfig({ beautify: { ...DEFAULT_SCREENSHOT_BEAUTIFY } })
                  }
                >
                  <RotateCcw size={12} aria-hidden="true" /> Reset
                </button>
              </div>

              <div className="ss-beautify-grid">
                <div className="ss-beautify-controls">
                  <div className="ss-beautify-row">
                    <span className="ss-beautify-label">Backdrop preset</span>
                    <div className="ss-beautify-swatches" role="group" aria-label="Beautify preset">
                      {SCREENSHOT_BEAUTIFY_PRESETS.map((preset) => {
                        const active = config.beautify.presetId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className={`ss-beautify-swatch ${active ? "is-active" : ""}`}
                            title={preset.label}
                            aria-label={`${preset.label} preset`}
                            aria-pressed={active}
                            style={{
                              background: `linear-gradient(135deg, ${preset.background}, ${preset.gradientEnd})`,
                            }}
                            onClick={() =>
                              void updateConfig({
                                beautify: {
                                  ...config.beautify,
                                  presetId: preset.id,
                                  background: preset.background,
                                  gradientEnd: preset.gradientEnd,
                                },
                              })
                            }
                          >
                            <span>{preset.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="ss-beautify-colors">
                    <label className="ss-beautify-color-field">
                      <span>Start</span>
                      <input
                        type="color"
                        value={config.beautify.background}
                        aria-label="Gradient start color"
                        onChange={(e) =>
                          void updateConfig(
                            {
                              beautify: {
                                ...config.beautify,
                                presetId: "custom",
                                background: e.target.value,
                              },
                            },
                            150,
                          )
                        }
                      />
                    </label>
                    <label className="ss-beautify-color-field">
                      <span>End</span>
                      <input
                        type="color"
                        value={config.beautify.gradientEnd ?? config.beautify.background}
                        aria-label="Gradient end color"
                        onChange={(e) =>
                          void updateConfig(
                            {
                              beautify: {
                                ...config.beautify,
                                presetId: "custom",
                                gradientEnd: e.target.value,
                              },
                            },
                            150,
                          )
                        }
                      />
                    </label>
                  </div>

                  <label className="ss-beautify-slider">
                    <span className="ss-beautify-slider-head">
                      <span>Padding</span>
                      <strong>{config.beautify.padding} px</strong>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={160}
                      step={4}
                      value={config.beautify.padding}
                      aria-label="Beautify padding"
                      onChange={(e) =>
                        void updateConfig(
                          {
                            beautify: {
                              ...config.beautify,
                              padding: Number(e.target.value),
                            },
                          },
                          150,
                        )
                      }
                    />
                  </label>

                  <label className="ss-beautify-slider">
                    <span className="ss-beautify-slider-head">
                      <span>Corner radius</span>
                      <strong>{config.beautify.radius} px</strong>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={48}
                      step={2}
                      value={config.beautify.radius}
                      aria-label="Beautify corner radius"
                      onChange={(e) =>
                        void updateConfig(
                          {
                            beautify: {
                              ...config.beautify,
                              radius: Number(e.target.value),
                            },
                          },
                          150,
                        )
                      }
                    />
                  </label>

                  <ToggleSettingRow
                    title="Drop shadow"
                    description="Add a soft ambient shadow beneath the framed screenshot."
                    checked={config.beautify.shadow}
                    onChange={(checked) =>
                      void updateConfig({
                        beautify: { ...config.beautify, shadow: checked },
                      })
                    }
                  />
                </div>

                <div className="ss-beautify-preview-wrap" aria-label="Beautify live preview">
                  <div
                    className="ss-beautify-preview-bg"
                    style={{
                      padding: `${Math.round(config.beautify.padding * 0.35)}px`,
                      background: `linear-gradient(135deg, ${config.beautify.background}, ${config.beautify.gradientEnd ?? config.beautify.background})`,
                    }}
                  >
                    <div
                      className="ss-beautify-preview-shot"
                      style={{
                        borderRadius: `${Math.round(config.beautify.radius * 0.65)}px`,
                        boxShadow: config.beautify.shadow
                          ? "0 12px 28px rgba(0, 0, 0, 0.38)"
                          : "none",
                      }}
                    >
                      <div className="ss-beautify-mock-bar">
                        <span />
                        <span />
                        <span />
                      </div>
                      <div className="ss-beautify-mock-lines">
                        <div className="is-short" />
                        <div />
                        <div className="is-mid" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="aui-card ss-settings-card">
              <div className="ss-card-head">
                <div className="ss-card-title-group">
                  <h2>
                    <Video size={15} aria-hidden="true" /> Screen recorder (No audio v1)
                  </h2>
                  <p>
                    Record any screen region locally as MP4, WebM, or GIF with zero FFmpeg required.
                  </p>
                </div>
              </div>

              <div className="ss-settings-rows">
                <div className="ss-setting-row">
                  <div className="ss-setting-label">
                    <span className="ss-setting-title">Default format</span>
                    <span className="ss-setting-desc">
                      MP4/WebM use your WebView media encoder; GIF uses the built-in Rust encoder.
                    </span>
                  </div>
                  <select
                    className="aui-select"
                    value={recSettings.format}
                    onChange={(e) =>
                      updateRecSettings({ format: e.target.value as ScreenRecordFormat })
                    }
                  >
                    {SCREEN_RECORD_FORMAT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id} disabled={!supportedRecFormats[opt.id]}>
                        {opt.label}
                        {!supportedRecFormats[opt.id] ? " (Unavailable)" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="ss-setting-row">
                  <div className="ss-setting-label">
                    <span className="ss-setting-title">Max recording duration</span>
                    <span className="ss-setting-desc">
                      Automatically stops and saves if this limit is reached.
                    </span>
                  </div>
                  <select
                    className="aui-select"
                    value={recSettings.maxDurationSecs}
                    onChange={(e) => updateRecSettings({ maxDurationSecs: Number(e.target.value) })}
                  >
                    {SCREEN_RECORD_DURATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <ToggleSettingRow
                  title="Include mouse cursor"
                  description="Show the pointer inside recorded video clips and GIFs."
                  checked={recSettings.includeCursor}
                  onChange={(checked) => updateRecSettings({ includeCursor: checked })}
                />
              </div>
            </div>
          </section>
        )}

        {/* ===================== RECORDINGS TAB ===================== */}
        {tab === "recordings" && (
          <section className="ss-panel" role="tabpanel" aria-label="Recorded screen clips">
            {recordings.length === 0 ? (
              <div className="aui-card ss-empty">
                <Video size={26} strokeWidth={1.5} />
                <h3>No recordings yet</h3>
                <p>
                  Click <strong>Record Region</strong> above (or press{" "}
                  <kbd className="ss-inline-kbd">Ctrl+Alt+R</kbd>) to capture a quick MP4, WebM, or
                  GIF clip.
                </p>
              </div>
            ) : (
              <div className="ss-rec-grid">
                {recordings.map((rec) => (
                  <div className="ss-rec-card" key={rec.id}>
                    <div className="ss-rec-card-head">
                      <span className="ss-rec-card-title" title={rec.fileName}>
                        {rec.fileName}
                      </span>
                      <span className="ss-fmt-badge">{rec.format.toUpperCase()}</span>
                    </div>
                    <div className="ss-rec-meta">
                      <span>
                        {rec.width}×{rec.height}
                      </span>
                      <span>·</span>
                      <span>{rec.fps} fps</span>
                      <span>·</span>
                      <span>{formatRecordingDuration(rec.durationMs)}</span>
                      <span>·</span>
                      <span>{formatBytes(rec.sizeBytes)}</span>
                    </div>
                    <div className="ss-rec-meta">
                      <span>{formatScreenshotTimestamp(rec.createdAt)}</span>
                      {!rec.fileExists && <span className="ss-missing-badge">File missing</span>}
                    </div>
                    <div className="ss-rec-actions">
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm aui-btn-primary"
                        disabled={!rec.fileExists || recPreviewLoading}
                        onClick={() => void handlePreviewRecording(rec)}
                      >
                        {recPreviewLoadingId === rec.id ? (
                          <>
                            <Loader2 size={12} className="spin" aria-hidden="true" /> Loading…
                          </>
                        ) : (
                          "Preview"
                        )}
                      </button>
                      <button
                        type="button"
                        className="aui-icon-btn"
                        title="Copy file path"
                        aria-label="Copy recording path"
                        onClick={() =>
                          void api
                            .copyScreenRecordingPath(rec.id)
                            .then(() => onNotify("success", "Recording path copied."))
                            .catch((e) => onNotify("error", String(e)))
                        }
                      >
                        <Link size={13} />
                      </button>
                      <button
                        type="button"
                        className="aui-icon-btn"
                        title="Reveal in folder"
                        aria-label="Reveal recording in folder"
                        onClick={() =>
                          void api
                            .revealScreenRecordingInOs(rec.id)
                            .catch((e) => onNotify("error", String(e)))
                        }
                      >
                        <FolderOpen size={13} />
                      </button>
                      <button
                        type="button"
                        className="aui-icon-btn"
                        title="Delete recording"
                        aria-label="Delete recording"
                        onClick={() => void handleDeleteRecording(rec, true)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ===================== DESTINATIONS & NAMING TAB ===================== */}
        {tab === "destinations" && (
          <section
            className="ss-panel ss-settings-stack"
            role="tabpanel"
            aria-label="Destination and naming settings"
          >
            <div className="aui-card ss-settings-card">
              <div className="ss-card-head">
                <span className="ss-card-icon" aria-hidden="true">
                  <FolderOpen size={15} />
                </span>
                <div>
                  <h2>Save location</h2>
                  <p>Stored locally on this device — folder paths are never synced to GitHub.</p>
                </div>
              </div>

              <div className="ss-folder-box">
                <div className="ss-folder-meta">
                  <div className="ss-folder-label-row">
                    <span className="ss-folder-caption">Destination folder</span>
                    <span className={`ss-status-tag ${config.saveDir ? "is-custom" : ""}`}>
                      {config.saveDir ? "Custom" : "Default"}
                    </span>
                  </div>
                  <code className="ss-folder-path" title={effectiveSaveDir}>
                    {effectiveSaveDir || "Loading…"}
                  </code>
                </div>
                <div className="ss-folder-actions">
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
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <div className="ss-setting-list">
                <div className="ss-setting-row">
                  <label className="ss-setting-label" htmlFor="ss-subfolder-pattern">
                    <span className="ss-setting-title">Organize into subfolders</span>
                    <span className="ss-setting-desc">
                      Automatically sort screenshots into folders by date.
                    </span>
                  </label>
                  <select
                    id="ss-subfolder-pattern"
                    className="ss-select"
                    value={config.subfolderPattern}
                    onChange={(e) =>
                      void updateConfig({ subfolderPattern: e.target.value as SubfolderPattern })
                    }
                  >
                    {SUBFOLDER_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {SUBFOLDER_LABELS[opt.id]}
                        {opt.example ? ` (${opt.example})` : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="ss-setting-row">
                  <label className="ss-setting-label" htmlFor="ss-duplicate-action">
                    <span className="ss-setting-title">If a filename already exists</span>
                    <span className="ss-setting-desc">
                      Avoid losing older shots by numbering duplicates like <code>_1</code>,{" "}
                      <code>_2</code>.
                    </span>
                  </label>
                  <select
                    id="ss-duplicate-action"
                    className="ss-select"
                    value={config.duplicateAction}
                    onChange={(e) =>
                      void updateConfig({ duplicateAction: e.target.value as DuplicateAction })
                    }
                  >
                    <option value="appendNumber">Keep both (add number)</option>
                    <option value="overwrite">Replace existing file</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="aui-card ss-settings-card">
              <div className="ss-card-head">
                <span className="ss-card-icon" aria-hidden="true">
                  <FileText size={15} />
                </span>
                <div>
                  <h2>File naming</h2>
                  <p>Pick a ready-made style or customize the filename pattern below.</p>
                </div>
              </div>

              <div className="ss-naming-body">
                <div className="ss-presets-row" role="group" aria-label="Filename presets">
                  <span className="ss-presets-label">Quick styles</span>
                  <div className="ss-presets-list">
                    {FILENAME_PRESETS.map((preset) => {
                      const active = config.filenamePattern === preset.pattern;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={active}
                          className={`ss-preset-pill ${active ? "is-active" : ""}`}
                          onClick={() => void updateConfig({ filenamePattern: preset.pattern })}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="ss-field">
                  <label htmlFor="ss-filename-pattern">Filename template</label>
                  <input
                    id="ss-filename-pattern"
                    className="aui-input ss-mono-input"
                    value={config.filenamePattern}
                    onChange={(e) => updateConfig({ filenamePattern: e.target.value }, 250)}
                    placeholder="screenshot_%y-%mo-%d_%h-%mi-%s"
                  />
                </div>

                <div className="ss-preview-box" aria-live="polite">
                  <span className="ss-preview-label">
                    {filenamePreviews.length > 1 ? "Output previews" : "Output preview"}
                  </span>
                  <div className="ss-preview-list">
                    {filenamePreviews.map((p) => (
                      <code
                        key={p}
                        className="ss-preview-line"
                        title={`${folderTail(effectiveSaveDir)}/${p}`}
                      >
                        <span className="ss-preview-dir">{folderTail(effectiveSaveDir)}/</span>
                        {p}
                      </code>
                    ))}
                  </div>
                </div>

                <details className="ss-disclosure">
                  <summary className="ss-disclosure-trigger">
                    <span className="ss-disclosure-title">
                      Insert placeholders
                      <span className="ss-disclosure-hint">Date, time, dimensions, or ID</span>
                    </span>
                    <ChevronDown size={14} className="ss-disclosure-chevron" aria-hidden="true" />
                  </summary>
                  <div className="ss-tokens">
                    {FILENAME_TOKENS.map((t) => (
                      <button
                        key={t.token}
                        type="button"
                        className="ss-token-chip"
                        title={`Insert ${t.label} (e.g. ${t.example})`}
                        onClick={() =>
                          void updateConfig({
                            filenamePattern: `${config.filenamePattern}${t.token}`,
                          })
                        }
                      >
                        <span className="ss-token-name">{t.label}</span>
                        <code>{t.token}</code>
                      </button>
                    ))}
                  </div>
                </details>
              </div>
            </div>

            <div className="aui-card ss-settings-card">
              <div className="ss-card-head">
                <span className="ss-card-icon" aria-hidden="true">
                  <FileImage size={15} />
                </span>
                <div>
                  <h2>Image format &amp; quality</h2>
                  <p>Choose the file type and compression level for saved screenshots.</p>
                </div>
              </div>

              <div className="ss-format-section">
                <div className="ss-format-head">
                  <span className="ss-setting-title">Primary format</span>
                  <span className="ss-setting-desc">
                    {SCREENSHOT_FORMAT_OPTIONS.find((f) => f.id === config.format)?.hint}
                  </span>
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

              <div className="ss-setting-list">
                {effectiveFormats.includes("png") && (
                  <div className="ss-setting-row">
                    <div className="ss-setting-label">
                      <span className="ss-setting-title">PNG compression</span>
                      <span className="ss-setting-desc">
                        {PNG_COMPRESSION_OPTIONS.find((o) => o.id === config.pngCompression)?.hint}
                      </span>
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
                  <div className="ss-setting-row">
                    <label className="ss-setting-label" htmlFor="ss-jpeg-quality">
                      <span className="ss-setting-title">JPEG quality</span>
                      <span className="ss-setting-desc">
                        Higher values keep UI text sharp but create larger files.
                      </span>
                    </label>
                    <div className="ss-range-wrap">
                      <input
                        id="ss-jpeg-quality"
                        type="range"
                        className="ss-range"
                        min={10}
                        max={100}
                        step={5}
                        value={config.jpegQuality}
                        onChange={(e) =>
                          void updateConfig({ jpegQuality: Number(e.target.value) }, 150)
                        }
                      />
                      <span className="ss-range-value">{config.jpegQuality}%</span>
                    </div>
                  </div>
                )}

                <ToggleSettingRow
                  title="Also save extra formats"
                  description="Export the same capture in two or more file formats automatically."
                  checked={config.multiFormatEnabled}
                  onChange={(enabled) => {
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

                {config.multiFormatEnabled && (
                  <div className="ss-multi-formats">
                    <div className="ss-multi-formats-head">
                      <span>
                        Saving {effectiveFormats.length}{" "}
                        {effectiveFormats.length === 1 ? "format" : "formats"} per capture
                      </span>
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
                      <div className="ss-callout is-warn" role="alert">
                        <AlertTriangle size={14} aria-hidden="true" />
                        <span>
                          Pick at least one additional format above to save multiple files per
                          capture (currently only{" "}
                          <b>
                            {SCREENSHOT_FORMAT_OPTIONS.find((f) => f.id === config.format)?.label}
                          </b>
                          ).
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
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

        <ScreenshotCardContextMenu
          request={contextMenu}
          item={contextMenuItem}
          selectMode={selectMode}
          isSelected={contextMenuItem ? selectedIds.has(contextMenuItem.id) : false}
          openerRef={contextMenuOpenerRef}
          onClose={closeContextMenu}
          onPreview={(item) => setPreviewId(item.id)}
          onToggleSelect={(item) => toggleSelectItem(item.id, false)}
          onToggleFavorite={handleToggleFavorite}
          onPinToScreen={handlePinToScreen}
          onEditImage={onEditImage}
          onCopyImage={handleCopyImage}
          onCopyBeautified={handleCopyBeautified}
          onCopyPath={handleCopyPath}
          onReveal={handleReveal}
          onRename={(item) => {
            setRenamingId(item.id);
            setRenameDraft(stripFileExtension(item.fileName));
          }}
          onDelete={(item, deleteFile) => void handleDelete(item, deleteFile)}
        />

        {previewItem && (
          <ScreenshotLightbox
            item={previewItem}
            items={filteredHistory}
            activeIndex={previewIndex}
            onNavigate={(id) => setPreviewId(id)}
            onClose={() => setPreviewId(null)}
            onCopyImage={handleCopyImage}
            onCopyBeautified={handleCopyBeautified}
            beautifying={beautifyingId === previewItem.id}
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

        {recPreview && (
          <div
            className="ss-rec-preview-modal"
            role="dialog"
            aria-label="Recording preview"
            onClick={() => {
              ++recPreviewSeqRef.current;
              setRecPreview(null);
            }}
          >
            <div className="ss-rec-preview-card" onClick={(e) => e.stopPropagation()}>
              <div className="ss-rec-card-head">
                <span className="ss-rec-card-title">{recPreview.item.fileName}</span>
                <button
                  type="button"
                  className="aui-icon-btn"
                  aria-label="Close recording preview"
                  onClick={() => {
                    ++recPreviewSeqRef.current;
                    setRecPreview(null);
                  }}
                >
                  <X size={15} />
                </button>
              </div>
              <div className="ss-rec-preview-stage">
                {recPreview.item.format === "gif" ? (
                  <img src={recPreview.url} alt={recPreview.item.fileName} />
                ) : (
                  <video src={recPreview.url} controls autoPlay loop />
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
