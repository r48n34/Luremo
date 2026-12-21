import { useLook, nextTheme } from "./lib/appearance";
import { lazy, Suspense } from "react";
import { tools, useWorkbench, blankPane } from "./lib/workbench";
import { AppWindow, SquareTerminal, Clock3 } from "lucide-react";
import type { CommandItem } from "./components/CommandPalette/CommandPalette";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityRibbon } from "./components/Layout/ActivityRibbon";
import { StatusBar } from "./components/Layout/StatusBar";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { TopBar } from "./components/Layout/TopBar";
import { setMonitorPollingEnabled } from "./lib/monitorStore";
import {
  getHomeTargetLabel,
  MONITOR_ITEMS,
  shouldShowSidebar,
  useAiUsagePrefs,
  useHomeTarget,
  useMonitorBarPosition,
  useMonitorVisibility,
  useRibbonMenu,
  useTopBarConfig,
  type AiProviderId,
  type UsageMetric,
} from "./lib/preferences";
import { NoteEditor } from "./components/Notes/NoteEditor";
import { NoteTree } from "./components/Notes/NoteTree";
import { TabBar } from "./components/Notes/TabBar";
import { createNoteSaves, renamedPath } from "./lib/noteSaves";
import { findNoteByTarget, reorderTabs } from "./lib/noteDrag";
import { stripNoteExtension } from "./lib/noteFormat";
import { countWords } from "./lib/markdown";
import { api } from "./lib/tauri";
import { collectExitPendingItems, type ExitPendingSummary } from "./lib/exitGuard";
import type {
  AppSettings,
  ConflictItem,
  ConflictResolution,
  EditorMode,
  FolderBookmark,
  FolderBookmarkStatus,
  MainView,
  OpenTab,
  OsKind,
  SidebarView,
  SyncReport,
  SyncStatusSummary,
  ToastMessage,
  VaultEntry,
} from "./types";

