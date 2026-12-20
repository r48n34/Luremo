import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CommandPalette } from "./components/CommandPalette/CommandPalette";
import { FolderModal } from "./components/Folders/FolderModal";
import { FolderPanel } from "./components/Folders/FolderPanel";
import { ActivityRibbon } from "./components/Layout/ActivityRibbon";
import { StatusBar } from "./components/Layout/StatusBar";
import { NoteEditor } from "./components/Notes/NoteEditor";
import { NoteTree } from "./components/Notes/NoteTree";
import { TabBar } from "./components/Notes/TabBar";
import { SettingsPanel } from "./components/Settings/SettingsPanel";
import { SyncPanel } from "./components/Sync/SyncPanel";
import { countWords } from "./lib/markdown";
import { api } from "./lib/tauri";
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

const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  editorMode: "split",
  fontSize: 15,
  defaultEditor: "code",
  vaultPath: null,
  minimizeToTray: false,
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

function findNoteByTarget(entries: VaultEntry[], target: string): VaultEntry | null {
  const norm = target.trim().toLowerCase().replace(/\.md$/i, "");
  for (const e of entries) {
    if (e.isDir) {
      const hit = findNoteByTarget(e.children, target);
      if (hit) return hit;
    } else {
      const pathNoExt = e.path.toLowerCase().replace(/\.md$/i, "");
      if (e.name.toLowerCase() === norm || pathNoExt === norm) {
        return e;
      }
    }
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
  const [mainView, setMainView] = useState<MainView>("notes");

  const [cmdOpen, setCmdOpen] = useState(false);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [editingBookmark, setEditingBookmark] = useState<FolderBookmark | null>(null);
  const [bookmarkStatuses, setBookmarkStatuses] = useState<
    Record<string, FolderBookmarkStatus>
  >({});

  const [syncStatus, setSyncStatus] = useState<SyncStatusSummary | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncReport, setLastSyncReport] = useState<SyncReport | null>(null);
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const saveTimersRef = useRef<Record<string, number>>({});
  const resizingRef = useRef(false);

  const notify = useCallback(
    (kind: "info" | "success" | "error", text: string) => {
      const id = crypto.randomUUID();
      setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  // Sync HTML data-theme attribute immediately when theme changes
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme);
  }, [settings.theme]);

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
        setTabs((prev) => [
          ...prev,
          {
            path: doc.path,
            name: doc.name,
            content: doc.content,
            savedContent: doc.content,
            modifiedAt: doc.modifiedAt,
          },
        ]);
        setActiveNotePath(doc.path);
      } catch (err) {
        notify("error", `Could not open note: ${String(err)}`);
      }
    },
    [tabs, notify]
  );

  const reloadOpenTabsFromDisk = useCallback(async () => {
    setTabs((currentTabs) => {
      void Promise.all(
        currentTabs.map(async (t) => {
          try {
            const fresh = await api.readNote(t.path);
            return {
              ...t,
              content: fresh.content,
              savedContent: fresh.content,
              modifiedAt: fresh.modifiedAt,
            };
          } catch {
            return null;
          }
        })
      ).then((updated) => {
        const alive = updated.filter((x): x is OpenTab => x !== null);
        setTabs(alive);
        setActiveNotePath((curr) =>
          curr && alive.some((t) => t.path === curr)
            ? curr
            : (alive[0]?.path ?? null)
        );
      });
      return currentTabs;
    });
  }, []);

  const runSync = useCallback(async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      const report = await api.syncNow();
      setLastSyncReport(report);
      setConflicts(report.conflicts);

      if (report.status === "conflicts") {
        setMainView("sync");
        notify("info", report.message);
      } else {
        if (report.pulledCount > 0 || report.deletedLocalCount > 0) {
          const freshSettings = await api.getSettings();
          setSettings(freshSettings);
          await refreshBookmarkStatuses(freshSettings.bookmarks);
          await refreshVault();
          await reloadOpenTabsFromDisk();
        }
        notify("success", report.message);
      }
      await refreshSyncStatus();
    } catch (err) {
      notify("error", String(err));
    } finally {
      setIsSyncing(false);
    }
  }, [
    isSyncing,
    notify,
    refreshBookmarkStatuses,
    refreshSyncStatus,
    refreshVault,
    reloadOpenTabsFromDisk,
  ]);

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

        const initial =
          findNoteByTarget(tree, "Welcome") ?? findFirstNote(tree);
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
          void api.syncNow().then(async (rep) => {
            if (!active) return;
            setLastSyncReport(rep);
            setConflicts(rep.conflicts);
            if (rep.pulledCount > 0) {
              const s2 = await api.getSettings();
              setSettings(s2);
              await refreshVault();
            }
            await refreshSyncStatus();
          });
        }
      } catch (err) {
        notify("error", `Startup error: ${String(err)}`);
      }
    })();
    return () => {
      active = false;
    };
  }, [notify, refreshBookmarkStatuses, refreshSyncStatus, refreshVault]);

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const next: AppSettings = { ...settings, ...patch };
      setSettings(next);
      try {
        await api.saveSettings(next);
        if (patch.bookmarks) {
          await refreshBookmarkStatuses(next.bookmarks);
        }
        if (patch.vaultPath !== undefined) {
          await refreshVault();
          setTabs([]);
          setActiveNotePath(null);
        }
        void refreshSyncStatus();
      } catch (err) {
        notify("error", `Failed saving settings: ${String(err)}`);
      }
    },
    [settings, notify, refreshBookmarkStatuses, refreshSyncStatus, refreshVault]
  );

  const saveTabNow = useCallback(
    async (path: string, explicitContent?: string) => {
      if (saveTimersRef.current[path]) {
        window.clearTimeout(saveTimersRef.current[path]);
        delete saveTimersRef.current[path];
      }
      const tab = tabs.find((t) => t.path === path);
      const content = explicitContent ?? tab?.content;
      if (content === undefined) return;
      try {
        const saved = await api.saveNote(path, content);
        setTabs((prev) =>
          prev.map((t) =>
            t.path === path
              ? {
                  ...t,
                  savedContent: content,
                  modifiedAt: saved.modifiedAt,
                }
              : t
          )
        );
        void refreshSyncStatus();
      } catch (err) {
        notify("error", `Save failed: ${String(err)}`);
      }
    },
    [tabs, notify, refreshSyncStatus]
  );

  const handleNoteContentChange = useCallback(
    (path: string, content: string) => {
      setTabs((prev) =>
        prev.map((t) => (t.path === path ? { ...t, content } : t))
      );
      if (saveTimersRef.current[path]) {
        window.clearTimeout(saveTimersRef.current[path]);
      }
      saveTimersRef.current[path] = window.setTimeout(() => {
        void saveTabNow(path, content);
      }, 600);
    },
    [saveTabNow]
  );

  const handleCreateNote = useCallback(
    async (relPath: string) => {
      try {
        const doc = await api.createNote(relPath);
        await refreshVault();
        setMainView("notes");
        setTabs((prev) => [
          ...prev.filter((t) => t.path !== doc.path),
          {
            path: doc.path,
            name: doc.name,
            content: doc.content,
            savedContent: doc.content,
            modifiedAt: doc.modifiedAt,
          },
        ]);
        setActiveNotePath(doc.path);
        void refreshSyncStatus();
      } catch (err) {
        notify("error", String(err));
      }
    },
    [notify, refreshSyncStatus, refreshVault]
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
    [notify, refreshVault]
  );

  const handleRenameEntry = useCallback(
    async (oldPath: string, newPath: string) => {
      try {
        const updatedPath = await api.renameNoteEntry(oldPath, newPath);
        await refreshVault();
        setTabs((prev) =>
          prev.map((t) =>
            t.path === oldPath
              ? {
                  ...t,
                  path: updatedPath,
                  name: updatedPath
                    .split("/")
                    .pop()!
                    .replace(/\.md$/i, ""),
                }
              : t
          )
        );
        if (activeNotePath === oldPath) {
          setActiveNotePath(updatedPath);
        }
        void refreshSyncStatus();
      } catch (err) {
        notify("error", String(err));
      }
    },
    [activeNotePath, notify, refreshSyncStatus, refreshVault]
  );

  const handleDeleteEntry = useCallback(
    async (path: string) => {
      try {
        await api.deleteNoteEntry(path);
        await refreshVault();
        setTabs((prev) => {
          const remaining = prev.filter(
            (t) => t.path !== path && !t.path.startsWith(`${path}/`)
          );
          if (
            activeNotePath === path ||
            activeNotePath?.startsWith(`${path}/`)
          ) {
            setActiveNotePath(remaining[0]?.path ?? null);
          }
          return remaining;
        });
        void refreshSyncStatus();
      } catch (err) {
        notify("error", String(err));
      }
    },
    [activeNotePath, notify, refreshSyncStatus, refreshVault]
  );

  const closeTab = useCallback(
    (path: string) => {
      const target = tabs.find((t) => t.path === path);
      if (target && target.content !== target.savedContent) {
        void saveTabNow(path, target.content);
      }
      setTabs((prev) => {
        const next = prev.filter((t) => t.path !== path);
        if (activeNotePath === path) {
          setActiveNotePath(next[next.length - 1]?.path ?? null);
        }
        return next;
      });
    },
    [activeNotePath, saveTabNow, tabs]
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
    [handleCreateNote, openNote, vaultTree]
  );

  // OS Folder Navigation actions
  const resolveBookmarkPath = useCallback(
    (b: FolderBookmark): string | null => {
      return currentOs === "windows"
        ? b.paths.windows
        : (b.paths.macos ?? b.paths.windows);
    },
    [currentOs]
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
    [currentOs, notify, resolveBookmarkPath]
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
    [currentOs, notify, resolveBookmarkPath]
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
    [currentOs, notify, resolveBookmarkPath, settings.defaultEditor]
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
    [notify, settings.bookmarks, updateSettings]
  );

  const handleResolveConflict = useCallback(
    async (item: ConflictItem, resolution: ConflictResolution) => {
      try {
        await api.resolveSyncConflict(
          item.repoPath,
          resolution,
          item.remoteContent
        );
        const remaining = conflicts.filter((c) => c.repoPath !== item.repoPath);
        setConflicts(remaining);
        notify("success", `Resolved ${item.displayName}`);
        if (remaining.length === 0) {
          await runSync();
        }
      } catch (err) {
        notify("error", String(err));
      }
    },
    [conflicts, notify, runSync]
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
      if (!mod) return;
      const key = e.key.toLowerCase();

      if (key === "k" || key === "p") {
        e.preventDefault();
        setCmdOpen((o) => !o);
      } else if (key === "b") {
        e.preventDefault();
        setSidebarOpen((o) => !o);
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
        if (activeNotePath) void saveTabNow(activeNotePath);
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
    cycleEditorMode,
    handleCreateNote,
    mainView,
    runSync,
    saveTabNow,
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

  const activeTab = useMemo(
    () => tabs.find((t) => t.path === activeNotePath) ?? null,
    [tabs, activeNotePath]
  );

  const activeStats = useMemo(
    () => (activeTab ? countWords(activeTab.content) : null),
    [activeTab]
  );

  const syncIndicator = useMemo(() => {
    if (isSyncing) return "syncing" as const;
    if (conflicts.length > 0) return "error" as const;
    if (!syncStatus?.connected || !syncStatus?.repo) return "disconnected" as const;
    if (syncStatus.pendingLocalChanges > 0) return "pending" as const;
    return "synced" as const;
  }, [conflicts.length, isSyncing, syncStatus]);

  return (
    <div className="app-shell">
      <div className="app-body">
        <ActivityRibbon
          sidebarOpen={sidebarOpen}
          sidebarView={sidebarView}
          mainView={mainView}
          theme={settings.theme}
          syncIndicator={syncIndicator}
          onSelectSidebar={(view) => {
            if (sidebarOpen && sidebarView === view) {
              setSidebarOpen(false);
            } else {
              setSidebarView(view);
              setSidebarOpen(true);
            }
          }}
          onSelectMain={(view) => setMainView(view)}
          onOpenCommandPalette={() => setCmdOpen(true)}
          onToggleTheme={() =>
            void updateSettings({
              theme: settings.theme === "dark" ? "light" : "dark",
            })
          }
        />

        {sidebarOpen && (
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
              />
            ) : (
              <FolderPanel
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
                      b.id === id ? { ...b, pinned: !b.pinned } : b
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
                onChangeEditorMode={(mode) =>
                  void updateSettings({ editorMode: mode })
                }
              />
              <NoteEditor
                tab={activeTab}
                editorMode={settings.editorMode}
                fontSize={settings.fontSize}
                onChangeContent={handleNoteContentChange}
                onSaveNow={(p) => void saveTabNow(p)}
                onWikilinkClick={handleWikilinkClick}
                onExternalLinkClick={(url) => void api.openExternalUrl(url)}
                onRevealInOs={(p) => void api.revealNoteInOs(p)}
                onCreateFirstNote={() => void handleCreateNote("Quick Note")}
                onOpenCommandPalette={() => setCmdOpen(true)}
              />
            </>
          )}

          {mainView === "sync" && (
            <SyncPanel
              syncStatus={syncStatus}
              githubClientId={settings.githubClientId}
              isSyncing={isSyncing}
              lastReport={lastSyncReport}
              conflicts={conflicts}
              onRefreshStatus={async () => {
                await refreshSyncStatus();
              }}
              onSyncNow={runSync}
              onResolveConflict={handleResolveConflict}
              onNotify={notify}
              onOpenSettings={() => setMainView("settings")}
            />
          )}

          {mainView === "settings" && (
            <SettingsPanel
              settings={settings}
              activeVaultDir={syncStatus?.vaultDir ?? ""}
              onUpdateSettings={updateSettings}
              onOpenVaultInExplorer={() => {
                if (syncStatus?.vaultDir) {
                  void api.openFolderInExplorer(syncStatus.vaultDir);
                }
              }}
            />
          )}
        </main>
      </div>

      <StatusBar
        osLabel={syncStatus?.currentOsLabel ?? "Windows"}
        wordCount={mainView === "notes" && activeStats ? activeStats.words : null}
        lineCount={mainView === "notes" && activeStats ? activeStats.lines : null}
        isDirty={Boolean(activeTab && activeTab.content !== activeTab.savedContent)}
        isSyncing={isSyncing}
        syncStatus={syncStatus}
        onSyncClick={() => void runSync()}
        onOpenSyncPanel={() => setMainView("sync")}
        onOpenCommandPalette={() => setCmdOpen(true)}
      />

      <CommandPalette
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
          setEditingBookmark(null);
          setFolderModalOpen(true);
        }}
        onSyncNow={() => void runSync()}
        onOpenSyncPanel={() => setMainView("sync")}
        onOpenSettings={() => setMainView("settings")}
        onToggleTheme={() =>
          void updateSettings({
            theme: settings.theme === "dark" ? "light" : "dark",
          })
        }
        onToggleSidebar={() => setSidebarOpen((o) => !o)}
        onCycleEditorMode={cycleEditorMode}
      />

      {folderModalOpen && (
        <FolderModal
          initial={editingBookmark}
          currentOs={currentOs}
          onSave={(b) => void handleSaveBookmark(b)}
          onClose={() => {
            setFolderModalOpen(false);
            setEditingBookmark(null);
          }}
        />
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
