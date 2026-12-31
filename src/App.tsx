import { onDemand } from "./lib/onDemand";
import { DialogHost } from "./components/Layout/DialogHost";
import { confirmDialog } from "./lib/dialogs";
import { AI_USAGE_ENABLED, SCHEDULED_JOBS_ENABLED } from "./lib/featureFlags";
import { latestRefresh } from "./lib/refresh";
import { useLook, nextTheme } from "./lib/appearance";
import { lazy, Suspense } from "react";
import {
  tools,
  useLocal,
  useWorkbench,
  blankPane,
  normalizeProfiles,
  isRootPinned,
  pathBaseName,
  sortProfilesPinnedFirst,
  uniquePaths,
  type Session,
} from "./lib/workbench";
import {
  getBookmarkHost,
  normalizeBookmarks,
  sortBookmarksPinnedFirst,
  type Bookmark,
} from "./lib/bookmarks";
import { useIdeEntries } from "./lib/ides";
import {
  AppWindow,
  Archive,
  FileCode2,
  Bookmark as BookmarkIcon,
  Camera,
  SquareTerminal,
  Clock3,
  Command,
  Crop,
  FilePlus2,
  FileText,
  Film,
  FolderOpen,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCw,
  Save,
  Search,
  Sparkles,
  Image as ImageIcon,
  Mic,
  Minimize2,
  Music,
  Pipette,
  QrCode,
  Send,
  Settings,
  StickyNote,
  Wrench,
} from "lucide-react";
import type { CommandItem } from "./components/CommandPalette/CommandPalette";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { evaluateQuotaAlerts, resolveHighestPercent, useAiQuotaAlertConfig } from "./lib/aiAlerts";
import { useAiLaunchers, type AiCliLauncher } from "./lib/aiLaunchers";
import { useUsageConnections } from "./lib/usageConnections";
import { dispatchNotice } from "./lib/notify";
import type { ProjectFileViewRequest } from "./components/Tools/ProjectFileViewer";
import type { PdfTab } from "./components/Tools/PdfStudioTool";
import type { UtilitiesTab, UtilityToolId } from "./components/Tools/UtilitiesPage";
import { MEDIA_TOOLS, type MediaToolId } from "./lib/mediaTools";
import { ActivityRibbon } from "./components/Layout/ActivityRibbon";
import { AppContextMenu } from "./components/Layout/AppContextMenu";
import { AppBackdrop } from "./components/Layout/AppBackdrop";
import { StatusBar } from "./components/Layout/StatusBar";
import { useAppBackdrop } from "./lib/backdrop";
import { useAppOpacity } from "./lib/opacity";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { TopBar } from "./components/Layout/TopBar";
import { setMonitorPollingEnabled } from "./lib/monitorStore";
import {
  formatUsageBadge,
  formatUsagePercent,
  getAiProviderMeta,
  MONITOR_ITEMS,
  shouldShowSidebar,
  useAiUsagePrefs,
  useMonitorBarPosition,
  useMonitorVisibility,
  useRibbonMenu,
  useTopBarConfig,
  type AiProviderId,
  type UsageMetric,
} from "./lib/preferences";
import { defaultPillConfig, normalizePillConfig } from "./lib/pill";
import { formatZoomPercent, resolveZoomAction, useAppZoom, type ZoomAction } from "./lib/zoom";
import { NoteEditor } from "./components/Notes/NoteEditor";
import { NoteTree } from "./components/Notes/NoteTree";
import { TabBar } from "./components/Notes/TabBar";
import {
  applyRemoteNoteDraft,
  applyRemoteNoteSave,
  applyRemoteNoteUpdate,
  canReloadNoteTab,
  createDraftBroadcaster,
  createNoteSaves,
  isSameNotePath,
  normalizeNotePath,
  overlayLiveDraft,
  renamedPath,
  shouldAcceptNoteRev,
} from "./lib/noteSaves";
import {
  NOTE_PINS_KEY,
  normalizeNotePins,
  toggleNotePin,
  updateNotePins,
  type NotePins,
} from "./lib/notePins";
import { readNoteTabs, resolveNoteTabRestorePlan, saveVaultNoteTabs } from "./lib/noteTabs";
import {
  buildNotePdfHtml,
  renderNotePlainText,
  suggestNoteExportFileName,
  type NoteExportFormat,
} from "./lib/notePdf";
import {
  isDesktopPreferencesRepoPath,
  resolveRestoreNoteTabs,
} from "./lib/settingsSync";
import { findNoteByTarget, reorderTabs } from "./lib/noteDrag";
import { stripNoteExtension } from "./lib/noteFormat";
import { countWords } from "./lib/markdown";
import { api } from "./lib/tauri";
import { localOsLabel } from "./lib/platform";
import { collectExitPendingItems, type ExitPendingSummary } from "./lib/exitGuard";
import type {
  AppSettings,
  ConflictItem,
  ConflictResolution,
  DesktopPreferences,
  EditorMode,
  MainView,
  NoteDraftEvent,
  NoteJumpRequest,
  NoteUpdatedEvent,
  OpenTab,
  PillConfig,
  ScreenshotCaptureResult,
  SyncReport,
  SyncStatusSummary,
  ToastMessage,
  VaultEntry,
} from "./types";

const Console = onDemand(() => import("./components/Tools/Console").then((m) => m.default));
const TerminalSidebar = onDemand(() =>
  import("./components/Tools/TerminalSidebar").then((m) => m.TerminalSidebar),
);
const ProjectGitView = onDemand(() =>
  import("./components/Tools/ProjectGitView").then((m) => m.ProjectGitView),
);
const Apps = lazy(() => import("./components/Tools/AppsPage").then((m) => ({ default: m.Apps })));
const BookmarksPage = lazy(() =>
  import("./components/Tools/BookmarksPage").then((m) => ({ default: m.BookmarksPage })),
);
const Usage = lazy(() =>
  import("./components/Tools/UsagePage").then((m) => ({ default: m.Usage })),
);
const Monitor = lazy(() =>
  import("./components/Tools/Dashboard").then((m) => ({ default: m.Monitor })),
);
const Projects = onDemand(() => import("./components/Tools/Projects").then((m) => m.Projects));
const Jobs = lazy(() => import("./components/Tools/Projects").then((m) => ({ default: m.Jobs })));
const SyncPanel = lazy(() =>
  import("./components/Sync/SyncPanel").then((m) => ({ default: m.SyncPanel })),
);
const SettingsPanel = lazy(() =>
  import("./components/Settings/SettingsPanel").then((m) => ({ default: m.SettingsPanel })),
);
const CommandPalette = lazy(() =>
  import("./components/CommandPalette/CommandPalette").then((m) => ({
    default: m.CommandPalette,
  })),
);
const ExitConfirmModal = lazy(() =>
  import("./components/Layout/ExitConfirmModal").then((m) => ({
    default: m.ExitConfirmModal,
  })),
);
const TerminalRemoveConfirmModal = lazy(() =>
  import("./components/Tools/TerminalRemoveConfirmModal").then((m) => ({
    default: m.TerminalRemoveConfirmModal,
  })),
);
const ConflictResolverModal = lazy(() =>
  import("./components/Sync/ConflictResolverModal").then((m) => ({
    default: m.ConflictResolverModal,
  })),
);
const ProjectFileViewer = lazy(() =>
  import("./components/Tools/ProjectFileViewer").then((m) => ({
    default: m.ProjectFileViewer,
  })),
);
const MediaPage = onDemand(() => import("./components/Tools/MediaPage").then((m) => m.MediaPage));
const ScreenshotPage = lazy(() =>
  import("./components/Screenshot/ScreenshotPage").then((m) => ({
    default: m.ScreenshotPage,
  })),
);
const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  editorMode: "split",
  fontSize: 15,
  vaultPath: null,
  minimizeToTray: false,
  closeBehavior: "saveAndClose",
  restoreNoteTabs: true,
  autoSyncOnStart: false,
  autoSyncIntervalSecs: 0,
  githubClientId: "",
};