const Console = lazy(() => import("./components/Tools/Console"));
const Apps = lazy(() =>
  import("./components/Tools/AppsPage").then((m) => ({ default: m.Apps })),
);
const Usage = lazy(() =>
  import("./components/Tools/UsagePage").then((m) => ({ default: m.Usage })),
);
const Monitor = lazy(() =>
  import("./components/Tools/Dashboard").then((m) => ({ default: m.Monitor })),
);
const Projects = lazy(() =>
  import("./components/Tools/Projects").then((m) => ({ default: m.Projects })),
);
const Jobs = lazy(() =>
  import("./components/Tools/Projects").then((m) => ({ default: m.Jobs })),
);
const SyncPanel = lazy(() =>
  import("./components/Sync/SyncPanel").then((m) => ({ default: m.SyncPanel })),
);
const SettingsPanel = lazy(() =>
  import("./components/Settings/SettingsPanel").then((m) => ({ default: m.SettingsPanel })),
);
const FolderPanel = lazy(() =>
  import("./components/Folders/FolderPanel").then((m) => ({ default: m.FolderPanel })),
);
const FolderModal = lazy(() =>
  import("./components/Folders/FolderModal").then((m) => ({ default: m.FolderModal })),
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
const ConflictResolverModal = lazy(() =>
  import("./components/Sync/ConflictResolverModal").then((m) => ({
    default: m.ConflictResolverModal,
  })),
);
const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  editorMode: "split",
  fontSize: 15,
  defaultEditor: "code",
  vaultPath: null,
  minimizeToTray: false,
  closeBehavior: "saveAndClose",
  autoSyncOnStart: false,
  autoSyncIntervalSecs: 0,
  githubClientId: "",
  bookmarks: [],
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
  const [vaultTree, setVaultTree] = useState<VaultEntry[]>([]);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeNotePath, setActiveNotePath] = useState<string | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(264);
  const [sidebarView, setSidebarView] = useState<SidebarView>("notes");
  const [foldersFocused, setFoldersFocused] = useState(false);
  const [mainView, setMainView] = useState<MainView>("notes");

  useEffect(() => {
    setFoldersFocused(false);
  }, [mainView]);

  const [cmdOpen, setCmdOpen] = useState(false);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [editingBookmark, setEditingBookmark] = useState<FolderBookmark | null>(null);
  const [bookmarkStatuses, setBookmarkStatuses] = useState<Record<string, FolderBookmarkStatus>>(
    {},
  );

  const [syncStatus, setSyncStatus] = useState<SyncStatusSummary | null>(null);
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
  const settingsInFlightRef = useRef(0);
  const pendingSettingsRef = useRef<AppSettings | null>(null);
  const locked = useRef(false);
  const resizingRef = useRef(false);

  const notify = useCallback((kind: "info" | "success" | "error", text: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const appearance = useLook(settings.theme);
  const { menu: ribbonMenu, setMenu: setRibbonMenu } = useRibbonMenu();
  const { homeTarget, setHomeTarget } = useHomeTarget();
  const { config: topBarConfig, updateConfig: updateTopBarConfig } = useTopBarConfig();
  const {
    prefs: usagePrefs,
    toggleProvider: toggleUsageProvider,
    toggleField: toggleUsageField,
    reset: resetUsagePrefs,
  } = useAiUsagePrefs();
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
  const [usageSnapshots, setUsageSnapshots] = useState<Partial<Record<AiProviderId, UsageMetric[]>>>(
    {},
  );
  const [usageErrors, setUsageErrors] = useState<Partial<Record<AiProviderId, string>>>({});
  const [usageLoadingByProvider, setUsageLoadingByProvider] = useState<
    Partial<Record<AiProviderId, boolean>>
  >({});

  const handleUsageUpdate = useCallback((provider: AiProviderId, metrics: UsageMetric[]) => {
    setUsageSnapshots((prev) => ({ ...prev, [provider]: metrics }));
    setUsageErrors((prev) => {
      if (!(provider in prev)) return prev;
      const next = { ...prev };
      delete next[provider];
      return next;
    });
  }, []);

  const handleUsageClear = useCallback((provider: AiProviderId) => {
    setUsageSnapshots((prev) => {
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

  const refreshTopBarUsage = useCallback(async () => {
    const provider = topBarConfig.aiUsageProvider;
    setUsageLoadingByProvider((prev) => ({ ...prev, [provider]: true }));
    try {
      const metrics = await invoke<UsageMetric[]>("read_usage", { provider });
      handleUsageUpdate(provider, metrics);
    } catch (err) {
      setUsageErrors((prev) => ({ ...prev, [provider]: String(err) }));
    } finally {
      setUsageLoadingByProvider((prev) => ({ ...prev, [provider]: false }));
    }
  }, [handleUsageUpdate, topBarConfig.aiUsageProvider]);

  const handleGoHome = useCallback(() => {
    if (homeTarget === "notes") {
      setFoldersFocused(false);
      setMainView("notes");
      setSidebarView("notes");
      setSidebarOpen(true);
    } else if (homeTarget === "folders") {
      setSidebarView("folders");
      setSidebarOpen(true);
      setFoldersFocused(true);
    } else {
      setFoldersFocused(false);
      setMainView(homeTarget);
    }
  }, [homeTarget]);

  const work = useWorkbench(setMainView, notify);
  const folders = useMemo(
    () =>
      Array.from(
        new Set(
          Object.values(bookmarkStatuses).flatMap((b) =>
            b.exists && b.resolvedPath ? [b.resolvedPath] : [],
          ),
        ),
      ),
    [bookmarkStatuses],
  );
  const vault = syncStatus?.vaultDir ?? "";
  const runShell = (cwd: string, command = "") =>
    work.start({
      id: crypto.randomUUID(),
      name: cwd.split(/[\\/]/).pop() || cwd,
      split: false,
      panes: [{ ...blankPane(cwd), command }],
    });
  const extra: CommandItem[] = cmdOpen
    ? [
        ...tools.map(({ id, name, icon: Icon }) => ({
          id,
          section: "Sync & App" as const,
          title: name,
          icon: <Icon size={15} />,
          searchText: name,
          run: () => setMainView(id),
        })),
        ...work.apps.map((a) => ({
          id: a.id,
          section: "Sync & App" as const,
          title: "Launch " + a.name,
          subtitle: a.path,
          icon: <AppWindow size={15} />,
          searchText: "launch app " + a.name,
          run: () => work.launch(a),
        })),
        ...work.profiles.map((p) => ({
          id: p.id,
          section: "Sync & App" as const,
          title: "Start " + p.name,
          subtitle: p.panes.map((x) => x.name).join(" · "),
          icon: <SquareTerminal size={15} />,
          searchText: "terminal profile " + p.name,
          run: () => work.start(p),
        })),
        ...work.jobs.map((j) => ({
          id: j.id,
          section: "Sync & App" as const,
          title: "Run job " + j.name,
          subtitle: j.pane.command,
          icon: <Clock3 size={15} />,
          searchText: "run job " + j.name,
          run: () => {
            const id = work.run(j);
            if (id) work.showOutput(id);
          },
        })),
      ]
    : [];
  const currentOs: OsKind = syncStatus?.currentOs ?? "windows";

  const refreshBookmarkStatuses = useCallback(async (bookmarks: FolderBookmark[]) => {
    try {
      const list = await api.checkBookmarkPaths(bookmarks);
      const map: Record<string, FolderBookmarkStatus> = {};
      for (const s of list) {
        map[s.id] = s;
      }
      setBookmarkStatuses(map);
    } catch {
      // ignore path check errors
    }
  }, []);

  const refreshVault = useCallback(async () => {
    const tree = await api.getVaultTree();
    setVaultTree(tree);
    return tree;
  }, []);

  const refreshSyncStatus = useCallback(async () => {
    try {
      const status = await api.getSyncStatus();
      setSyncStatus(status);
      return status;
    } catch {
      return null;
    }
  }, []);

  // A status check scans the vault. Batch bursts of successful saves.
  const statusTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(statusTimer.current), []);

  const saves = useMemo(
    () =>
      createNoteSaves(
        async (path, content) => {
          const saved = await api.saveNote(path, content);
          setTabs((prev) =>
            prev.map((t) =>
              t.path === path
                ? { ...t, savedContent: content, modifiedAt: saved.modifiedAt, saveFailed: false }
                : t,
            ),
          );
          window.clearTimeout(statusTimer.current);
          statusTimer.current = window.setTimeout(() => void refreshSyncStatus(), 250);
        },
        (path, error) => {
          setTabs((prev) => prev.map((t) => (t.path === path ? { ...t, saveFailed: true } : t)));
          notify("error", `Could not save ${path}: ${String(error)}`);
        },
      ),
    [notify, refreshSyncStatus],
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
    let unlisten: (() => void) | undefined;
    void listen("rbox-close-save-request", async () => {
      const current = closeStateRef.current;
      if (current.exitPromptOpen) return;
      const pending = collectExitPendingItems({
        tabs: current.tabs,
        settingsSaveFailed: current.settingsSaveFailed,
        settingsSaving: settingsInFlightRef.current > 0,
        syncConnected: Boolean(current.syncStatus?.connected),
        pendingLocalChanges: current.syncStatus?.pendingLocalChanges ?? 0,
      });
      if (!pending.hasAny) {
        await api.confirmExitApp();
        return;
      }
      setExitError(null);
      setExitPrompt(pending);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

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
        if (pendingSettingsRef.current) {
          await api.saveSettings(pendingSettingsRef.current);
          setSettings(pendingSettingsRef.current);
          pendingSettingsRef.current = null;
          setSettingsSaveFailed(false);
        }
        if (alsoSync && syncStatus?.connected) {
          const report = await api.syncNow();
          setLastSyncReport(report);
          setConflicts(report.conflicts);
          if (report.status === "conflicts") {
            setExitPrompt(null);
            setConflictModalOpen(true);
            notify("info", report.message);
            return;
          }
          if (report.status === "error") {
            setExitError(report.message || "GitHub sync failed before closing.");
            return;
          }
          await refreshSyncStatus();
        }
        await api.confirmExitApp();
      } catch (err) {
        setExitError(String(err));
      } finally {
        setExitSaving(false);
      }
    },
    [notify, refreshSyncStatus, saves, syncStatus?.connected],
  );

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
      const existing = tabs.find((t) => t.path === path);
      if (existing) {
        setActiveNotePath(path);
        return;
      }
      try {
        const doc = await api.readNote(path);
        setTabs((prev) =>
          prev.some((t) => t.path === doc.path)
            ? prev
            : [
                ...prev,
                {
                  path: doc.path,
                  name: doc.name,
                  content: doc.content,
                  savedContent: doc.content,
                  modifiedAt: doc.modifiedAt,
                },
              ],
        );
        setActiveNotePath(doc.path);
      } catch (err) {
        notify("error", `Could not open note: ${String(err)}`);
      }
    },
    [tabs, notify],
  );

  const reloadOpenTabsFromDisk = useCallback(async () => {
    const updated = await Promise.all(
      tabs.map(async (tab) => {
        try {
          const fresh = await api.readNote(tab.path);
          return { ...fresh, savedContent: fresh.content };
        } catch (err) {
          if (String(err).startsWith("Not found:")) return null;
          notify("error", String(err));
          return tab;
        }
      }),
    );
    const alive = updated.filter((tab) => tab !== null);
    setTabs(alive);
    setActiveNotePath((path) =>
      alive.some((t) => t.path === path) ? path : (alive[0]?.path ?? null),
    );
  }, [tabs, notify]);

  const reloadVault = useCallback(async () => {
    await reloadOpenTabsFromDisk();
    await refreshVault();
    const freshSettings = await api.getSettings();
    setSettings(freshSettings);
    await refreshBookmarkStatuses(freshSettings.bookmarks);
  }, [refreshBookmarkStatuses, refreshVault, reloadOpenTabsFromDisk]);

  const syncVault = useCallback(async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      const report = await api.syncNow();
      setLastSyncReport(report);
      setConflicts(report.conflicts);

      if (report.status === "conflicts") {
        setConflictModalOpen(true);
        notify("info", report.message);
      } else {
        setConflictModalOpen(false);
        if (report.pulledCount > 0 || report.deletedLocalCount > 0) {
          await reloadVault();
        }
        notify("success", report.message);
      }
      await refreshSyncStatus();
    } catch (err) {
      notify("error", String(err));
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing, notify, refreshSyncStatus, reloadVault]);

  const runSync = useCallback(() => withSavedNotes(syncVault), [withSavedNotes, syncVault]);

  const runSyncRef = useRef(runSync);
  useEffect(() => {
    runSyncRef.current = runSync;
  }, [runSync]);

  // Scheduled interval auto-sync (minutes to hours)
  useEffect(() => {
    if (!syncStatus?.connected || settings.autoSyncIntervalSecs < 60) return;
    const intervalMs = settings.autoSyncIntervalSecs * 1000;
    const timer = window.setInterval(() => {
      if (locked.current || isSyncing || conflicts.length > 0 || exitPrompt) return;
      void runSyncRef.current();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [conflicts.length, exitPrompt, isSyncing, settings.autoSyncIntervalSecs, syncStatus?.connected]);

  // Initial fast boot
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [loadedSettings, tree, status] = await Promise.all([
          api.getSettings(),
          api.getVaultTree(),
          api.getSyncStatus(),
        ]);
        if (!active) return;
        setSettings(loadedSettings);
        setVaultTree(tree);
        setSyncStatus(status);
        void refreshBookmarkStatuses(loadedSettings.bookmarks);

        const initial = findNoteByTarget(tree, "Welcome") ?? findFirstNote(tree);
        if (initial) {
          const doc = await api.readNote(initial.path);
          if (!active) return;
          setTabs([
            {
              path: doc.path,
              name: doc.name,
              content: doc.content,
              savedContent: doc.content,
              modifiedAt: doc.modifiedAt,
            },
          ]);
          setActiveNotePath(doc.path);
        }

        if (loadedSettings.autoSyncOnStart && status.connected && status.repo) {
          setSyncOnBoot(true);
        }
      } catch (err) {
        notify("error", `Startup error: ${String(err)}`);
      }
    })();
    return () => {
      active = false;
    };
  }, [notify, refreshBookmarkStatuses, refreshSyncStatus, refreshVault]);

  useEffect(() => {
    if (!syncOnBoot) return;
    setSyncOnBoot(false);
    void runSync();
  }, [syncOnBoot, runSync]);

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const next: AppSettings = { ...settings, ...patch };
      const persist = async () => {
        setSettings(next);
        settingsInFlightRef.current += 1;
        try {
          await api.saveSettings(next);
          pendingSettingsRef.current = null;
          setSettingsSaveFailed(false);
        } catch (err) {
          pendingSettingsRef.current = next;
          setSettingsSaveFailed(true);
          notify("error", `Failed saving settings: ${String(err)}`);
          return;
        } finally {
          settingsInFlightRef.current = Math.max(0, settingsInFlightRef.current - 1);
        }
        if (patch.bookmarks) await refreshBookmarkStatuses(next.bookmarks);
        if (patch.vaultPath !== undefined) {
          setTabs([]);
          setActiveNotePath(null);
          setVaultTree([]);
          await refreshVault();
        }
        void refreshSyncStatus();
      };
      if (patch.vaultPath !== undefined) await withSavedNotes(persist);
      else await persist();
    },
    [settings, notify, refreshBookmarkStatuses, refreshSyncStatus, refreshVault, withSavedNotes],
  );

  const handleNoteContentChange = useCallback(
    (path: string, content: string) => {
      if (locked.current) return;
      saves.schedule(path, content);
      setTabs((prev) =>
        prev.map((t) => (t.path === path ? { ...t, content, saveFailed: false } : t)),
      );
    },
    [saves],
  );

  const handleCreateNote = useCallback(
    async (relPath: string, initialContent?: string) => {
      try {
        const doc = await api.createNote(relPath);
        let content = doc.content;
        let modifiedAt = doc.modifiedAt;
        if (typeof initialContent === "string" && initialContent !== doc.content) {
          const saved = await api.saveNote(doc.path, initialContent);
          content = initialContent;
          modifiedAt = saved.modifiedAt;
        }
        await refreshVault();
        setMainView("notes");
        setTabs((prev) => [
          ...prev.filter((t) => t.path !== doc.path),
          {
            path: doc.path,
            name: doc.name,
            content,
            savedContent: content,
            modifiedAt,
          },
        ]);
        setActiveNotePath(doc.path);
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
    [withSavedNotes, refreshSyncStatus, refreshVault],
  );

  const handleDeleteEntry = useCallback(
    (path: string) =>
      withSavedNotes(async () => {
        await api.deleteNoteEntry(path);
        const keep = (t: OpenTab) => t.path !== path && !t.path.startsWith(path + "/");
        const remaining = tabs.filter(keep);
        setTabs((prev) => prev.filter(keep));
        setActiveNotePath((current) =>
          remaining.some((t) => t.path === current) ? current : (remaining[0]?.path ?? null),
        );
        await refreshVault();
        void refreshSyncStatus();
      }),
    [tabs, withSavedNotes, refreshSyncStatus, refreshVault],
  );

  const closeTab = useCallback(
    async (path: string) => {
      if (!(await saves.flush(path)) || saves.has(path)) return;
      const fallback = tabs.filter((t) => t.path !== path).at(-1)?.path ?? null;
      setTabs((prev) => prev.filter((t) => t.path !== path));
      setActiveNotePath((current) => (current === path ? fallback : current));
    },
    [saves, tabs],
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
          if (tabs.some((t) => t.path === path)) {
            await saves.flush(path);
          }
          await api.openNoteWindow(path, x, y);
          const name = stripNoteExtension(path.split(/[/\\]/).pop() ?? path);
          notify("info", `Opened "${name}" in a new window`);
        } catch (err) {
          notify("error", `Could not open note window: ${String(err)}`);
        }
      })();
    },
    [notify, saves, tabs],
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

  // OS Folder Navigation actions
  const resolveBookmarkPath = useCallback(
    (b: FolderBookmark): string | null => {
      return currentOs === "windows" ? b.paths.windows : (b.paths.macos ?? b.paths.windows);
    },
    [currentOs],
  );

  const openBookmarkInExplorer = useCallback(
    async (b: FolderBookmark) => {
      const p = resolveBookmarkPath(b);
      if (!p) {
        setEditingBookmark(b);
        setFolderModalOpen(true);
        notify("info", `Assign a ${currentOs} path for "${b.name}" first.`);
        return;
      }
      try {
        await api.openFolderInExplorer(p);
      } catch (err) {
        notify("error", String(err));
      }
    },
    [currentOs, notify, resolveBookmarkPath],
  );

  const openBookmarkInTerminal = useCallback(
    async (b: FolderBookmark) => {
      const p = resolveBookmarkPath(b);
      if (!p) {
        notify("error", `No ${currentOs} path assigned for "${b.name}".`);
        return;
      }
      try {
        await api.openFolderInTerminal(p);
      } catch (err) {
        notify("error", String(err));
      }
    },
    [currentOs, notify, resolveBookmarkPath],
  );

  const openBookmarkInEditor = useCallback(
    async (b: FolderBookmark) => {
      const p = resolveBookmarkPath(b);
      if (!p) {
        notify("error", `No ${currentOs} path assigned for "${b.name}".`);
        return;
      }
      const cmd = b.preferredEditor || settings.defaultEditor || "code";
      try {
        await api.openFolderInEditor(p, cmd);
      } catch (err) {
        notify("error", String(err));
      }
    },
    [currentOs, notify, resolveBookmarkPath, settings.defaultEditor],
  );

  const handleSaveBookmark = useCallback(
    async (bookmark: FolderBookmark) => {
      const exists = settings.bookmarks.some((b) => b.id === bookmark.id);
      const next = exists
        ? settings.bookmarks.map((b) => (b.id === bookmark.id ? bookmark : b))
        : [bookmark, ...settings.bookmarks];
      setFolderModalOpen(false);
      setEditingBookmark(null);
      await updateSettings({ bookmarks: next });
      notify("success", exists ? `Updated "${bookmark.name}"` : `Pinned "${bookmark.name}"`);
    },
    [notify, settings.bookmarks, updateSettings],
  );

  const handleResolveConflict = useCallback(
    (item: ConflictItem, resolution: ConflictResolution) =>
      withSavedNotes(async () => {
        await api.resolveSyncConflict(item.repoPath, resolution, item.remoteContent);
        if (resolution !== "keepLocal") await reloadVault();
        const remaining = conflicts.filter((c) => c.repoPath !== item.repoPath);
        setConflicts(remaining);
        notify("success", `Resolved ${item.displayName}`);
        if (remaining.length === 0) {
          setConflictModalOpen(false);
          await syncVault();
        }
      }),
    [conflicts, notify, reloadVault, syncVault, withSavedNotes],
  );

  const handleResolveAllConflicts = useCallback(
    (resolution: "keepLocal" | "keepRemote") =>
      withSavedNotes(async () => {
        for (const item of conflicts) {
          await api.resolveSyncConflict(item.repoPath, resolution, item.remoteContent);
        }
        if (resolution !== "keepLocal") await reloadVault();
        setConflicts([]);
        setConflictModalOpen(false);
        notify(
          "success",
          `Resolved all conflicts using ${resolution === "keepLocal" ? "local" : "cloud"} versions`,
        );
        await syncVault();
      }),
    [conflicts, notify, reloadVault, syncVault, withSavedNotes],
  );

  const cycleEditorMode = useCallback(() => {
    const order: EditorMode[] = ["edit", "split", "preview"];
    const next = order[(order.indexOf(settings.editorMode) + 1) % order.length];
    void updateSettings({ editorMode: next });
  }, [settings.editorMode, updateSettings]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.defaultPrevented || e.isComposing) return;
      const key = e.key.toLowerCase();
      const paletteShortcut = key === "k" || key === "p";
      if (locked.current || folderModalOpen || (cmdOpen && !paletteShortcut)) {
        if (["w", "s", "n", "p", "k"].includes(key)) e.preventDefault();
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
        if (mainView === "notes" || foldersFocused) {
          setSidebarOpen((o) => {
            if (o) setFoldersFocused(false);
            return !o;
          });
        }
      } else if (key === "e") {
        e.preventDefault();
        cycleEditorMode();
      } else if (key === "n") {
        e.preventDefault();
        const stamp = new Date().toISOString().slice(0, 10);
        void handleCreateNote(`Untitled-${stamp}-${Math.floor(Math.random() * 90 + 10)}`);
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
    closeTab,
    cmdOpen,
    folderModalOpen,
    foldersFocused,
    cycleEditorMode,
    handleCreateNote,
    mainView,
    runSync,
    saves,
  ]);

  // Sidebar resize drag
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      const next = Math.min(440, Math.max(210, e.clientX - 46));
      setSidebarWidth(next);
    };
    const onUp = () => {
      resizingRef.current = false;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const showSidebar = shouldShowSidebar(mainView, sidebarOpen, foldersFocused);

  const activeTab = useMemo(
    () => tabs.find((t) => t.path === activeNotePath) ?? null,
    [tabs, activeNotePath],
  );

  const activeStats = useMemo(
    () => (activeTab ? countWords(activeTab.content) : null),
    [activeTab],
  );

  const syncIndicator = useMemo(() => {
    if (isSyncing) return "syncing" as const;
    if (conflicts.length > 0) return "error" as const;
    if (!syncStatus?.connected || !syncStatus?.repo) return "disconnected" as const;
    if (syncStatus.pendingLocalChanges > 0) return "pending" as const;
    return "synced" as const;
  }, [conflicts.length, isSyncing, syncStatus]);

  return (
    <div className="app-shell" aria-busy={busy}>
      {busy && (
        <div className="toast-stack" role="status">
          <div className="toast-item">{isSyncing ? "Syncing with GitHub…" : "Updating vault…"}</div>
        </div>
      )}
      <TopBar
        busy={busy}
        config={topBarConfig}
        homeLabel={getHomeTargetLabel(homeTarget)}
        usageMetrics={usageSnapshots[topBarConfig.aiUsageProvider]}
        visibleFields={usagePrefs.visibleFields}
        usageLoading={Boolean(usageLoadingByProvider[topBarConfig.aiUsageProvider])}
        usageError={usageErrors[topBarConfig.aiUsageProvider]}
        onGoHome={handleGoHome}
        onOpenCommandPalette={() => setCmdOpen(true)}
        onOpenUsage={() => setMainView("usage")}
        onRefreshUsage={() => void refreshTopBarUsage()}
      />

      <div className="app-body" inert={busy}>
        <ActivityRibbon
          menuItems={ribbonMenu}
          sidebarOpen={sidebarOpen}
          sidebarView={sidebarView}
          foldersFocused={foldersFocused}
          mainView={mainView}
          theme={settings.theme}
          syncIndicator={syncIndicator}
          onSelectNotes={() => {
            setFoldersFocused(false);
            if (mainView !== "notes") {
              setMainView("notes");
              setSidebarView("notes");
              setSidebarOpen(true);
            } else if (sidebarOpen && sidebarView === "notes") {
              setSidebarOpen(false);
            } else {
              setSidebarView("notes");
              setSidebarOpen(true);
            }
          }}
          onSelectFolders={() => {
            if (sidebarOpen && sidebarView === "folders" && foldersFocused) {
              setSidebarOpen(false);
              setFoldersFocused(false);
            } else {
              setSidebarView("folders");
              setSidebarOpen(true);
              setFoldersFocused(true);
            }
          }}
          onSelectMain={(view) => {
            setFoldersFocused(false);
            setMainView(view);
          }}
          onToggleTheme={() =>
            void updateSettings({
              theme: nextTheme(settings.theme),
            })
          }
        />

        {showSidebar && (
          <aside className="sidebar" style={{ width: sidebarWidth }}>
            {sidebarView === "notes" ? (
              <NoteTree
                entries={vaultTree}
                activePath={mainView === "notes" ? activeNotePath : null}
                onOpenNote={(p) => void openNote(p)}
                onCreateNote={handleCreateNote}
                onCreateFolder={handleCreateFolder}
                onRenameEntry={handleRenameEntry}
                onDeleteEntry={handleDeleteEntry}
                onRevealInOs={async (p) => {
                  try {
                    await api.revealNoteInOs(p);
                  } catch (err) {
                    notify("error", String(err));
                  }
                }}
                onPopOutNote={handlePopOutNote}
              />
            ) : (
              <Suspense fallback={null}>
                <FolderPanel
                  onShell={runShell}
                  bookmarks={settings.bookmarks}
                  statuses={bookmarkStatuses}
                  currentOs={currentOs}
                  defaultEditor={settings.defaultEditor}
                  onAddBookmark={() => {
                    setEditingBookmark(null);
                    setFolderModalOpen(true);
                  }}
                  onEditBookmark={(b) => {
                    setEditingBookmark(b);
                    setFolderModalOpen(true);
                  }}
                  onDeleteBookmark={(id) =>
                    void updateSettings({
                      bookmarks: settings.bookmarks.filter((b) => b.id !== id),
                    })
                  }
                  onTogglePin={(id) =>
                    void updateSettings({
                      bookmarks: settings.bookmarks.map((b) =>
                        b.id === id ? { ...b, pinned: !b.pinned } : b,
                      ),
                    })
                  }
                  onOpenExplorer={(b) => void openBookmarkInExplorer(b)}
                  onOpenTerminal={(b) => void openBookmarkInTerminal(b)}
                  onOpenEditor={(b) => void openBookmarkInEditor(b)}
                  onCopyPath={(p) => {
                    void navigator.clipboard.writeText(p);
                    notify("info", `Copied path: ${p}`);
                  }}
                />
              </Suspense>
            )}
            <div
              className="sidebar-resizer"
              onMouseDown={() => {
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
                onSelectTab={(p) => setActiveNotePath(p)}
                onCloseTab={closeTab}
                onReorderTabs={handleReorderTabs}
                onPopOutNote={handlePopOutNote}
                onChangeEditorMode={(mode) => void updateSettings({ editorMode: mode })}
              />
              <NoteEditor
                tab={activeTab}
                editorMode={settings.editorMode}
                fontSize={settings.fontSize}
                onChangeContent={handleNoteContentChange}
                onSaveNow={(p) => void saves.flush(p)}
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
            {mainView === "monitor" && (
              <Monitor
                visibility={monitorVisibility}
                barPosition={monitorBarPosition}
                onChangeBarPosition={setMonitorBarPosition}
                onToggleItem={toggleMonitorItem}
                onShowAll={showAllMonitorItems}
              />
            )}
            {mainView === "usage" && (
              <Usage
                prefs={usagePrefs}
                topBarProvider={topBarConfig.aiUsageProvider}
                showInTopBar={topBarConfig.showAiUsage}
                snapshots={usageSnapshots}
                onToggleProvider={toggleUsageProvider}
                onToggleField={toggleUsageField}
                onResetPrefs={resetUsagePrefs}
                onSelectTopBarProvider={(id) => updateTopBarConfig({ aiUsageProvider: id })}
                onToggleShowInTopBar={() =>
                  updateTopBarConfig({ showAiUsage: !topBarConfig.showAiUsage })
                }
                onUsageUpdate={handleUsageUpdate}
                onUsageClear={handleUsageClear}
              />
            )}
            {mainView === "jobs" && <Jobs work={work} folders={folders} vault={vault} />}
            {work.sessions.length > 0 && (
              <Console work={work} visible={mainView === "terminal"} />
            )}
            {mainView === "terminal" && !work.sessions.some((s) => s.id === work.active) && (
              <Projects work={work} folders={folders} vault={vault} />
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
                onResolveConflict={handleResolveConflict}
                onNotify={notify}
                onOpenSettings={() => setMainView("settings")}
              />
            )}

            {mainView === "settings" && (
              <SettingsPanel
                {...appearance}
                settings={settings}
                ribbonMenu={ribbonMenu}
                onChangeRibbonMenu={setRibbonMenu}
                homeTarget={homeTarget}
                onChangeHomeTarget={setHomeTarget}
                topBarConfig={topBarConfig}
                onUpdateTopBarConfig={updateTopBarConfig}
                activeVaultDir={syncStatus?.vaultDir ?? ""}
                onUpdateSettings={updateSettings}
                onOpenVaultInExplorer={() => {
                  if (syncStatus?.vaultDir) {
                    void api.openFolderInExplorer(syncStatus.vaultDir);
                  }
                }}
              />
            )}
          </Suspense>
        </main>
      </div>

      <StatusBar
        busy={busy}
        osLabel={syncStatus?.currentOsLabel ?? "Windows"}
        wordCount={mainView === "notes" && activeStats ? activeStats.words : null}
        lineCount={mainView === "notes" && activeStats ? activeStats.lines : null}
        saveFailed={activeTab?.saveFailed}
        isDirty={Boolean(activeTab && activeTab.content !== activeTab.savedContent)}
        isSyncing={isSyncing}
        syncStatus={syncStatus}
        monitorVisibility={monitorVisibility}
        monitorPosition={monitorBarPosition}
        onOpenMonitor={() => setMainView("monitor")}
        onSyncClick={() => void runSync()}
        onOpenSyncPanel={() => setMainView("sync")}
      />

      {cmdOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            projects={Array.from(new Set([...folders, vault])).filter(Boolean)}
            onRun={runShell}
            extra={extra}
            open={cmdOpen}
            notes={vaultTree}
            bookmarks={settings.bookmarks}
            currentOs={currentOs}
            theme={settings.theme}
            onClose={() => setCmdOpen(false)}
            onOpenNote={(p) => void openNote(p)}
            onCreateNote={(title) => void handleCreateNote(title)}
            onOpenFolderExplorer={(b) => void openBookmarkInExplorer(b)}
            onOpenFolderTerminal={(b) => void openBookmarkInTerminal(b)}
            onOpenFolderEditor={(b) => void openBookmarkInEditor(b)}
            onAddFolder={() => {
              setSidebarView("folders");
              setSidebarOpen(true);
              setFoldersFocused(true);
              setEditingBookmark(null);
              setFolderModalOpen(true);
            }}
            onSyncNow={() => void runSync()}
            onOpenSyncPanel={() => setMainView("sync")}
            onOpenSettings={() => setMainView("settings")}
            onToggleTheme={() =>
              void updateSettings({
                theme: nextTheme(settings.theme),
              })
            }
            onToggleSidebar={() => {
              if (mainView === "notes" || foldersFocused) {
                setSidebarOpen((o) => {
                  if (o) setFoldersFocused(false);
                  return !o;
                });
              }
            }}
            onCycleEditorMode={cycleEditorMode}
          />
        </Suspense>
      )}

      {folderModalOpen && (
        <Suspense fallback={null}>
          <FolderModal
            initial={editingBookmark}
            currentOs={currentOs}
            onSave={(b) => void handleSaveBookmark(b)}
            onClose={() => {
              setFolderModalOpen(false);
              setEditingBookmark(null);
            }}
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

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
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