function findFirstNote(entries: VaultEntry[]): VaultEntry | null {
  for (const e of entries) {
    if (!e.isDir) return e;
    const child = findFirstNote(e.children);
    if (child) return child;
  }
  return null;
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const [vaultTree, setVaultTree] = useState<VaultEntry[]>([]);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [hydratedTabsVault, setHydratedTabsVault] = useState<string | null>(null);
  const selection = useRef(0);
  const treeRead = useRef(0);
  const [searchingNotes, setSearchingNotes] = useState(false);
  const tabsRef = useRef<OpenTab[]>([]);
  const [activeNotePath, setActiveNotePath] = useState<string | null>(null);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [ribbonVisible, setRibbonVisible] = useState(true);
  const [terminalSidebarOpen, setTerminalSidebarOpen] = useState(true);
  const [terminalFocusReq, setTerminalFocusReq] = useState<{ root: string; seq: number } | null>(
    null,
  );
  const [openNewProfile, setOpenNewProfile] = useState(false);
  const consumeNewProfile = useCallback(() => setOpenNewProfile(false), []);
  const [openIdeSettings, setOpenIdeSettings] = useState(false);
  const showIdeSettings = () => {
    setFileViewReq(null);
    setMainView("settings");
    setOpenIdeSettings(true);
  };
  const consumeOpenIdeSettings = useCallback(() => setOpenIdeSettings(false), []);
  const { ides, setIdes } = useIdeEntries();
  const { launchers: aiLaunchers, setLaunchers: setAiLaunchers } = useAiLaunchers();
  const { config: aiAlertConfig, updateConfig: updateAiAlertConfig } = useAiQuotaAlertConfig();
  const [osNotifyEnabled, setOsNotifyEnabled] = useLocal<boolean>("osNotifyEnabled", true);
  const [clipboardSecretMode, setClipboardSecretMode] = useLocal<"skip" | "mask">(
    "clipboardSecretMode",
    "skip",
  );
  const [scratchpadShortcut, setScratchpadShortcut] = useLocal<string>(
    "scratchpadShortcut",
    "CmdOrCtrl+Shift+Space",
  );
  const [fileViewReq, setFileViewReq] = useState<ProjectFileViewRequest | null>(null);
  const [terminalFile, setTerminalFile] = useState<ProjectFileViewRequest | null>(null);
  const [terminalGitRoot, setTerminalGitRoot] = useState<string | null>(null);
  const [utilRoute, setUtilRoute] = useState<{ tab: UtilitiesTab; tool: UtilityToolId }>({
    tab: "transforms",
    tool: "json",
  });
  const [mediaTool, setMediaTool] = useState<MediaToolId | null>(null);
  const [editorImagePath, setEditorImagePath] = useState<string | null>(null);
  const [pendingApiUrl, setPendingApiUrl] = useState<{ url: string; seq: number } | null>(null);
  const [pendingScreenshotPreviewId, setPendingScreenshotPreviewId] = useState<string | null>(null);
  const [pdfTab, setPdfTab] = useState<PdfTab>("merge");
  const alertedQuotaKeysRef = useRef<Set<string>>(new Set());
  const usageSnapshotsRef = useRef<Partial<Record<AiProviderId, UsageMetric[]>>>({});
  const [sidebarWidth, setSidebarWidth] = useState(264);
  const [mainView, setMainView] = useState<MainView>("notes");
  useEffect(() => {
    if (
      (mainView === "usage" && !AI_USAGE_ENABLED) ||
      (mainView === "jobs" && !SCHEDULED_JOBS_ENABLED)
    ) {
      setMainView("notes");
    }
  }, [mainView]);
  useEffect(() => {
    if (mainView === "terminal") void Console.preload().catch(() => undefined);
  }, [mainView]);

  const [cmdOpen, setCmdOpen] = useState(false);
  const [noteSearchSeq, setNoteSearchSeq] = useState(0);
  const [pendingJump, setPendingJump] = useState<NoteJumpRequest | null>(null);
  const jumpSeqRef = useRef(0);

  const [syncStatus, setSyncStatus] = useState<SyncStatusSummary | null>(null);
  const syncRunning = useRef(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncReport, setLastSyncReport] = useState<SyncReport | null>(null);
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [syncOnBoot, setSyncOnBoot] = useState(false);
  const [exitPrompt, setExitPrompt] = useState<ExitPendingSummary | null>(null);
  const [exitSaving, setExitSaving] = useState(false);
  const [exitError, setExitError] = useState<string | null>(null);
  const [settingsSaveFailed, setSettingsSaveFailed] = useState(false);
  const [pillConfig, setPillConfig] = useState<PillConfig>(defaultPillConfig);
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const settingsInFlightRef = useRef(0);
  const settingsSaveSeqRef = useRef(0);
  const settingsPromisesRef = useRef<Set<Promise<void>>>(new Set());
  const pendingSettingsRef = useRef<AppSettings | null>(null);
  const pillConfigRef = useRef<PillConfig>(defaultPillConfig());
  const locked = useRef(false);
  const resizingRef = useRef(false);
  const resizeRafRef = useRef(0);
  const toastTimersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    pillConfigRef.current = pillConfig;
  }, [pillConfig]);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
      cancelAnimationFrame(resizeRafRef.current);
    };
  }, []);

  const notify = useCallback((kind: "info" | "success" | "error", text: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(timer);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
    toastTimersRef.current.add(timer);
  }, []);

  useEffect(() => {
    void api.setScratchpadShortcut(scratchpadShortcut).catch((err) => notify("error", String(err)));
  }, [scratchpadShortcut, notify]);

  const zoomToastTimerRef = useRef<number | undefined>(undefined);
  const { zoom, setZoom, zoomIn, zoomOut, resetZoom, applyAction: applyZoomAction } = useAppZoom();
  const showZoomToast = useCallback((nextZoom: number) => {
    const text = `Zoom ${formatZoomPercent(nextZoom)}`;
    setToasts((prev) => [
      ...prev.filter((t) => t.id !== "app-zoom").slice(-3),
      { id: "app-zoom", kind: "info", text },
    ]);
    window.clearTimeout(zoomToastTimerRef.current);
    zoomToastTimerRef.current = window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== "app-zoom"));
    }, 1200);
  }, []);
  useEffect(() => () => window.clearTimeout(zoomToastTimerRef.current), []);

  const appearance = useLook(settings.theme);
  const {
    opacity: appOpacity,
    setOpacity: setAppOpacity,
    resetOpacity: resetAppOpacity,
    applySyncedOpacity,
  } = useAppOpacity();
  const backdrop = useAppBackdrop(mainView === "settings");
  const desktopPrefsHydratedRef = useRef(false);
  const desktopPrefsTimerRef = useRef<number | null>(null);
  const pendingDesktopPrefsRef = useRef<DesktopPreferences | null>(null);
  const lastSavedDesktopPrefsJsonRef = useRef<string | null>(null);
  const desktopPrefsStateRef = useRef({
    opacity: appOpacity,
    backdrop: backdrop.config,
    look: appearance.look,
    zoom,
    applySyncedOpacity,
    applySyncedBackdrop: backdrop.applySyncedConfig,
    setLook: appearance.setLook,
    setZoom,
  });
  desktopPrefsStateRef.current = {
    opacity: appOpacity,
    backdrop: backdrop.config,
    look: appearance.look,
    zoom,
    applySyncedOpacity,
    applySyncedBackdrop: backdrop.applySyncedConfig,
    setLook: appearance.setLook,
    setZoom,
  };

  const applyDesktopPreferencesToState = useCallback(
    (prefs: DesktopPreferences, recordAsSaved: boolean) => {
      const curr = desktopPrefsStateRef.current;
      if (prefs.pill) {
        const normalizedPill = normalizePillConfig(prefs.pill);
        pillConfigRef.current = normalizedPill;
        setPillConfig(normalizedPill);
      }
      const nextOpacity =
        typeof prefs.opacity === "number" && Number.isFinite(prefs.opacity)
          ? prefs.opacity
          : curr.opacity;
      const nextBackdrop = prefs.backdrop ? prefs.backdrop : curr.backdrop;
      const nextLook = prefs.look ? prefs.look : curr.look;
      const nextZoom =
        typeof prefs.zoom === "number" && Number.isFinite(prefs.zoom) ? prefs.zoom : curr.zoom;

      if (recordAsSaved) {
        lastSavedDesktopPrefsJsonRef.current = JSON.stringify({
          opacity: nextOpacity,
          backdrop: nextBackdrop,
          look: nextLook,
          zoom: nextZoom,
        });
      }

      if (typeof prefs.opacity === "number" && Number.isFinite(prefs.opacity)) {
        curr.applySyncedOpacity(prefs.opacity);
      }
      if (prefs.backdrop) {
        curr.applySyncedBackdrop(prefs.backdrop);
      }
      if (prefs.look) {
        curr.setLook(prefs.look);
      }
      if (typeof prefs.zoom === "number" && Number.isFinite(prefs.zoom)) {
        curr.setZoom(prefs.zoom);
      }
    },
    [],
  );

  const flushDesktopPreferences = useCallback(async () => {
    if (desktopPrefsTimerRef.current !== null) {
      window.clearTimeout(desktopPrefsTimerRef.current);
      desktopPrefsTimerRef.current = null;
    }
    const pending = pendingDesktopPrefsRef.current;
    if (!pending) return;
    pendingDesktopPrefsRef.current = null;
    const json = JSON.stringify(pending);
    await api.saveDesktopPreferences(pending);
    lastSavedDesktopPrefsJsonRef.current = json;
  }, []);

  useEffect(() => {
    const onBeforeUnload = () => {
      if (pendingDesktopPrefsRef.current) {
        void flushDesktopPreferences().catch(() => undefined);
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (desktopPrefsTimerRef.current !== null) {
        window.clearTimeout(desktopPrefsTimerRef.current);
        desktopPrefsTimerRef.current = null;
      }
    };
  }, [flushDesktopPreferences]);

  useEffect(() => {
    if (!desktopPrefsHydratedRef.current) return;
    const snapshot: DesktopPreferences = {
      opacity: appOpacity,
      backdrop: backdrop.config,
      look: appearance.look,
      zoom,
    };
    const json = JSON.stringify(snapshot);
    if (json === lastSavedDesktopPrefsJsonRef.current) return;
    pendingDesktopPrefsRef.current = snapshot;
    if (desktopPrefsTimerRef.current !== null) {
      window.clearTimeout(desktopPrefsTimerRef.current);
    }
    desktopPrefsTimerRef.current = window.setTimeout(() => {
      desktopPrefsTimerRef.current = null;
      void flushDesktopPreferences().catch(() => undefined);
    }, 250);
  }, [appOpacity, backdrop.config, appearance.look, zoom, flushDesktopPreferences]);
  const { menu: ribbonMenu, setMenu: setRibbonMenu } = useRibbonMenu();
  const { config: topBarConfig, updateConfig: updateTopBarConfig } = useTopBarConfig();
  const {
    prefs: usagePrefs,
    toggleProvider: toggleUsageProvider,
    toggleField: toggleUsageField,
    reset: resetUsagePrefs,
  } = useAiUsagePrefs();
  const usageConnections = useUsageConnections(AI_USAGE_ENABLED && mainView === "usage");
  const {
    visibility: monitorVisibility,
    toggle: toggleMonitorItem,
    showAll: showAllMonitorItems,
  } = useMonitorVisibility();
  const { position: monitorBarPosition, setPosition: setMonitorBarPosition } =
    useMonitorBarPosition();

  const anyMonitorVisible = MONITOR_ITEMS.some((item) => monitorVisibility[item.id]);
  useEffect(() => {
    setMonitorPollingEnabled(anyMonitorVisible || mainView === "monitor");
  }, [anyMonitorVisible, mainView]);
  useEffect(() => () => setMonitorPollingEnabled(false), []);
  const [usageSnapshots, setUsageSnapshots] = useState<
    Partial<Record<AiProviderId, UsageMetric[]>>
  >({});
  const [usageErrors, setUsageErrors] = useState<Partial<Record<AiProviderId, string>>>({});
  const [usageCheckedAt, setUsageCheckedAt] = useState<Partial<Record<AiProviderId, string>>>({});
  const [usageLoadingByProvider, setUsageLoadingByProvider] = useState<
    Partial<Record<AiProviderId, boolean>>
  >({});
  const usageInFlightRef = useRef<Set<AiProviderId>>(new Set());

  // Keep desktop pill AI usage summary in sync with the active top-bar provider
  useEffect(() => {
    if (!AI_USAGE_ENABLED) {
      void api.publishAiUsageSummary(null).catch(() => undefined);
      return;
    }
    const provider = topBarConfig.aiUsageProvider;
    const meta = getAiProviderMeta(provider);
    const metrics = usageSnapshots[provider];
    const badge = formatUsageBadge(metrics, usagePrefs.visibleFields);
    const peak = resolveHighestPercent(metrics, aiAlertConfig);
    const err = usageErrors[provider];
    const summary = {
      providerId: provider,
      providerLabel: meta.shortLabel,
      text: badge ? badge.text : err ? "Error" : "—",
      title: err
        ? `${meta.label}: ${err}`
        : badge
          ? `${meta.label}\n${badge.title}`
          : `${meta.label}: Open AI usage to refresh`,
      hasError: Boolean(err && !badge),
      alertLevel: peak?.severity ?? "none",
      peakPercent: peak?.value ?? null,
    };
    void api.publishAiUsageSummary(summary).catch(() => undefined);
  }, [
    aiAlertConfig,
    topBarConfig.aiUsageProvider,
    usageErrors,
    usagePrefs.visibleFields,
    usageSnapshots,
  ]);

  useEffect(() => {
    void api.setClipboardSecretMode(clipboardSecretMode).catch(() => undefined);
  }, [clipboardSecretMode]);

  useEffect(() => {
    usageSnapshotsRef.current = usageSnapshots;
  }, [usageSnapshots]);

  const handleUsageUpdate = useCallback(
    (provider: AiProviderId, metrics: UsageMetric[]) => {
      const prevMetrics = usageSnapshotsRef.current[provider];
      const meta = getAiProviderMeta(provider);
      const events = evaluateQuotaAlerts(
        provider,
        meta.label,
        prevMetrics,
        metrics,
        aiAlertConfig,
        alertedQuotaKeysRef.current,
      );
      for (const ev of events) {
        alertedQuotaKeysRef.current.add(ev.dedupeKey);
        const title =
          ev.kind === "quota-critical"
            ? `${ev.providerLabel} critical (${formatUsagePercent(ev.percent)})`
            : ev.kind === "quota-warning"
              ? `${ev.providerLabel} warning (${formatUsagePercent(ev.percent)})`
              : `${ev.providerLabel} quota reset`;
        void dispatchNotice({
          kind: ev.kind,
          title,
          detail: ev.metricLabel,
          osNotifyEnabled,
          inAppNotify: notify,
        });
      }
      setUsageSnapshots((prev) => ({ ...prev, [provider]: metrics }));
      setUsageCheckedAt((prev) => ({ ...prev, [provider]: new Date().toLocaleTimeString() }));
      setUsageErrors((prev) => {
        if (!(provider in prev)) return prev;
        const next = { ...prev };
        delete next[provider];
        return next;
      });
    },
    [aiAlertConfig, notify, osNotifyEnabled],
  );

  const handleUsageClear = useCallback((provider: AiProviderId) => {
    setUsageSnapshots((prev) => {
      if (!(provider in prev)) return prev;
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    setUsageCheckedAt((prev) => {
      if (!(provider in prev)) return prev;
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    setUsageErrors((prev) => {
      if (!(provider in prev)) return prev;
      const next = { ...prev };
      delete next[provider];
      return next;
    });
  }, []);

  const setUsageBusy = useCallback((provider: AiProviderId, busy: boolean) => {
    if (busy) usageInFlightRef.current.add(provider);
    else usageInFlightRef.current.delete(provider);
    setUsageLoadingByProvider((prev) => ({ ...prev, [provider]: busy }));
  }, []);

  const refreshUsageProvider = useCallback(
    async (provider: AiProviderId) => {
      if (!AI_USAGE_ENABLED || usageInFlightRef.current.has(provider)) return;
      setUsageBusy(provider, true);
      try {
        const metrics = await invoke<UsageMetric[]>("read_usage", { provider });
        handleUsageUpdate(provider, metrics);
      } catch (err) {
        setUsageErrors((prev) => ({ ...prev, [provider]: String(err) }));
      } finally {
        setUsageBusy(provider, false);
      }
    },
    [handleUsageUpdate, setUsageBusy],
  );

  const refreshConnectedUsage = useCallback(
    async (providers: AiProviderId[]) => {
      if (!AI_USAGE_ENABLED) return;
      const unique = Array.from(new Set(providers));
      await Promise.allSettled(unique.map((provider) => refreshUsageProvider(provider)));
    },
    [refreshUsageProvider],
  );

  async function changeUsageConnection(provider: AiProviderId, connected: boolean, key?: string) {
    if (!AI_USAGE_ENABLED || usageInFlightRef.current.has(provider)) return;
    setUsageBusy(provider, true);
    try {
      await usageConnections.setConnection(provider, connected, key);
      handleUsageClear(provider);
    } finally {
      setUsageBusy(provider, false);
    }
    if (connected) void refreshUsageProvider(provider);
  }

  const navigateTo = (view: MainView) => {
    setMainView(view);
    if (view === "notes") setSidebarOpen(true);
    if (view === "terminal") setTerminalSidebarOpen(true);
  };

  const work = useWorkbench(setMainView, notify);
  const hasActiveSession = work.sessions.some((s) => s.id === work.active);
  useEffect(() => {
    setTerminalFile(null);
  }, [mainView, work.active, work.selectedRoot, terminalFocusReq]);

  useEffect(() => {
    if (work.active) setTerminalGitRoot(null);
  }, [work.active]);

  useEffect(() => {
    if (terminalGitRoot && work.selectedRoot && work.selectedRoot !== terminalGitRoot) {
      setTerminalGitRoot(work.selectedRoot);
    }
  }, [terminalGitRoot, work.selectedRoot]);
  const [rawBookmarks, setRawBookmarks] = useLocal<Bookmark[]>("bookmarks", []);
  const bookmarks = useMemo(() => normalizeBookmarks(rawBookmarks), [rawBookmarks]);
  const setBookmarks = useCallback(
    (updater: Bookmark[] | ((prev: Bookmark[]) => Bookmark[])) => {
      setRawBookmarks((prev) => {
        const clean = normalizeBookmarks(prev);
        return typeof updater === "function" ? updater(clean) : normalizeBookmarks(updater);
      });
    },
    [setRawBookmarks],
  );
  const [vault, setVault] = useState("");
  const restoreNoteTabs = resolveRestoreNoteTabs(settings);
  useEffect(() => {
    if (!vault || !restoreNoteTabs || hydratedTabsVault !== vault) return;
    saveVaultNoteTabs(
      vault,
      tabs.map((t) => t.path),
      activeNotePath,
    );
  }, [activeNotePath, hydratedTabsVault, restoreNoteTabs, tabs, vault]);
  const [notePins, setNotePins] = useLocal<NotePins>(NOTE_PINS_KEY, {}, normalizeNotePins);
  const pinnedNotes = useMemo(() => new Set(notePins[vault]), [notePins, vault]);
  const toggleNote = useCallback(
    (path: string) => {
      setNotePins((pins) => toggleNotePin(pins, vault, path));
    },
    [vault, setNotePins],
  );
  const profilesHydratedRef = useRef(false);
  const skipNextProfileSaveRef = useRef(false);
  const profilesRef = useRef(work.profiles);
  useEffect(() => {
    profilesRef.current = work.profiles;
  }, [work.profiles]);
  const bookmarksHydratedRef = useRef(false);
  const skipNextBookmarkSaveRef = useRef(false);
  const bookmarksRef = useRef(bookmarks);
  useEffect(() => {
    bookmarksRef.current = bookmarks;
  }, [bookmarks]);
  const commandProjects = useMemo(() => uniquePaths([...work.roots, vault]), [work.roots, vault]);
  const [pendingCloseSession, setPendingCloseSession] = useState<Session | null>(null);
  const performCloseTerminalSession = useCallback(
    (s: Session) => {
      if (!s.ended) work.finish(s.id, s.jobId, -1);
      work.setSessions((prev) => prev.filter((x) => x.id !== s.id));
      if (work.active === s.id) work.setActive("");
    },
    [work.active, work.finish, work.setActive, work.setSessions],
  );
  const closeTerminalSession = useCallback(
    (s: Session) => {
      if (!s.ended) {
        setPendingCloseSession(s);
        return;
      }
      performCloseTerminalSession(s);
    },
    [performCloseTerminalSession],
  );
  const runShell = (cwd: string, command = "") =>
    work.start({
      id: crypto.randomUUID(),
      name: pathBaseName(cwd) || cwd,
      split: false,
      root: cwd,
      startedAt: Date.now(),
      kind: "shell",
      panes: [{ ...blankPane(cwd), command }],
    });
  const launchAiCli = useCallback(
    (root: string, launcher: AiCliLauncher) => {
      work.start({
        id: crypto.randomUUID(),
        name: `${launcher.label} · ${pathBaseName(root) || root}`,
        icon: launcher.icon,
        color: launcher.color,
        split: false,
        root,
        startedAt: Date.now(),
        kind: "ai",
        panes: [{ ...blankPane(root), name: launcher.label, command: launcher.command }],
      });
    },
    [work],
  );
  const handleSessionComplete = useCallback(
    (session: Session, code: number, durationMs: number) => {
      if (!session.jobId && durationMs < 5000 && code === 0) return;
      const secs = (durationMs / 1000).toFixed(1);
      const failed = code !== 0;
      void dispatchNotice({
        kind: failed ? "terminal-failed" : "terminal-done",
        title: failed ? `${session.name} failed (exit ${code})` : `${session.name} finished`,
        detail: `${secs}s`,
        osNotifyEnabled,
        inAppNotify: notify,
      });
    },
    [notify, osNotifyEnabled],
  );
  const openCodeEditor = () =>
    api.openCodeEditorWindow("").catch((err) => notify("error", String(err)));
  const extra: CommandItem[] = cmdOpen
    ? [
        ...tools.map(({ id, name, icon: Icon }) => ({
          id: `tool:${id}`,
          section: "Sync & App" as const,
          title: name,
          icon: <Icon size={15} />,
          searchText: name,
          run: () => setMainView(id),
        })),
        {
          id: "screenshot:region",
          section: "Sync & App" as const,
          title: "Screenshot: Capture Region",
          subtitle: "Freeze screen and drag-select an area",
          icon: <Camera size={15} />,
          searchText: "screenshot capture region crop snip sharex",
          run: () =>
            void api
              .triggerScreenshotCapture("region", null, true)
              .catch((err) => notify("error", String(err))),
        },
        {
          id: "media:image-converter",
          section: "Sync & App" as const,
          title: "Transfer file local (Image Converter)",
          subtitle: "Tools · PNG, JPEG, WebP, BMP, TIFF, GIF, ICO",
          icon: <ImageIcon size={15} />,
          searchText:
            "tools multimedia transfer file local convert image png jpeg jpg webp bmp tiff gif ico favicon resize strip exif",
          run: () => {
            setMediaTool("image-converter");
            setMainView("tools");
          },
        },
        {
          id: "media:image-editor",
          section: "Sync & App" as const,
          title: "Fast image editor",
          subtitle: "Tools · Crop, annotate, redact, adjust, frame",
          icon: <Crop size={15} />,
          searchText:
            "tools image editor crop rotate flip blur pixelate redact arrow text step badge frame shadow screenshot",
          run: () => {
            setMediaTool("image-editor");
            setMainView("tools");
          },
        },
        {
          id: "tools:pdf-studio",
          section: "Sync & App" as const,
          title: "PDF Studio (Merge, Split, Organize)",
          subtitle: "Tools · PDFsam-style local PDF toolkit",
          icon: <FileText size={15} />,
          searchText:
            "tools pdf studio pdfsam merge split extract reorder rotate blank page images to pdf compress metadata",
          run: () => {
            setPdfTab("merge");
            setMediaTool("pdf-studio");
            setMainView("tools");
          },
        },
        {
          id: "tools:pdf-split",
          section: "Sync & App" as const,
          title: "PDF Studio: Split PDF",
          subtitle: "Tools · Split by page, chunk, or custom ranges",
          icon: <FileText size={15} />,
          searchText: "tools pdf split extract pages ranges",
          run: () => {
            setPdfTab("split");
            setMediaTool("pdf-studio");
            setMainView("tools");
          },
        },
        {
          id: "tools:pdf-export",
          section: "Sync & App" as const,
          title: "PDF Studio: Export to Images & Text",
          subtitle: "Tools · Render pages at 72–300 DPI or extract plain text",
          icon: <FileText size={15} />,
          searchText: "tools pdf export png jpg webp dpi extract text txt",
          run: () => {
            setPdfTab("export");
            setMediaTool("pdf-studio");
            setMainView("tools");
          },
        },
        {
          id: "tools:pdf-sign",
          section: "Sync & App" as const,
          title: "PDF Studio: Sign & Watermark",
          subtitle: "Tools · Visual signature, text watermark, page numbers",
          icon: <FileText size={15} />,
          searchText: "tools pdf sign signature stamp watermark page numbers",
          run: () => {
            setPdfTab("sign");
            setMediaTool("pdf-studio");
            setMainView("tools");
          },
        },
        {
          id: "tools:pdf-security",
          section: "Sync & App" as const,
          title: "PDF Studio: Lock / Unlock PDF",
          subtitle: "Tools · AES-256 encryption and password removal",
          icon: <FileText size={15} />,
          searchText: "tools pdf lock unlock encrypt decrypt password aes",
          run: () => {
            setPdfTab("security");
            setMediaTool("pdf-studio");
            setMainView("tools");
          },
        },
        {
          id: "tools:image-optimizer",
          section: "Sync & App" as const,
          title: "Image Optimizer & EXIF Scrubber",
          subtitle: "Tools · TinyPNG-style PNG, target KB, lossless GPS/EXIF scrub",
          icon: <Minimize2 size={15} />,
          searchText: "tools image optimizer compress tinypng oxipng exif gps metadata scrub",
          run: () => {
            setMediaTool("image-optimizer");
            setMainView("tools");
          },
        },
        {
          id: "tools:gif-studio",
          section: "Sync & App" as const,
          title: "GIF Studio (Media to GIF)",
          subtitle: "Tools · Videos, GIFs & image sequences with easy presets",
          icon: <Film size={15} />,
          searchText: "tools gif studio video to gif image to gif boomerang meme slack discord convert compress",
          run: () => {
            setMediaTool("gif-studio");
            setMainView("tools");
          },
        },
        {
          id: "tools:color-studio",
          section: "Sync & App" as const,
          title: "Color Studio (Eyedropper, WCAG, Palettes)",
          subtitle: "Tools · HEX, RGB, HSL, OKLCH, Tailwind, contrast checker",
          icon: <Pipette size={15} />,
          searchText:
            "tools color picker eyedropper palette hex rgb hsl oklch tailwind wcag contrast",
          run: () => {
            setMediaTool("color-studio");
            setMainView("tools");
          },
        },
        {
          id: "tools:archive-studio",
          section: "Sync & App" as const,
          title: "Archive Studio & File Encryptor",
          subtitle: "Tools · ZIP, TAR.GZ inspect/extract & AES-256-GCM .lenc",
          icon: <Archive size={15} />,
          searchText: "tools archive zip tar gz extract compress encrypt decrypt lenc vault",
          run: () => {
            setMediaTool("archive-studio");
            setMainView("tools");
          },
        },
        {
          id: "tools:api-client",
          section: "Sync & App" as const,
          title: "Local API Client (HTTP / REST / cURL)",
          subtitle: "Tools · Collections, OS keyring secrets, zero CORS",
          icon: <Send size={15} />,
          searchText: "tools api client http rest postman insomnia curl json request env",
          run: () => {
            setMediaTool("api-client");
            setMainView("tools");
          },
        },
        {
          id: "tools:qr-studio",
          section: "Sync & App" as const,
          title: "QR Studio (Create & Scan)",
          subtitle: "Tools · URL, Wi-Fi, vCard, batch, screen/clipboard scan",
          icon: <QrCode size={15} />,
          searchText:
            "tools qr code studio create generate scan decode wifi vcard url svg png logo camera clipboard screen",
          run: () => {
            setMediaTool("qr-studio");
            setMainView("tools");
          },
        },
        {
          id: "media:audio-extractor",
          section: "Sync & App" as const,
          title: "Audio Extractor",
          subtitle: "Tools · MP4, MOV, WebM, MKV → MP3, M4A, WAV, OGG, FLAC",
          icon: <Music size={15} />,
          searchText:
            "tools multimedia audio extractor video mp4 mov webm mkv mp3 m4a aac wav ogg flac",
          run: () => {
            setMediaTool("audio-extractor");
            setMainView("tools");
          },
        },
        {
          id: "media:sound-recorder",
          section: "Sync & App" as const,
          title: "Sound Recorder",
          subtitle: "Tools · Record microphone to WAV, WebM, OGG, or M4A",
          icon: <Mic size={15} />,
          searchText:
            "tools multimedia sound recorder microphone mic voice record audio wav webm ogg m4a",
          run: () => {
            setMediaTool("sound-recorder");
            setMainView("tools");
          },
        },
        {
          id: "tools:dev-utilities",
          section: "Sync & App" as const,
          title: "Dev utilities",
          subtitle: "Tools · JSON, JWT, Base64, URL, Regex, Timestamp, Clipboard",
          icon: <Wrench size={15} />,
          searchText:
            "tools dev utilities json jwt base64 url regex timestamp uuid sha256 clipboard history",
          run: () => {
            setMediaTool("dev-utilities");
            setMainView("tools");
          },
        },
        {
          id: "util:editor",
          section: "Sync & App" as const,
          title: "Open Code Editor",
          subtitle: "Edit a file or start a scratch tab",
          icon: <FileCode2 size={15} />,
          searchText: "standalone code editor file scratch tab",
          run: openCodeEditor,
        },
        {
          id: "util:scratchpad",
          section: "Sync & App" as const,
          title: "Toggle Global Scratchpad",
          subtitle: "Always-on-top local scratch window",
          shortcut: "Ctrl+Shift+Space",
          icon: <Sparkles size={15} />,
          searchText: "scratchpad quick note floating",
          run: () => void api.toggleScratchpadWindow().catch((err) => notify("error", String(err))),
        },
        ...aiLaunchers
          .filter((l) => l.enabled && (work.selectedRoot || work.roots[0]))
          .map((l) => {
            const targetRoot = work.selectedRoot || work.roots[0] || "";
            return {
              id: `ai:${l.id}`,
              section: "Sync & App" as const,
              title: `Launch ${l.label} in ${pathBaseName(targetRoot)}`,
              subtitle: l.command,
              icon: <Sparkles size={15} />,
              searchText: `ai agent launch ${l.label} ${l.command}`,
              run: () => launchAiCli(targetRoot, l),
            };
          }),
        ...work.apps.map((a) => ({
          id: `app:${a.id}`,
          section: "Sync & App" as const,
          title: "Launch " + a.name,
          subtitle: a.path,
          icon: <AppWindow size={15} />,
          searchText: "launch app " + a.name,
          run: () => work.launch(a),
        })),
        ...sortBookmarksPinnedFirst(bookmarks).map((b) => ({
          id: `bookmark:${b.id}`,
          section: "Sync & App" as const,
          title: "Open " + b.title,
          subtitle: b.pinned ? `Pinned · ${getBookmarkHost(b.url)}` : getBookmarkHost(b.url),
          icon: <BookmarkIcon size={15} />,
          searchText: `bookmark url open ${b.title} ${b.url} ${b.group} ${b.note ?? ""}`,
          run: () => {
            void api.openExternalUrl(b.url).catch((err) => notify("error", String(err)));
          },
        })),
        ...work.profiles.map((p) => {
          const targetRoot = work.selectedRoot || work.roots[0] || "";
          const paneSummary = p.description?.trim() || p.panes.map((x) => x.name).join(" · ");
          return {
            id: `profile:${p.id}`,
            section: "Sync & App" as const,
            title: "Start " + p.name,
            subtitle: targetRoot ? `${paneSummary} · in ${pathBaseName(targetRoot)}` : paneSummary,
            icon: <SquareTerminal size={15} />,
            searchText: `terminal profile ${p.name} ${p.description ?? ""}`,
            run: () => work.startOnRoot(p, targetRoot),
          };
        }),
        ...(SCHEDULED_JOBS_ENABLED
          ? work.jobs.map((j) => ({
              id: `job:${j.id}`,
              section: "Sync & App" as const,
              title: "Run job " + j.name,
              subtitle: j.pane.command,
              icon: <Clock3 size={15} />,
              searchText: "run job " + j.name,
              run: () => {
                const id = work.run(j);
                if (id) work.showOutput(id);
              },
            }))
          : []),
      ]
    : [];

  const refreshVault = useCallback(async () => {
    const id = ++treeRead.current;
    const tree = await api.getVaultTree();
    if (id === treeRead.current) setVaultTree(tree);
    return tree;
  }, []);

  const checkingStatus = useRef(false);
  const refreshSyncStatus = useMemo(() => {
    const refresh = latestRefresh(api.getSyncStatus, (status) => {
      setSyncStatus(status);
      if (!status.pendingReviews) setConflicts((items) => (items.length ? [] : items));
    });
    return async () => {
      checkingStatus.current = true;
      try {
        return await refresh();
      } catch {
        setSyncStatus(null);
        return null;
      } finally {
        checkingStatus.current = false;
      }
    };
  }, []);

  // A status check scans the vault. Batch bursts of successful saves.
  const statusTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(statusTimer.current), []);

  const queueStatus = useCallback(() => {
    window.clearTimeout(statusTimer.current);
    statusTimer.current = window.setTimeout(() => {
      statusTimer.current = undefined;
      void refreshSyncStatus();
    }, 250);
  }, [refreshSyncStatus]);

  const saves = useMemo(
    () =>
      createNoteSaves(
        async (path, content, version) => {
          const saved = await api.saveNote(path, content, version);
          setTabs((prev) =>
            prev.map((t) =>
              t.path === path
                ? {
                    ...t,
                    savedContent: content,
                    version: saved.version,
                    modifiedAt: saved.modifiedAt,
                    saveFailed: false,
                  }
                : t,
            ),
          );
          queueStatus();
          return saved.version;
        },
        (path, error) => {
          setTabs((prev) => prev.map((t) => (t.path === path ? { ...t, saveFailed: true } : t)));
          notify("error", `Could not save ${path}: ${String(error)}`);
        },
        api.markNoteDirty,
      ),
    [notify, queueStatus],
  );

  const lastNoteRevRef = useRef<Map<string, number>>(new Map());
  const draftBroadcaster = useMemo(
    () =>
      createDraftBroadcaster((path, content, baseVersion, dirty) => {
        void api.syncNoteDraft(path, content, baseVersion, dirty).catch(() => undefined);
      }),
    [],
  );
  useEffect(() => () => draftBroadcaster.dispose(), [draftBroadcaster]);

  const saveNoteNow = useCallback(
    (path: string) => {
      if (saves.has(path)) {
        void saves.flush(path);
        return;
      }
      const tab = tabsRef.current.find((t) => t.path === path);
      if (tab && tab.content !== tab.savedContent) {
        draftBroadcaster.cancel(path);
        saves.schedule(path, tab.content, tab.version);
        void saves.flush(path);
      }
    },
    [draftBroadcaster, saves],
  );

  useEffect(() => {
    const flush = () => void saves.flushAll();
    window.addEventListener("blur", flush);
    return () => window.removeEventListener("blur", flush);
  }, [saves]);

  const closeStateRef = useRef({
    tabs,
    settingsSaveFailed,
    syncStatus,
    exitPromptOpen: Boolean(exitPrompt),
  });
  useEffect(() => {
    closeStateRef.current = {
      tabs,
      settingsSaveFailed,
      syncStatus,
      exitPromptOpen: Boolean(exitPrompt),
    };
  }, [exitPrompt, settingsSaveFailed, syncStatus, tabs]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen("rbox-close-save-request", async () => {
      const current = closeStateRef.current;
      if (current.exitPromptOpen) return;
      const pending = collectExitPendingItems({
        tabs: current.tabs,
        hasPendingSave: saves.has,
        settingsSaveFailed: current.settingsSaveFailed,
        settingsSaving: settingsInFlightRef.current > 0,
        syncConnected: Boolean(current.syncStatus?.connected),
        pendingLocalChanges: current.syncStatus?.pendingLocalChanges ?? 0,
        syncRunning: syncRunning.current,
        unknown:
          !current.syncStatus ||
          current.syncStatus.scanFailed ||
          Boolean(
            current.syncStatus.repo &&
            (!current.syncStatus.connected ||
              checkingStatus.current ||
              statusTimer.current !== undefined),
          ),
        needsReview: current.syncStatus?.pendingReviews ?? 0,
      });
      if (!pending.hasAny) {
        await api.confirmExitApp();
        return;
      }
      setExitError(null);
      setExitPrompt(pending);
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
  }, [saves]);

  useEffect(() => {
    let active = true;
    const unlisteners: (() => void)[] = [];
    const register = (p: Promise<() => void>) => {
      void p.then((fn) => {
        if (!active) {
          fn();
          return;
        }
        unlisteners.push(fn);
      });
    };

    register(
      listen<ScreenshotCaptureResult>("screenshot-captured", (event) => {
        if (!active) return;
        const { item, warning } = event.payload;
        if (warning) {
          notify("info", warning);
        } else {
          notify(
            "success",
            item.filePath
              ? `Screenshot saved: ${item.fileName}`
              : item.copiedToClipboard
                ? `Screenshot copied (${item.width}×${item.height})`
                : `Screenshot captured (${item.width}×${item.height})`,
          );
        }
      }),
    );

    register(
      listen<string>("screenshot-open-editor", (event) => {
        if (!active || !event.payload) return;
        setEditorImagePath(event.payload);
        setMediaTool("image-editor");
        setMainView("tools");
      }),
    );

    register(
      listen<string>("screenshot-open-history", (event) => {
        if (!active || !event.payload) return;
        setPendingScreenshotPreviewId(event.payload);
        setMainView("screenshot");
      }),
    );

    return () => {
      active = false;
      for (const fn of unlisteners) fn();
    };
  }, [notify]);

  const withSavedNotes = useCallback(
    async (action: () => Promise<void>) => {
      if (locked.current) return;
      locked.current = true;
      setBusy(true);
      try {
        if (await saves.flushAll()) await action();
      } catch (err) {
        notify("error", String(err));
      } finally {
        locked.current = false;
        setBusy(false);
      }
    },
    [saves, notify],
  );

  const openNote = useCallback(
    async (path: string) => {
      setMainView("notes");
      const intent = ++selection.current;
      const existing = tabsRef.current.find((t) => t.path === path);
      if (existing) {
        setActiveNotePath(path);
        return;
      }
      try {
        const [doc, liveDraft] = await Promise.all([
          api.readNote(path),
          api.getLiveNoteDraft(path).catch(() => null),
        ]);
        if (intent !== selection.current) return;
        if (liveDraft) {
          shouldAcceptNoteRev(lastNoteRevRef.current, doc.path, liveDraft.rev);
        }
        const nextTab = overlayLiveDraft(doc, liveDraft);
        setTabs((prev) =>
          prev.some((t) => t.path === doc.path) ? prev : [...prev, nextTab],
        );
        setActiveNotePath(doc.path);
      } catch (err) {
        notify("error", `Could not open note: ${String(err)}`);
      }
    },
    [notify],
  );

  const reloadVault = useCallback(
    async (paths?: string[]) => {
      const changedPaths = paths && new Set(paths.map(normalizeNotePath));
      const changed = (path: string) => !changedPaths || changedPaths.has(normalizeNotePath(path));
      const snapshot = tabsRef.current.filter(
        (t) => changed("notes/" + t.path) && canReloadNoteTab(t, saves.has(t.path)),
      );
      const previous = {
        settings: settingsRef.current,
        profiles: profilesRef.current,
        bookmarks: bookmarksRef.current,
      };
      const results = new Map<OpenTab, OpenTab | null>();
      await Promise.all(
        snapshot.map(async (tab) => {
          try {
            const doc = await api.readNote(tab.path);
            results.set(tab, applyRemoteNoteUpdate(tab, doc));
          } catch (error) {
            if (String(error).startsWith("Not found:")) results.set(tab, null);
            else notify("error", String(error));
          }
        }),
      );
      // Object identity changes on every edit or save, even if the text later matches.
      if (results.size && Array.from(results.entries()).some(([prev, fresh]) => fresh !== prev)) {
        setTabs((current) =>
          current.flatMap((tab) => {
            if (!results.has(tab) || saves.has(tab.path)) return [tab];
            const fresh = results.get(tab);
            return fresh ? [fresh] : [];
          }),
        );
      }
      if (!paths || paths.some((p) => normalizeNotePath(p).startsWith("notes/"))) {
        await refreshVault();
      }
      if (changed("settings/app-settings.json")) {
        const fresh = await api.getSettings();
        if (
          previous.settings === settingsRef.current &&
          !pendingSettingsRef.current &&
          !settingsInFlightRef.current
        ) {
          settingsRef.current = fresh;
          setSettings(fresh);
        }
      }
      if (changed("settings/terminal-profiles.json")) {
        const profiles = await api.getTerminalProfiles();
        const normalized = sortProfilesPinnedFirst(normalizeProfiles(profiles ?? []));
        if (
          profilesRef.current === previous.profiles &&
          JSON.stringify(normalized) !== JSON.stringify(previous.profiles)
        ) {
          skipNextProfileSaveRef.current = true;
          work.setProfiles(normalized);
        }
      }
      if (changed("settings/bookmarks.json")) {
        const normalized = normalizeBookmarks((await api.getBookmarks()) ?? []);
        if (
          bookmarksRef.current === previous.bookmarks &&
          JSON.stringify(normalized) !== JSON.stringify(previous.bookmarks)
        ) {
          skipNextBookmarkSaveRef.current = true;
          setBookmarks(normalized);
        }
      }
      if (!changedPaths || paths!.some(isDesktopPreferencesRepoPath)) {
        const freshDesktop = await api.getDesktopPreferences();
        applyDesktopPreferencesToState(freshDesktop, true);
      }
    },
    [applyDesktopPreferencesToState, notify, refreshVault, saves, setBookmarks, work.setProfiles],
  );

  const reloadVaultRef = useRef(reloadVault);
  useEffect(() => {
    reloadVaultRef.current = reloadVault;
  }, [reloadVault]);

  const refreshCleanTabsFromDisk = useCallback(async () => {
    if (locked.current || syncRunning.current) return;
    const snapshot = tabsRef.current.filter((t) => canReloadNoteTab(t, saves.has(t.path)));
    if (snapshot.length === 0) return;
    const results = new Map<OpenTab, OpenTab | null>();
    await Promise.all(
      snapshot.map(async (tab) => {
        try {
          const doc = await api.readNote(tab.path);
          results.set(tab, applyRemoteNoteUpdate(tab, doc));
        } catch (error) {
          if (String(error).startsWith("Not found:")) results.set(tab, null);
        }
      }),
    );
    const hasChanges = Array.from(results.entries()).some(([prev, fresh]) => fresh !== prev);
    if (!hasChanges) return;
    setTabs((current) =>
      current.flatMap((tab) => {
        if (!results.has(tab) || saves.has(tab.path)) return [tab];
        const fresh = results.get(tab);
        return fresh ? [fresh] : [];
      }),
    );
    queueStatus();
  }, [queueStatus, saves]);

  useEffect(() => {
    let active = true;
    const unlisteners: (() => void)[] = [];
    const register = (p: Promise<() => void>) => {
      void p.then((fn) => {
        if (!active) {
          fn();
          return;
        }
        unlisteners.push(fn);
      });
    };

    register(
      listen<NoteDraftEvent>("rbox-note-draft", ({ payload }) => {
        if (!active) return;
        if (!shouldAcceptNoteRev(lastNoteRevRef.current, payload.path, payload.rev)) return;
        if (payload.sourceWindow === "main") return;
        for (const tab of tabsRef.current) {
          if (isSameNotePath(tab.path, payload.path)) {
            draftBroadcaster.cancel(tab.path);
            saves.cancel(tab.path);
          }
        }
        setTabs((current) => {
          let changed = false;
          const next = current.map((tab) => {
            const fresh = applyRemoteNoteDraft(tab, payload);
            if (fresh !== tab) changed = true;
            return fresh;
          });
          return changed ? next : current;
        });
      }),
    );

    register(
      listen<NoteUpdatedEvent>("rbox-note-updated", ({ payload }) => {
        if (!active) return;
        if (!shouldAcceptNoteRev(lastNoteRevRef.current, payload.doc.path, payload.rev)) return;
        if (payload.sourceWindow === "main") return;
        for (const tab of tabsRef.current) {
          if (!isSameNotePath(tab.path, payload.doc.path)) continue;
          if (tab.content === payload.doc.content) {
            draftBroadcaster.cancel(tab.path);
            saves.cancel(tab.path);
          } else {
            saves.rebaseVersion(tab.path, payload.doc.version);
          }
        }
        setTabs((current) => {
          let changed = false;
          const next = current.map((tab) => {
            const fresh = applyRemoteNoteSave(tab, payload.doc);
            if (fresh !== tab) changed = true;
            return fresh;
          });
          return changed ? next : current;
        });
        queueStatus();
      }),
    );

    register(
      listen<string[]>("vault-files-updated", ({ payload }) => {
        if (!active || !payload?.length) return;
        void reloadVaultRef.current(payload);
      }),
    );

    const onFocus = () => {
      if (!active) return;
      void refreshCleanTabsFromDisk();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      for (const fn of unlisteners) fn();
    };
  }, [draftBroadcaster, queueStatus, refreshCleanTabsFromDisk, saves]);

  useEffect(() => {
    if (activeNotePath && !tabs.some((tab) => tab.path === activeNotePath)) {
      setActiveNotePath(tabs[0]?.path ?? null);
    }
  }, [activeNotePath, tabs]);

  const flushSettings = useCallback(async () => {
    await Promise.allSettled(Array.from(settingsPromisesRef.current));
    const pending = pendingSettingsRef.current;
    if (!pending) return;
    await api.saveSettings(pending);
    settingsRef.current = pending;
    setSettings(pending);
    pendingSettingsRef.current = null;
    setSettingsSaveFailed(false);
  }, []);

  const reloadWindow = async () => {
    if (syncRunning.current) return;
    const ok = await confirmDialog({
      title: "Reload Luremo?",
      message: "Notes and settings will be saved. Active terminals and unsaved tool work may be lost.",
      confirmLabel: "Reload",
      tone: "warning",
    });
    if (!ok) return;
    return withSavedNotes(async () => {
      await flushSettings();
      window.location.reload();
    });
  };

  const handleSaveAndExit = useCallback(
    async (alsoSync: boolean) => {
      setExitSaving(true);
      setExitError(null);
      try {
        const notesSaved = await saves.flushAll();
        if (!notesSaved) {
          setExitError("Could not save one or more notes. Fix the error and try again.");
          return;
        }
        await flushSettings();
        await flushDesktopPreferences().catch(() => undefined);
        if (alsoSync && !syncStatus?.connected) {
          setExitError("GitHub is unavailable. Save locally or retry when connected.");
          return;
        }
        if (alsoSync) {
          if (locked.current || syncRunning.current || isSyncing) {
            setExitError("Sync is already in progress. Wait a moment and try again.");
            return;
          }
          locked.current = true;
          setIsSyncing(true);
          try {
            const report = await api.syncNow();
            setLastSyncReport(report);
            setConflicts(report.conflicts);
            if (report.changedPaths.length) await reloadVault(report.changedPaths);
            if (report.status === "conflicts") {
              setExitError(report.message);
              void refreshSyncStatus();
              return;
            }
            if (report.status === "error") {
              setExitError(report.message || "GitHub sync failed before closing.");
              return;
            }
            const latest = await refreshSyncStatus();
            if (
              !latest ||
              latest.scanFailed ||
              latest.pendingLocalChanges ||
              latest.pendingReviews
            ) {
              setExitError("Sync is incomplete. Save locally or retry before closing.");
              return;
            }
          } finally {
            locked.current = false;
            setIsSyncing(false);
          }
        }
        await api.confirmExitApp();
      } catch (err) {
        setExitError(String(err));
      } finally {
        setExitSaving(false);
      }
    },
    [
      flushDesktopPreferences,
      flushSettings,
      isSyncing,
      refreshSyncStatus,
      reloadVault,
      saves,
      syncStatus?.connected,
    ],
  );

  const runSync = useCallback(async () => {
    if (locked.current || syncRunning.current) return;
    syncRunning.current = true;
    setIsSyncing(true);
    try {
      // Start with saved versions. A draft typed during this await stays protected.
      const saved = await saves.flushAll();
      await flushDesktopPreferences().catch(() => undefined);
      window.clearTimeout(statusTimer.current);
      statusTimer.current = undefined;
      const report = await api.syncNow();
      setLastSyncReport(report);
      setConflicts(report.conflicts);
      if (report.changedPaths.length) await reloadVault(report.changedPaths);
      if (report.status === "error") notify("error", report.message);
      else if (saved && report.status === "synced") notify("success", report.message);
    } catch (err) {
      notify("error", String(err));
      // A later upload can fail after safe downloads have committed.
      await reloadVault().catch((error) => notify("error", String(error)));
    } finally {
      syncRunning.current = false;
      setIsSyncing(false);
      void refreshSyncStatus();
    }
  }, [flushDesktopPreferences, notify, refreshSyncStatus, reloadVault, saves]);

  const runSyncRef = useRef(runSync);
  useEffect(() => {
    runSyncRef.current = runSync;
  }, [runSync]);

  // Unrelated status refreshes must not reset the scheduled sync timer.
  const scheduleState = !syncStatus
    ? "unknown"
    : syncStatus.connected && syncStatus.repo
      ? "ready"
      : "off";
  useEffect(() => {
    if (settings.autoSyncIntervalSecs < 60 || scheduleState === "off") return;
    const intervalMs = settings.autoSyncIntervalSecs * 1000;
    const timer = window.setInterval(() => {
      if (locked.current || isSyncing || exitPrompt) return;
      if (scheduleState === "unknown") {
        void refreshSyncStatus().then((status) => {
          if (status?.connected && status.repo) void runSyncRef.current();
        });
      } else {
        void runSyncRef.current();
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [exitPrompt, isSyncing, settings.autoSyncIntervalSecs, scheduleState, refreshSyncStatus]);

  const focusTerminalRoot = useCallback(
    (targetRoot: string) => {
      const added = work.addRoot(targetRoot);
      const resolved = added ?? targetRoot;
      setMainView("terminal");
      setTerminalSidebarOpen(true);
      work.setActive("");
      setTerminalFocusReq({ root: resolved, seq: Date.now() });
    },
    [work.addRoot, work.setActive],
  );
  const focusTerminalRootRef = useRef(focusTerminalRoot);
  focusTerminalRootRef.current = focusTerminalRoot;
  const pillTargets = useRef({ work, openNote, pinnedNotes });
  pillTargets.current = { work, openNote, pinnedNotes };

  useEffect(() => {
    let active = true;
    const unlisteners: (() => void)[] = [];
    const register = (promise: Promise<() => void>) => {
      void promise.then((fn) => {
        if (!active) {
          fn();
          return;
        }
        unlisteners.push(fn);
      });
    };

    const consumeFocus = () => {
      void api
        .consumePendingTerminalFocus()
        .then((pending) => {
          if (active && pending) focusTerminalRootRef.current(pending);
        })
        .catch(() => undefined);
    };

    register(
      listen<PillConfig>("pill-config-updated", (e) => {
        setPillConfig(normalizePillConfig(e.payload));
      }),
    );

    register(
      listen<string>("rbox-navigate", (e) => {
        const target = e.payload;
        const current = pillTargets.current;
        if (target.startsWith("note:")) {
          const path = target.slice(5);
          if (current.pinnedNotes.has(path)) void current.openNote(path);
          return;
        }
        if (target.startsWith("profile:")) {
          const { profiles, selectedRoot, roots, startOnRoot } = current.work;
          const profile = profiles.find((p) => p.pinned && p.id === target.slice(8));
          if (profile) startOnRoot(profile, selectedRoot || roots[0] || "");
          return;
        }
        if (target.startsWith("root:")) {
          const path = target.slice(5);
          if (isRootPinned(current.work.pinnedRoots, path)) focusTerminalRootRef.current(path);
          return;
        }
        const tool = MEDIA_TOOLS.find(({ id }) => target === `media:${id}`);
        if (tool || target === "tools") {
          setMediaTool(tool?.id ?? null);
          setMainView("tools");
          return;
        }
        const valid: readonly MainView[] = [
          "notes",
          "apps",
          "bookmarks",
          "terminal",
          ...(SCHEDULED_JOBS_ENABLED ? (["jobs"] as const) : []),
          ...(AI_USAGE_ENABLED ? (["usage"] as const) : []),
          "monitor",
          "sync",
          "settings",
        ];
        if ((valid as readonly string[]).includes(target)) {
          setMainView(target as MainView);
        }
      }),
    );

    register(
      listen<string>("rbox-focus-terminal-root", () => {
        consumeFocus();
      }),
    );

    consumeFocus();

    return () => {
      active = false;
      for (const fn of unlisteners) fn();
    };
  }, []);

  const handleUpdatePillConfig = useCallback(
    async (patch: Partial<PillConfig>) => {
      const prev = pillConfigRef.current;
      const next: PillConfig = {
        ...prev,
        ...patch,
        items: patch.items ? { ...prev.items, ...patch.items } : prev.items,
      };
      pillConfigRef.current = next;
      setPillConfig(next);
      try {
        const saved = normalizePillConfig(await api.savePillConfig(next));
        pillConfigRef.current = saved;
        setPillConfig(saved);
      } catch (err) {
        notify("error", `Could not update desktop pill: ${String(err)}`);
        try {
          const loaded = normalizePillConfig(await api.getPillConfig());
          pillConfigRef.current = loaded;
          setPillConfig(loaded);
        } catch {
          // ignore
        }
      }
    },
    [notify],
  );

  const handleResetPillPosition = useCallback(async () => {
    try {
      const saved = await api.resetPillPosition();
      const normalized = normalizePillConfig(saved);
      pillConfigRef.current = normalized;
      setPillConfig(normalized);
      notify("info", "Desktop pill position reset next to the system tray");
    } catch (err) {
      notify("error", `Could not reset pill position: ${String(err)}`);
    }
  }, [notify]);

  const handleSnapPillPosition = useCallback(
    async (dock: PillConfig["dock"]) => {
      try {
        const saved = await api.snapPillPosition(dock);
        const normalized = normalizePillConfig(saved);
        pillConfigRef.current = normalized;
        setPillConfig(normalized);
      } catch (err) {
        notify("error", `Could not move desktop pill: ${String(err)}`);
      }
    },
    [notify],
  );

  const handleToggleAutostart = useCallback(
    async (enabled: boolean) => {
      setAutostartBusy(true);
      try {
        const actual = await api.setAutostart(enabled);
        setAutostartEnabled(actual);
        notify(
          "success",
          actual
            ? "Luremo will start quietly in the system tray on PC login"
            : "Removed Luremo from PC startup",
        );
      } catch (err) {
        notify("error", `Could not update startup setting: ${String(err)}`);
      } finally {
        setAutostartBusy(false);
      }
    },
    [notify],
  );

  const restoreTabsForVault = useCallback(
    async (
      vaultDir: string,
      tree: VaultEntry[],
      loadedSettings: AppSettings,
      intent: number,
      isActive: () => boolean,
      allowDefaultFallback: boolean,
    ) => {
      try {
        const restoreEnabled = resolveRestoreNoteTabs(loadedSettings);
        const saved = vaultDir ? readNoteTabs()[vaultDir] : undefined;
        const plan = resolveNoteTabRestorePlan(tree, saved, restoreEnabled);

        if (plan.mode === "restore") {
          if (plan.paths.length > 0 && intent === selection.current) {
            const results = await Promise.allSettled(plan.paths.map((p) => api.readNote(p)));
            if (!isActive() || intent !== selection.current) return;
            const restored: OpenTab[] = [];
            for (const res of results) {
              if (res.status === "fulfilled") {
                restored.push({ ...res.value, savedContent: res.value.content });
              }
            }
            if (restored.length > 0) {
              setTabs((prev) => (prev.length ? prev : restored));
              const targetActive =
                plan.activePath && restored.some((t) => t.path === plan.activePath)
                  ? plan.activePath
                  : restored[0].path;
              setActiveNotePath((path) => path ?? targetActive);
              return;
            }
          } else if (plan.paths.length === 0) {
            return;
          }
        }

        if (allowDefaultFallback && intent === selection.current) {
          const initial = findNoteByTarget(tree, "Welcome") ?? findFirstNote(tree);
          if (initial) {
            try {
              const doc = await api.readNote(initial.path);
              if (!isActive() || intent !== selection.current) return;
              setTabs((prev) => (prev.length ? prev : [{ ...doc, savedContent: doc.content }]));
              setActiveNotePath((path) => path ?? doc.path);
            } catch (err) {
              if (isActive()) notify("error", String(err));
            }
          }
        }
      } finally {
        if (isActive() && vaultDir) {
          setHydratedTabsVault(vaultDir);
        }
      }
    },
    [notify],
  );

  // Remote status and optional preferences cannot hold up the first editable note.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const intent = selection.current;
        const seq = settingsSaveSeqRef.current;
        const root = settingsRef.current.vaultPath;
        const statusReady = refreshSyncStatus();
        const vaultDirPromise = api
          .getVaultDir()
          .then((dir) => {
            if (
              active &&
              (root === settingsRef.current.vaultPath || seq === settingsSaveSeqRef.current)
            )
              setVault(dir);
            return dir;
          })
          .catch((err) => {
            if (active) notify("error", String(err));
            return "";
          });
        void api
          .getPillConfig()
          .then((value) => {
            if (active) setPillConfig(normalizePillConfig(value));
          })
          .catch(() => undefined);
        void api
          .getDesktopPreferences()
          .then((loaded) => {
            if (!active) return;
            const curr = desktopPrefsStateRef.current;
            const migrationPatch: DesktopPreferences = {};
            let needsMigration = false;
            if (loaded.opacity === undefined || loaded.opacity === null) {
              migrationPatch.opacity = curr.opacity;
              needsMigration = true;
            }
            if (!loaded.backdrop) {
              migrationPatch.backdrop = curr.backdrop;
              needsMigration = true;
            }
            if (!loaded.look) {
              migrationPatch.look = curr.look;
              needsMigration = true;
            }
            if (loaded.zoom === undefined || loaded.zoom === null) {
              migrationPatch.zoom = curr.zoom;
              needsMigration = true;
            }
            const merged: DesktopPreferences = {
              pill: loaded.pill,
              opacity: loaded.opacity ?? curr.opacity,
              backdrop: loaded.backdrop ?? curr.backdrop,
              look: loaded.look ?? curr.look,
              zoom: loaded.zoom ?? curr.zoom,
            };
            applyDesktopPreferencesToState(merged, true);
            desktopPrefsHydratedRef.current = true;
            if (needsMigration) {
              void api.saveDesktopPreferences(migrationPatch).catch(() => undefined);
            }
          })
          .catch(() => {
            desktopPrefsHydratedRef.current = true;
          });
        void api
          .getAutostart()
          .then((value) => {
            if (active) setAutostartEnabled(Boolean(value));
          })
          .catch(() => undefined);
        const initialProfiles = profilesRef.current;
        const initialBookmarks = bookmarksRef.current;
        const extras = Promise.all([
          api.getTerminalProfiles().catch(() => undefined),
          api.getBookmarks().catch(() => undefined),
        ]);
        const [loadedSettings, tree, resolvedVaultDir] = await Promise.all([
          api.getSettings(),
          refreshVault(),
          vaultDirPromise,
        ]);
        if (!active) return;
        const effectiveSettings =
          seq === settingsSaveSeqRef.current ? loadedSettings : settingsRef.current;
        if (seq === settingsSaveSeqRef.current) {
          settingsRef.current = loadedSettings;
          setSettings(loadedSettings);
        }
        const firstNote = restoreTabsForVault(
          resolvedVaultDir,
          tree,
          effectiveSettings,
          intent,
          () => active,
          true,
        );
        const [loadedProfiles, loadedBookmarks] = await extras;
        if (!active) return;
        if (
          profilesRef.current !== initialProfiles ||
          (loadedProfiles === null && initialProfiles.length > 0)
        ) {
          void api
            .saveTerminalProfiles(profilesRef.current)
            .catch((err) => notify("error", String(err)));
        } else if (Array.isArray(loadedProfiles)) {
          const normalized = sortProfilesPinnedFirst(normalizeProfiles(loadedProfiles));
          if (JSON.stringify(normalized) !== JSON.stringify(profilesRef.current)) {
            skipNextProfileSaveRef.current = true;
            work.setProfiles(normalized);
          }
        }
        profilesHydratedRef.current = true;
        if (
          bookmarksRef.current !== initialBookmarks ||
          (loadedBookmarks === null && initialBookmarks.length > 0)
        ) {
          void api.saveBookmarks(bookmarksRef.current).catch((err) => notify("error", String(err)));
        } else if (Array.isArray(loadedBookmarks)) {
          const normalized = normalizeBookmarks(loadedBookmarks);
          if (JSON.stringify(normalized) !== JSON.stringify(bookmarksRef.current)) {
            skipNextBookmarkSaveRef.current = true;
            setBookmarks(normalized);
          }
        }
        bookmarksHydratedRef.current = true;

        const [status] = await Promise.all([statusReady, firstNote]);
        if (active && settingsRef.current.autoSyncOnStart && status?.connected && status.repo) {
          setSyncOnBoot(true);
        }
      } catch (err) {
        if (active) notify("error", `Startup error: ${String(err)}`);
      }
    })();
    return () => {
      active = false;
    };
  }, [
    notify,
    refreshSyncStatus,
    refreshVault,
    restoreTabsForVault,
    setBookmarks,
    work.setProfiles,
  ]);

  useEffect(() => {
    if (!profilesHydratedRef.current) return;
    if (skipNextProfileSaveRef.current) {
      skipNextProfileSaveRef.current = false;
      return;
    }
    void api
      .saveTerminalProfiles(work.profiles)
      .then(queueStatus)
      .catch((err) => {
        notify("error", `Failed saving terminal profiles: ${String(err)}`);
      });
  }, [notify, queueStatus, work.profiles]);

  useEffect(() => {
    if (!bookmarksHydratedRef.current) return;
    if (skipNextBookmarkSaveRef.current) {
      skipNextBookmarkSaveRef.current = false;
      return;
    }
    void api
      .saveBookmarks(bookmarks)
      .then(queueStatus)
      .catch((err) => {
        notify("error", `Failed saving bookmarks: ${String(err)}`);
      });
  }, [bookmarks, notify, queueStatus]);

  useEffect(() => {
    if (!syncOnBoot) return;
    setSyncOnBoot(false);
    void runSync();
  }, [syncOnBoot, runSync]);

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const persist = async () => {
        const previous = settingsRef.current;
        const next: AppSettings = { ...previous, ...patch };
        const seq = ++settingsSaveSeqRef.current;
        settingsRef.current = next;
        setSettings(next);
        settingsInFlightRef.current += 1;
        const writePromise = (async () => {
          try {
            await api.saveSettings(next);
            if (seq === settingsSaveSeqRef.current) {
              pendingSettingsRef.current = null;
              setSettingsSaveFailed(false);
            }
          } catch (err) {
            if (seq === settingsSaveSeqRef.current) {
              if (patch.vaultPath !== undefined) {
                settingsRef.current = previous;
                setSettings(previous);
              } else {
                pendingSettingsRef.current = next;
                setSettingsSaveFailed(true);
              }
            }
            notify("error", `Failed saving settings: ${String(err)}`);
            throw err;
          } finally {
            settingsInFlightRef.current = Math.max(0, settingsInFlightRef.current - 1);
          }
        })();
        settingsPromisesRef.current.add(writePromise);
        try {
          await writePromise;
        } catch {
          return;
        } finally {
          settingsPromisesRef.current.delete(writePromise);
        }
        if (patch.vaultPath !== undefined) {
          setConflicts([]);
          setLastSyncReport(null);
          const intent = ++selection.current;
          setHydratedTabsVault(null);
          setSyncStatus(null);
          const nextVault = await api.getVaultDir();
          setVault(nextVault);
          setTabs([]);
          setActiveNotePath(null);
          setVaultTree([]);
          const tree = await refreshVault();
          await restoreTabsForVault(nextVault, tree, settingsRef.current, intent, () => true, false);
        }
        void refreshSyncStatus();
      };
      if (patch.vaultPath !== undefined) await withSavedNotes(persist);
      else await persist();
    },
    [notify, refreshSyncStatus, refreshVault, restoreTabsForVault, withSavedNotes],
  );

  const handleNoteContentChange = useCallback(
    (path: string, content: string) => {
      if (locked.current) return;
      const tab = tabsRef.current.find((t) => t.path === path);
      const baseVersion = tab?.version ?? "";
      const dirty = tab ? content !== tab.savedContent : true;
      saves.schedule(path, content, tab?.version);
      draftBroadcaster.schedule(path, content, baseVersion, dirty);
      setTabs((prev) =>
        prev.map((t) => (t.path === path ? { ...t, content, saveFailed: false } : t)),
      );
    },
    [draftBroadcaster, saves],
  );

  const handleCreateNote = useCallback(
    async (relPath: string, initialContent?: string) => {
      try {
        const intent = ++selection.current;
        const doc = await api.createNote(relPath, initialContent);
        setTabs((prev) =>
          prev.some((t) => t.path === doc.path)
            ? prev
            : [...prev, { ...doc, savedContent: doc.content }],
        );
        if (intent === selection.current) {
          setMainView("notes");
          setActiveNotePath(doc.path);
        }
        void refreshVault().catch((err) =>
          notify("error", `Note saved, sidebar refresh failed: ${err}`),
        );
        void refreshSyncStatus();
      } catch (err) {
        notify("error", String(err));
      }
    },
    [notify, refreshSyncStatus, refreshVault],
  );

  const handleCreateFolder = useCallback(
    async (relPath: string) => {
      try {
        await api.createNoteFolder(relPath);
        await refreshVault();
      } catch (err) {
        notify("error", String(err));
      }
    },
    [notify, refreshVault],
  );

  const handleRenameEntry = useCallback(
    (oldPath: string, newPath: string) =>
      withSavedNotes(async () => {
        const updated = await api.renameNoteEntry(oldPath, newPath);
        setNotePins((pins) => updateNotePins(pins, vault, oldPath, updated));
        setTabs((prev) =>
          prev.map((tab) => {
            const path = renamedPath(tab.path, oldPath, updated);
            if (path === tab.path) return tab;
            return { ...tab, path, name: stripNoteExtension(path.split("/").pop()!) };
          }),
        );
        setActiveNotePath((path) => path && renamedPath(path, oldPath, updated));
        await refreshVault();
        void refreshSyncStatus();
      }),
    [withSavedNotes, refreshSyncStatus, refreshVault, vault, setNotePins],
  );

  const handleDeleteEntry = useCallback(
    (path: string) =>
      withSavedNotes(async () => {
        await api.deleteNoteEntry(path);
        setNotePins((pins) => updateNotePins(pins, vault, path));
        const keep = (t: OpenTab) => t.path !== path && !t.path.startsWith(path + "/");
        let remaining: OpenTab[] = [];
        setTabs((prev) => {
          remaining = prev.filter(keep);
          return remaining;
        });
        setActiveNotePath((current) =>
          remaining.some((t) => t.path === current) ? current : (remaining[0]?.path ?? null),
        );
        await refreshVault();
        void refreshSyncStatus();
      }),
    [withSavedNotes, refreshSyncStatus, refreshVault, vault, setNotePins],
  );

  const closeTab = useCallback(
    async (path: string) => {
      if (!(await saves.flush(path)) || saves.has(path)) return;
      let fallback: string | null = null;
      setTabs((prev) => {
        const remaining = prev.filter((t) => t.path !== path);
        fallback = remaining.at(-1)?.path ?? null;
        return remaining;
      });
      setActiveNotePath((current) => (current === path ? fallback : current));
    },
    [saves],
  );

  const handleReorderTabs = useCallback(
    (fromPath: string, toPath: string, position: "before" | "after") => {
      setTabs((prev) => reorderTabs(prev, fromPath, toPath, position));
    },
    [],
  );

  const handlePopOutNote = useCallback(
    (path: string, x?: number, y?: number) => {
      void (async () => {
        try {
          if (tabsRef.current.some((t) => t.path === path)) {
            const flushed = await saves.flush(path);
            if (!flushed) {
              notify("error", "Save failed. Resolve the save error before popping out this note.");
              return;
            }
          }
          await api.openNoteWindow(path, x, y);
          const name = stripNoteExtension(path.split(/[/\\]/).pop() ?? path);
          notify("info", `Opened "${name}" in a new window`);
        } catch (err) {
          notify("error", `Could not open note window: ${String(err)}`);
        }
      })();
    },
    [notify, saves],
  );

  const handleWikilinkClick = useCallback(
    (target: string) => {
      const match = findNoteByTarget(vaultTree, target);
      if (match) {
        void openNote(match.path);
      } else {
        void handleCreateNote(target);
      }
    },
    [handleCreateNote, openNote, vaultTree],
  );

  const resolveItems = useCallback(
    async (items: ConflictItem[], resolution: ConflictResolution) => {
      if (syncRunning.current || locked.current || !items.length) return;
      syncRunning.current = true;
      setIsSyncing(true);
      try {
        for (const item of items) {
          await api.resolveSyncConflict(item, resolution);
          setConflicts((current) => current.filter((c) => c.repoPath !== item.repoPath));
          if (resolution !== "keepLocal") await reloadVault([item.repoPath]);
        }
        setConflictModalOpen(false);
      } catch (error) {
        notify("error", String(error));
        return;
      } finally {
        syncRunning.current = false;
        setIsSyncing(false);
        void refreshSyncStatus();
      }
      await runSync();
    },
    [notify, refreshSyncStatus, reloadVault, runSync],
  );

  const handleResolveConflict = (item: ConflictItem, resolution: ConflictResolution) =>
    resolveItems([item], resolution);
  const handleResolveAllConflicts = (resolution: "keepLocal" | "keepRemote") =>
    resolveItems(
      conflicts.filter(
        (item) =>
          resolution !== "keepRemote" || item.repoPath !== "settings/terminal-profiles.json",
      ),
      resolution,
    );

  const cycleEditorMode = useCallback(() => {
    const order: EditorMode[] = ["edit", "split", "preview"];
    const next = order[(order.indexOf(settings.editorMode) + 1) % order.length];
    void updateSettings({ editorMode: next });
  }, [settings.editorMode, updateSettings]);

  const newNote = useCallback(() => {
    const stamp = new Date().toISOString().slice(0, 10);
    return handleCreateNote(`Untitled-${stamp}-${Math.floor(Math.random() * 90 + 10)}`);
  }, [handleCreateNote]);

  const findNotes = useCallback(() => {
    setMainView("notes");
    setSidebarOpen(true);
    setNoteSearchSeq((n) => n + 1);
  }, []);

  const toggleSidebar = useCallback(() => {
    if (mainView === "notes") setSidebarOpen((open) => !open);
    if (mainView === "terminal") setTerminalSidebarOpen((open) => !open);
  }, [mainView]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.defaultPrevented || e.isComposing) return;
      if (e.target instanceof Element && e.target.closest(".xterm, .screen-host, .ce-term-host")) {
        if (e.key === "`") {
          e.preventDefault();
          setMainView((v) => (v === "terminal" ? "notes" : "terminal"));
        }
        return;
      }
      const zoomAction = resolveZoomAction(e);
      if (zoomAction) {
        e.preventDefault();
        const next = applyZoomAction(zoomAction);
        showZoomToast(next);
        return;
      }
      const key = e.key.toLowerCase();
      const paletteShortcut = key === "k" || key === "p";
      const modalBlocking =
        Boolean(exitPrompt) ||
        Boolean(pendingCloseSession) ||
        (conflictModalOpen && conflicts.length > 0);
      if (locked.current || modalBlocking || (cmdOpen && !paletteShortcut)) {
        if (["w", "s", "n", "p", "k", "e", "b", "`"].includes(key)) e.preventDefault();
        return;
      }

      if (key === "`") {
        e.preventDefault();
        setMainView((v) => (v === "terminal" ? "notes" : "terminal"));
      } else if (paletteShortcut) {
        e.preventDefault();
        setCmdOpen((o) => !o);
      } else if (key === "b") {
        e.preventDefault();
        toggleSidebar();
      } else if (key === "e") {
        e.preventDefault();
        cycleEditorMode();
      } else if (key === "n") {
        e.preventDefault();
        void newNote();
      } else if (key === "f" && e.shiftKey) {
        e.preventDefault();
        findNotes();
      } else if (key === "s" && e.shiftKey) {
        e.preventDefault();
        void runSync();
      } else if (key === "s") {
        e.preventDefault();
        if (activeNotePath) void saves.flush(activeNotePath);
      } else if (key === "w" && activeNotePath && mainView === "notes") {
        e.preventDefault();
        closeTab(activeNotePath);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeNotePath,
    applyZoomAction,
    closeTab,
    cmdOpen,
    conflictModalOpen,
    conflicts.length,
    cycleEditorMode,
    exitPrompt,
    findNotes,
    mainView,
    newNote,
    pendingCloseSession,
    runSync,
    saves,
    showZoomToast,
    toggleSidebar,
  ]);

  // Sidebar resize drag
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      const clientX = e.clientX;
      cancelAnimationFrame(resizeRafRef.current);
      resizeRafRef.current = requestAnimationFrame(() => {
        const next = Math.min(440, Math.max(210, clientX - 46));
        setSidebarWidth(next);
      });
    };
    const onUp = () => {
      resizingRef.current = false;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
      cancelAnimationFrame(resizeRafRef.current);
    };
  }, []);

  const activeSidebarOpen = mainView === "terminal" ? terminalSidebarOpen : sidebarOpen;
  const showSidebar = shouldShowSidebar(mainView, activeSidebarOpen);

  const activeTab = useMemo(
    () => tabs.find((t) => t.path === activeNotePath) ?? null,
    [tabs, activeNotePath],
  );

  const revealNote = useCallback(
    async (path: string) => {
      await api.revealNoteInOs(path).catch((err) => notify("error", String(err)));
    },
    [notify],
  );

  const handleExportNote = useCallback(
    async (path: string, format: NoteExportFormat) => {
      const meta: Record<
        NoteExportFormat,
        { dialogTitle: string; filterName: string; label: string }
      > = {
        pdf: { dialogTitle: "Export Note as PDF", filterName: "PDF Document", label: "PDF" },
        txt: { dialogTitle: "Export Note as Plain Text", filterName: "Text File", label: "TXT" },
        docx: {
          dialogTitle: "Export Note as Word Document",
          filterName: "Word Document",
          label: "Word",
        },
      };
      const cfg = meta[format];
      try {
        const defaultName = suggestNoteExportFileName(path, format);
        const outputPath = await api.pickSaveFile(cfg.dialogTitle, defaultName, [
          { name: cfg.filterName, extensions: [format] },
        ]);
        if (!outputPath) return;

        const openTab = tabsRef.current.find((t) => t.path === path);
        const doc = openTab ? null : await api.readNote(path);
        const content = openTab ? openTab.content : (doc?.content ?? "");
        const title = openTab
          ? openTab.name
          : (doc?.name ?? stripNoteExtension(path.split(/[/\\]/).pop() ?? path));

        let savedPath: string;
        if (format === "pdf") {
          const html = buildNotePdfHtml({ title, content });
          savedPath = await api.exportNotePdf(html, outputPath);
        } else if (format === "txt") {
          const plain = renderNotePlainText(content);
          savedPath = await api.exportNoteTxt(plain, outputPath);
        } else {
          savedPath = await api.exportNoteDocx(title, content, outputPath);
        }
        const savedName = savedPath.split(/[/\\]/).pop() ?? defaultName;
        notify("success", `Exported "${savedName}"`);
      } catch (err) {
        notify("error", `${cfg.label} export failed: ${String(err)}`);
      }
    },
    [notify],
  );
  const searchTabs = searchingNotes ? tabs : null;
  const dirtyTabs = useMemo(
    () =>
      (searchTabs ?? [])
        .filter((t) => t.content !== t.savedContent)
        .map((t) => ({ path: t.path, content: t.content })),
    [searchTabs],
  );

  const handleOpenSearchMatch = useCallback(
    (path: string, line: number, query: string, matchCase: boolean) => {
      const id = ++jumpSeqRef.current;
      setPendingJump({ id, path, line, query, matchCase });
      void openNote(path);
    },
    [openNote],
  );

  const handleJumpHandled = useCallback((id: number) => {
    setPendingJump((prev) => (prev?.id === id ? null : prev));
  }, []);

  const activeStats = useMemo(
    () => (activeTab ? countWords(activeTab.content) : null),
    [activeTab?.content],
  );

  const syncIndicator = useMemo(() => {
    if (isSyncing) return "syncing" as const;
    if (conflicts.length || syncStatus?.pendingReviews || syncStatus?.scanFailed)
      return "error" as const;
    if (!syncStatus?.connected || !syncStatus?.repo) return "disconnected" as const;
    if (syncStatus.pendingLocalChanges > 0) return "pending" as const;
    return "synced" as const;
  }, [conflicts.length, isSyncing, syncStatus]);

  const commandPalette = {
    label: "Command palette",
    icon: Command,
    shortcut: "Ctrl+K",
    run: () => setCmdOpen(true),
  };
  const openSettings = { label: "Settings", icon: Settings, run: () => navigateTo("settings") };
  const changeZoom = (action: ZoomAction) => showZoomToast(applyZoomAction(action));

  return (
    <div className="app-shell" aria-busy={busy}>
      <AppContextMenu
        zoom={zoom}
        onZoom={changeZoom}
        actions={
          busy
            ? []
            : [
                commandPalette,
                { label: "Open notes", icon: FileText, run: () => navigateTo("notes") },
                { label: "Toggle scratchpad", icon: StickyNote, run: api.toggleScratchpadWindow },
                openSettings,
              ]
        }
      />
      <AppBackdrop config={backdrop.config} image={backdrop.image} />
      <TopBar
        busy={busy}
        systemMenu={{
          zoom,
          onZoom: changeZoom,
          files: [
            { label: "New note", icon: FilePlus2, shortcut: "Ctrl+N", run: newNote },
            { label: "Find notes", icon: Search, shortcut: "Ctrl+Shift+F", run: findNotes },
            {
              label: "Save note",
              icon: Save,
              shortcut: "Ctrl+S",
              disabled: !activeNotePath,
              run: () => {
                if (activeNotePath) saveNoteNow(activeNotePath);
              },
            },
            {
              label: "Open vault folder",
              icon: FolderOpen,
              disabled: !vault,
              run: () =>
                api.openFolderInExplorer(vault).catch((err) => notify("error", String(err))),
            },
            { label: "Open code editor", icon: FileCode2, run: openCodeEditor },
          ],
          view: [
            {
              label: showSidebar ? "Hide sidebar" : "Show sidebar",
              icon: showSidebar ? PanelLeftClose : PanelLeftOpen,
              shortcut: "Ctrl+B",
              disabled: !shouldShowSidebar(mainView, true),
              run: toggleSidebar,
            },
            {
              label: ribbonVisible ? "Hide left menu" : "Show left menu",
              icon: PanelLeft,
              run: () => setRibbonVisible((visible) => !visible),
            },
          ],
          application: [
            commandPalette,
            openSettings,
            { label: "Reload window…", icon: RotateCw, disabled: isSyncing, run: reloadWindow },
          ],
        }}
        config={topBarConfig}
        mainView={mainView}
        onNavigate={navigateTo}
        onUpdateConfig={updateTopBarConfig}
        usageMetrics={usageSnapshots[topBarConfig.aiUsageProvider]}
        visibleFields={usagePrefs.visibleFields}
        usageLoading={Boolean(usageLoadingByProvider[topBarConfig.aiUsageProvider])}
        usageError={usageErrors[topBarConfig.aiUsageProvider]}
        onOpenCommandPalette={commandPalette.run}
        onRefreshUsage={
          AI_USAGE_ENABLED && usageConnections.canRefresh(topBarConfig.aiUsageProvider)
            ? () => void refreshUsageProvider(topBarConfig.aiUsageProvider)
            : undefined
        }
      />

      <div className="app-body" inert={busy}>
        {ribbonVisible && (
          <ActivityRibbon
            menuItems={ribbonMenu}
            mainView={mainView}
            syncIndicator={syncIndicator}
            onSelectNotes={() => {
              if (mainView !== "notes") {
                navigateTo("notes");
              } else {
                setSidebarOpen((o) => !o);
              }
            }}
            onSelectMain={(view) => {
              if (view === "terminal" && mainView === "terminal") {
                setTerminalSidebarOpen((o) => !o);
              } else {
                navigateTo(view);
              }
            }}
          />
        )}

        {showSidebar && (
          <aside className="sidebar" style={{ width: sidebarWidth }}>
            {mainView === "notes" ? (
              <NoteTree
                pinnedNotes={pinnedNotes}
                onTogglePin={toggleNote}
                entries={vaultTree}
                onSearchMode={setSearchingNotes}
                dirtyTabs={dirtyTabs}
                activePath={activeNotePath}
                searchOpenSeq={noteSearchSeq}
                onOpenNote={openNote}
                onOpenSearchMatch={handleOpenSearchMatch}
                onCreateNote={handleCreateNote}
                onCreateFolder={handleCreateFolder}
                onRenameEntry={handleRenameEntry}
                onDeleteEntry={handleDeleteEntry}
                onRevealInOs={revealNote}
                onExportNote={handleExportNote}
                onPopOutNote={handlePopOutNote}
              />
            ) : (
              <Suspense fallback={null}>
                <TerminalSidebar
                  work={work}
                  vault={vault}
                  ides={ides}
                  aiLaunchers={aiLaunchers}
                  focusRequest={terminalFocusReq}
                  onCloseSession={closeTerminalSession}
                  onOpenExplorer={(path) => {
                    void api
                      .openFolderInExplorer(path)
                      .catch((err) => notify("error", String(err)));
                  }}
                  onOpenExternalTerminal={(path) => {
                    void api
                      .openExternalTerminal(path)
                      .catch((err) => notify("error", String(err)));
                  }}
                  onOpenCodeEditor={(path) => {
                    void api
                      .openCodeEditorWindow(path)
                      .catch((err) => notify("error", String(err)));
                  }}
                  activeGitRoot={terminalGitRoot}
                  onOpenGit={(path) => {
                    setTerminalFile(null);
                    work.setActive("");
                    setTerminalGitRoot(path);
                  }}
                  onOpenIde={(path, ide) => {
                    void api
                      .openFolderInIde(path, ide.command, ide.args)
                      .catch((err) => notify("error", String(err)));
                  }}
                  onOpenIdeSettings={showIdeSettings}
                  onCopyPath={(path) => {
                    void navigator.clipboard
                      .writeText(path)
                      .then(() => notify("info", "Path copied to clipboard"))
                      .catch(() => notify("error", "Could not copy path"));
                  }}
                  onNewProfile={() => setOpenNewProfile(true)}
                  activeRelPath={terminalFile?.relPath}
                  onOpenFilePreview={(root, relPath) => setTerminalFile({ root, relPath })}
                  onCloseFilePreview={() => setTerminalFile(null)}
                  onCompareEnv={(root) => setFileViewReq({ root, relPath: ".env", mode: "env" })}
                  onLaunchAiCli={launchAiCli}
                />
              </Suspense>
            )}
            <div
              className="sidebar-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                resizingRef.current = true;
              }}
            />
          </aside>
        )}

        <main className="main-pane">
          {mainView === "notes" && (
            <>
              <TabBar
                tabs={tabs}
                activePath={activeNotePath}
                editorMode={settings.editorMode}
                onSelectTab={openNote}
                onCloseTab={closeTab}
                onReorderTabs={handleReorderTabs}
                onPopOutNote={handlePopOutNote}
                onChangeEditorMode={(mode) => void updateSettings({ editorMode: mode })}
              />
              <NoteEditor
                tab={activeTab}
                editorMode={settings.editorMode}
                fontSize={settings.fontSize}
                pendingJump={pendingJump}
                onJumpHandled={handleJumpHandled}
                onChangeContent={handleNoteContentChange}
                onSaveNow={saveNoteNow}
                onWikilinkClick={handleWikilinkClick}
                onExternalLinkClick={(url) => void api.openExternalUrl(url)}
                onRevealInOs={(p) => void api.revealNoteInOs(p)}
                onCreateFirstNote={() => void handleCreateNote("Quick Note")}
                onOpenCommandPalette={() => setCmdOpen(true)}
              />
            </>
          )}

          <Suspense fallback={null}>
            {mainView === "apps" && <Apps work={work} />}
            {mainView === "bookmarks" && (
              <BookmarksPage
                bookmarks={bookmarks}
                syncConnected={Boolean(syncStatus?.connected)}
                hasSyncRepo={Boolean(syncStatus?.repo)}
                onChangeBookmarks={setBookmarks}
                onOpenUrl={(url) => {
                  void api.openExternalUrl(url).catch((err) => notify("error", String(err)));
                }}
                onOpenSync={() => setMainView("sync")}
                onNotify={notify}
              />
            )}
            {mainView === "monitor" && (
              <Monitor
                visibility={monitorVisibility}
                barPosition={monitorBarPosition}
                onChangeBarPosition={setMonitorBarPosition}
                onToggleItem={toggleMonitorItem}
                onShowAll={showAllMonitorItems}
                onOpenApiUrl={(url) => {
                  setPendingApiUrl({ url, seq: Date.now() });
                  setMediaTool("api-client");
                  setMainView("tools");
                }}
                onNotify={notify}
              />
            )}
            {mainView === "screenshot" && (
              <ScreenshotPage
                onNotify={notify}
                initialPreviewId={pendingScreenshotPreviewId}
                onConsumedPreviewId={() => setPendingScreenshotPreviewId(null)}
                onEditImage={(filePath) => {
                  setEditorImagePath(filePath);
                  setMediaTool("image-editor");
                  setMainView("tools");
                }}
              />
            )}
            {mainView === "tools" && (
              <MediaPage
                initialTool={mediaTool}
                initialEditorImagePath={editorImagePath}
                onConsumedEditorImagePath={() => setEditorImagePath(null)}
                pendingApiUrl={pendingApiUrl}
                initialPdfTab={pdfTab}
                utilTab={utilRoute.tab}
                utilTool={utilRoute.tool}
                onSelectTool={setMediaTool}
                onNotify={notify}
              />
            )}
            {AI_USAGE_ENABLED && mainView === "usage" && (
              <Usage
                prefs={usagePrefs}
                keys={usageConnections.keys}
                disconnectedCli={usageConnections.disconnectedCli}
                error={usageConnections.error}
                onChangeConnection={changeUsageConnection}
                topBarProvider={topBarConfig.aiUsageProvider}
                showInTopBar={topBarConfig.showAiUsage}
                snapshots={usageSnapshots}
                errors={usageErrors}
                loadingByProvider={usageLoadingByProvider}
                checkedAt={usageCheckedAt}
                alertConfig={aiAlertConfig}
                onUpdateAlertConfig={updateAiAlertConfig}
                onRefreshProvider={refreshUsageProvider}
                onRefreshAll={refreshConnectedUsage}
                onToggleProvider={toggleUsageProvider}
                onToggleField={toggleUsageField}
                onResetPrefs={resetUsagePrefs}
                onSelectTopBarProvider={(id) => updateTopBarConfig({ aiUsageProvider: id })}
                onToggleShowInTopBar={() =>
                  updateTopBarConfig({ showAiUsage: !topBarConfig.showAiUsage })
                }
              />
            )}
            {SCHEDULED_JOBS_ENABLED && mainView === "jobs" && <Jobs work={work} vault={vault} />}
            {work.sessions.length > 0 && (
              <Console
                work={work}
                visible={mainView === "terminal" && !terminalFile && !terminalGitRoot && hasActiveSession}
                theme={settings.theme}
                look={appearance.look}
                onCloseSession={closeTerminalSession}
                onOpenFileLink={(root, relPath, line, col) =>
                  setFileViewReq({ root, relPath, line, col, mode: "file" })
                }
                onSessionComplete={handleSessionComplete}
              />
            )}
            {mainView === "terminal" && terminalFile && (
              <Suspense fallback={null}>
                <ProjectFileViewer
                  onIdeSettings={showIdeSettings}
                  key={terminalFile.relPath}
                  inline
                  request={terminalFile}
                  ides={ides}
                  onClose={() => setTerminalFile(null)}
                  onNotify={notify}
                />
              </Suspense>
            )}
            {mainView === "terminal" && terminalGitRoot && !terminalFile && (
              <Suspense fallback={null}>
                <ProjectGitView
                  root={terminalGitRoot}
                  roots={work.roots}
                  onSelectRoot={(nextRoot) => {
                    work.setSelectedRoot(nextRoot);
                    setTerminalGitRoot(nextRoot);
                  }}
                  onClose={() => setTerminalGitRoot(null)}
                  onOpenFile={(root, relPath) => setTerminalFile({ root, relPath })}
                  onOpenCodeEditor={(path) => {
                    void api
                      .openCodeEditorWindow(path)
                      .catch((err) => notify("error", String(err)));
                  }}
                  onNotify={notify}
                />
              </Suspense>
            )}
            {mainView === "terminal" && !terminalFile && !terminalGitRoot && !hasActiveSession && (
              <Projects
                work={work}
                vault={vault}
                openNewProfile={openNewProfile}
                onConsumeNewProfile={consumeNewProfile}
                onOpenGit={(path) => {
                  setTerminalFile(null);
                  work.setActive("");
                  setTerminalGitRoot(path);
                }}
              />
            )}
            {mainView === "sync" && (
              <SyncPanel
                syncStatus={syncStatus}
                settings={settings}
                githubClientId={settings.githubClientId}
                isSyncing={isSyncing}
                lastReport={lastSyncReport}
                conflicts={conflicts}
                onRefreshStatus={async () => {
                  await refreshSyncStatus();
                }}
                onSyncNow={runSync}
                onApplySettings={async (next) => {
                  await updateSettings(next);
                }}
                onApplyDesktopPreferences={async (next) => {
                  const saved = await api.saveDesktopPreferences(next);
                  applyDesktopPreferencesToState(saved, true);
                }}
                onResolveConflict={handleResolveConflict}
                onNotify={notify}
                onOpenSettings={() => setMainView("settings")}
              />
            )}

            {mainView === "settings" && (
              <SettingsPanel
                {...appearance}
                settings={settings}
                appOpacity={appOpacity}
                onSetAppOpacity={setAppOpacity}
                onResetAppOpacity={resetAppOpacity}
                backdrop={backdrop}
                zoom={zoom}
                onZoomIn={() => showZoomToast(zoomIn())}
                onZoomOut={() => showZoomToast(zoomOut())}
                onResetZoom={() => showZoomToast(resetZoom())}
                onSetZoom={(v) => showZoomToast(setZoom(v))}
                ribbonMenu={ribbonMenu}
                onChangeRibbonMenu={setRibbonMenu}
                topBarConfig={topBarConfig}
                onUpdateTopBarConfig={updateTopBarConfig}
                pillConfig={pillConfig}
                onUpdatePillConfig={handleUpdatePillConfig}
                onResetPillPosition={handleResetPillPosition}
                onSnapPillPosition={handleSnapPillPosition}
                autostartEnabled={autostartEnabled}
                autostartBusy={autostartBusy}
                onToggleAutostart={handleToggleAutostart}
                activeVaultDir={vault}
                ides={ides}
                onChangeIdes={setIdes}
                aiLaunchers={aiLaunchers}
                onChangeAiLaunchers={setAiLaunchers}
                osNotifyEnabled={osNotifyEnabled}
                onChangeOsNotifyEnabled={setOsNotifyEnabled}
                clipboardSecretMode={clipboardSecretMode}
                onChangeClipboardSecretMode={setClipboardSecretMode}
                scratchpadShortcut={scratchpadShortcut}
                onChangeScratchpadShortcut={setScratchpadShortcut}
                openIdeSettings={openIdeSettings}
                onConsumeOpenIdeSettings={consumeOpenIdeSettings}
                onUpdateSettings={updateSettings}
                onOpenVaultInExplorer={() => {
                  if (vault) {
                    void api.openFolderInExplorer(vault);
                  }
                }}
              />
            )}
          </Suspense>
        </main>
      </div>

      <StatusBar
        busy={busy}
        osLabel={syncStatus?.currentOsLabel ?? localOsLabel}
        wordCount={mainView === "notes" && activeStats ? activeStats.words : null}
        lineCount={mainView === "notes" && activeStats ? activeStats.lines : null}
        saveFailed={activeTab?.saveFailed}
        isDirty={Boolean(activeTab && activeTab.content !== activeTab.savedContent)}
        isSyncing={isSyncing}
        syncStatus={syncStatus}
        monitorVisibility={monitorVisibility}
        monitorPosition={monitorBarPosition}
        onOpenMonitor={() => setMainView("monitor")}
        reviews={Math.max(conflicts.length, syncStatus?.pendingReviews ?? 0)}
        onSyncClick={() => void runSync()}
        onOpenSyncPanel={() =>
          conflicts.length ? setConflictModalOpen(true) : setMainView("sync")
        }
      />

      {cmdOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            projects={commandProjects}
            activeRoot={work.selectedRoot || work.roots[0] || ""}
            onRun={runShell}
            extra={extra}
            open={cmdOpen}
            notes={vaultTree}
            theme={settings.theme}
            onClose={() => setCmdOpen(false)}
            onOpenNote={(p) => void openNote(p)}
            onOpenProjectFile={(root, relPath, line) =>
              setFileViewReq({ root, relPath, line, mode: "file" })
            }
            onOpenUtility={(tab, tool) => {
              setUtilRoute({ tab, tool: tool ?? "json" });
              setMediaTool("dev-utilities");
              setMainView("tools");
            }}
            onCreateNote={(title) => void handleCreateNote(title)}
            onSyncNow={() => void runSync()}
            onOpenSyncPanel={() => setMainView("sync")}
            onOpenSettings={() => setMainView("settings")}
            onToggleTheme={() =>
              void updateSettings({
                theme: nextTheme(settings.theme),
              })
            }
            onToggleSidebar={toggleSidebar}
            onCycleEditorMode={cycleEditorMode}
          />
        </Suspense>
      )}

      {fileViewReq && (
        <Suspense fallback={null}>
          <ProjectFileViewer
            onIdeSettings={showIdeSettings}
            request={fileViewReq}
            ides={ides}
            onClose={() => setFileViewReq(null)}
            onNotify={notify}
          />
        </Suspense>
      )}

      {conflictModalOpen && conflicts.length > 0 && (
        <Suspense fallback={null}>
          <ConflictResolverModal
            conflicts={conflicts}
            resolving={busy || isSyncing}
            onResolveOne={(item, res) => void handleResolveConflict(item, res)}
            onResolveAll={(res) => void handleResolveAllConflicts(res)}
            onOpenSyncPanel={() => {
              setConflictModalOpen(false);
              setMainView("sync");
            }}
            onDismiss={() => setConflictModalOpen(false)}
          />
        </Suspense>
      )}

      {pendingCloseSession && (
        <Suspense fallback={null}>
          <TerminalRemoveConfirmModal
            title="Close terminal session?"
            description="This session is still running. Closing it will stop all running commands in its terminals."
            targetName={pendingCloseSession.name}
            targetDetail={
              pendingCloseSession.root ||
              pendingCloseSession.panes
                .map((p) => p.cwd)
                .filter(Boolean)
                .join(" · ") ||
              "Running terminal"
            }
            targetIcon={<SquareTerminal size={15} />}
            confirmLabel="Stop & close"
            onCancel={() => setPendingCloseSession(null)}
            onConfirm={() => {
              const target = pendingCloseSession;
              setPendingCloseSession(null);
              performCloseTerminalSession(target);
            }}
          />
        </Suspense>
      )}

      <DialogHost />
      {exitPrompt && (
        <Suspense fallback={null}>
          <ExitConfirmModal
            pending={exitPrompt}
            saving={exitSaving}
            error={exitError}
            onSaveAndExit={(alsoSync) => void handleSaveAndExit(alsoSync)}
            onExitWithoutSaving={() => void api.confirmExitApp()}
            onCancel={() => {
              if (!exitSaving) {
                setExitPrompt(null);
                setExitError(null);
              }
            }}
          />
        </Suspense>
      )}

      {(busy || toasts.length > 0) && (
        <div className="toast-stack" role="status" aria-live="polite">
          {busy && (
            <div className="toast-item">
              {isSyncing ? "Syncing with GitHub…" : "Updating vault…"}
            </div>
          )}
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.kind}`}>
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
