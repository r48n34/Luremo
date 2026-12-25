import { memo, useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  LayoutGrid,
  List,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import {
  deriveAppName,
  extractAppGroup,
  filterApps,
  getAppGroups,
  getAppInitials,
  getAppLetters,
  getCachedAppCatalog,
  groupAppsByFolder,
  isAppCatalogStale,
  normalizeAppCatalog,
  normalizeAppPathKey,
  setCachedAppCatalog,
} from "../../lib/apps";
import { clearAppIconCache, useAppIcons } from "../../lib/appIcons";
import type { Shortcut, Workbench } from "../../lib/workbench";

const INITIAL_GRID_COUNT = 24;
const DEFAULT_VISIBLE_FOLDERS = 10;
const UNDO_TIMEOUT_MS = 5000;

type LastAction = {
  kind: "pinned" | "unpinned";
  app: Shortcut;
  index?: number;
};

function tileHue(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return hash % 360;
}

const AppTile = memo(function AppTile({
  name,
  initials,
  icon,
}: {
  name: string;
  initials: string;
  icon?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showIcon = Boolean(icon && icon !== failedSrc);
  if (showIcon) {
    return (
      <span className="app-tile has-icon" aria-hidden="true">
        <img
          className="app-tile-img"
          src={icon}
          alt=""
          draggable={false}
          decoding="async"
          onError={() => setFailedSrc(icon ?? null)}
        />
      </span>
    );
  }
  const hue = tileHue(name);
  return (
    <span
      className="app-tile"
      aria-hidden="true"
      style={
        {
          "--app-hue": String(hue),
        } as React.CSSProperties
      }
    >
      {initials}
    </span>
  );
});

const AppCard = memo(function AppCard({
  id,
  name,
  path,
  group,
  initials,
  icon,
  pinned,
  onLaunch,
  onPin,
  onUnpin,
}: {
  id: string;
  name: string;
  path: string;
  group: string;
  initials: string;
  icon?: string;
  pinned: boolean;
  onLaunch: (app: Shortcut) => void;
  onPin?: (name: string, path: string) => void;
  onUnpin?: (app: Shortcut) => void;
}) {
  const handleLaunch = () => onLaunch({ id, name, path });
  return (
    <div className={pinned ? "app-card is-pinned" : "app-card"}>
      <button
        type="button"
        className="app-card-launch"
        title={`Launch ${name}\n${path}`}
        onClick={handleLaunch}
      >
        <AppTile name={name} initials={initials} icon={icon} />
        <span className="app-card-meta">
          <span className="app-card-name">{name}</span>
          <span className="app-card-sub">{group}</span>
        </span>
      </button>
      <div className="app-card-actions">
        <button
          type="button"
          className="aui-icon-btn"
          title={`Launch ${name}`}
          aria-label={`Launch ${name}`}
          onClick={handleLaunch}
        >
          <ArrowUpRight size={14} aria-hidden="true" />
        </button>
        {pinned ? (
          <button
            type="button"
            className="aui-icon-btn danger"
            title={`Unpin ${name}`}
            aria-label={`Unpin ${name}`}
            onClick={() => onUnpin?.({ id, name, path })}
          >
            <PinOff size={14} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="aui-icon-btn app-pin-btn"
            title={`Pin ${name}`}
            aria-label={`Pin ${name}`}
            onClick={() => onPin?.(name, path)}
          >
            <Pin size={14} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
});

export function Apps({ work }: { work: Workbench }) {
  const [catalog, setCatalog] = useState<[string, string][]>(
    () => getCachedAppCatalog()?.items ?? [],
  );
  const [loading, setLoading] = useState(() => getCachedAppCatalog() === null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [selectedLetter, setSelectedLetter] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"grouped" | "grid">("grouped");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const [showAllFolders, setShowAllFolders] = useState(false);
  const [gridLimit, setGridLimit] = useState(INITIAL_GRID_COUNT);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [error, setError] = useState("");
  const [iconVersion, setIconVersion] = useState(0);
  const [lastAction, setLastAction] = useState<LastAction | null>(null);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const catalogDialogRef = useRef<HTMLDialogElement | null>(null);
  const catalogTitleId = useId();
  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const hasInitializedGroupsRef = useRef(false);
  const undoTimerRef = useRef<number | undefined>(undefined);
  const appsRef = useRef(work.apps);
  appsRef.current = work.apps;

  const scheduleUndoClear = useCallback(() => {
    window.clearTimeout(undoTimerRef.current);
    undoTimerRef.current = window.setTimeout(() => {
      setLastAction(null);
    }, UNDO_TIMEOUT_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(undoTimerRef.current), []);

  const loadCatalog = useCallback(async (opts?: { clearIcons?: boolean; silent?: boolean }) => {
    const clearIcons = opts?.clearIcons ?? false;
    const silent = opts?.silent ?? false;
    const seq = ++loadSeqRef.current;
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const list = await invoke<[string, string][]>("installed_apps");
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setCachedAppCatalog(list);
      if (clearIcons) {
        await clearAppIconCache();
        if (!mountedRef.current || seq !== loadSeqRef.current) return;
        setIconVersion((v) => v + 1);
      }
      setCatalog(list);
      setError("");
    } catch (e) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      if (!silent) setError(String(e));
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current && !silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const cached = getCachedAppCatalog();
    if (!cached) {
      void loadCatalog({ clearIcons: false, silent: false });
    } else if (isAppCatalogStale(cached.updatedAt)) {
      void loadCatalog({ clearIcons: false, silent: true });
    }
    return () => {
      mountedRef.current = false;
    };
  }, [loadCatalog]);

  useEffect(() => {
    const dialog = catalogDialogRef.current;
    if (!dialog) return;
    if (catalogOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
      const frame = requestAnimationFrame(() => searchRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
    if (dialog.open) {
      dialog.close();
    }
  }, [catalogOpen]);

  useEffect(() => {
    const dialog = catalogDialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  const openCatalog = () => setCatalogOpen(true);
  const closeCatalog = () => setCatalogOpen(false);

  const { setApps, launch } = work;

  const add = useCallback(
    (name: string, path: string) => {
      const cleanPath = path.trim();
      const key = normalizeAppPathKey(cleanPath);
      if (!key) return;
      const shortcut: Shortcut = { id: crypto.randomUUID(), name, path: cleanPath };
      setApps((prev) => [shortcut, ...prev.filter((a) => normalizeAppPathKey(a.path) !== key)]);
      setLastAction({ kind: "pinned", app: shortcut });
      scheduleUndoClear();
    },
    [setApps, scheduleUndoClear],
  );

  const unpin = useCallback(
    (shortcut: Shortcut) => {
      const index = appsRef.current.findIndex((x) => x.id === shortcut.id);
      setApps((prev) => prev.filter((x) => x.id !== shortcut.id));
      setLastAction({ kind: "unpinned", app: shortcut, index: index >= 0 ? index : 0 });
      scheduleUndoClear();
    },
    [setApps, scheduleUndoClear],
  );

  const undoLastAction = useCallback(() => {
    if (!lastAction) return;
    window.clearTimeout(undoTimerRef.current);
    const key = normalizeAppPathKey(lastAction.app.path);
    if (lastAction.kind === "pinned") {
      setApps((prev) =>
        prev.filter((a) => a.id !== lastAction.app.id && normalizeAppPathKey(a.path) !== key),
      );
    } else {
      setApps((prev) => {
        const filtered = prev.filter((a) => normalizeAppPathKey(a.path) !== key);
        const targetIndex = Math.min(Math.max(0, lastAction.index ?? 0), filtered.length);
        const next = [...filtered];
        next.splice(targetIndex, 0, lastAction.app);
        return next;
      });
    }
    setLastAction(null);
  }, [lastAction, setApps]);

  async function browse() {
    try {
      const path = await open({
        title: "Select application or shortcut",
        filters: [{ name: "Applications", extensions: ["exe", "lnk", "appref-ms", "app"] }],
      });
      if (typeof path === "string" && path.trim()) {
        setError("");
        add(deriveAppName(path), path.trim());
      }
    } catch (e) {
      setError(String(e));
    }
  }

  const normalized = useMemo(() => normalizeAppCatalog(catalog), [catalog]);
  const pinnedPaths = useMemo(
    () => new Set(work.apps.map((a) => normalizeAppPathKey(a.path))),
    [work.apps],
  );

  const pinnedEntries = useMemo(
    () =>
      work.apps.map((app) => ({
        app,
        group: extractAppGroup(app.path),
        initials: getAppInitials(app.name),
      })),
    [work.apps],
  );

  const unpinned = useMemo(
    () => normalized.filter((a) => !pinnedPaths.has(normalizeAppPathKey(a.path))),
    [normalized, pinnedPaths],
  );

  const folders = useMemo(() => getAppGroups(unpinned), [unpinned]);
  const letters = useMemo(() => getAppLetters(unpinned), [unpinned]);

  const hasFilters = Boolean(deferredQuery.trim() || selectedGroup || selectedLetter);
  const hasImmediateFilters = Boolean(query.trim() || selectedGroup || selectedLetter);

  const filteredAvailable = useMemo(
    () => filterApps(unpinned, deferredQuery, selectedGroup, selectedLetter),
    [unpinned, deferredQuery, selectedGroup, selectedLetter],
  );

  const groupedAvailable = useMemo(() => groupAppsByFolder(filteredAvailable), [filteredAvailable]);

  // Auto-expand "General" (or the first folder) once after the catalog first loads.
  useEffect(() => {
    if (folders.length === 0 || hasInitializedGroupsRef.current) return;
    hasInitializedGroupsRef.current = true;
    const defaultGroup = folders.some((f) => f.group === "General") ? "General" : folders[0].group;
    setExpandedGroups(new Set([defaultGroup]));
  }, [folders]);

  // Clear stale folder/letter selections if pinning or refreshing removed all matching apps.
  useEffect(() => {
    if (selectedGroup && !folders.some((f) => f.group === selectedGroup)) {
      setSelectedGroup(null);
    }
    if (selectedLetter && !letters.includes(selectedLetter)) {
      setSelectedLetter(null);
    }
  }, [folders, letters, selectedGroup, selectedLetter]);

  const toggleGroup = (group: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  };

  const clearFilters = () => {
    setQuery("");
    setSelectedGroup(null);
    setSelectedLetter(null);
    setGridLimit(INITIAL_GRID_COUNT);
    searchRef.current?.focus();
  };

  const visibleFolders = showAllFolders ? folders : folders.slice(0, DEFAULT_VISIBLE_FOLDERS);
  const gridItems = hasFilters ? filteredAvailable : filteredAvailable.slice(0, gridLimit);

  const visibleIconPaths = useMemo(() => {
    const out: string[] = [];
    for (const a of work.apps) {
      out.push(a.path);
    }
    if (catalogOpen) {
      if (viewMode === "grouped") {
        for (const { group, items } of groupedAvailable) {
          if (hasFilters || expandedGroups.has(group)) {
            for (const app of items) {
              out.push(app.path);
            }
          }
        }
      } else {
        for (const app of gridItems) {
          out.push(app.path);
        }
      }
    }
    return out;
  }, [work.apps, catalogOpen, viewMode, groupedAvailable, hasFilters, expandedGroups, gridItems]);

  const appIcons = useAppIcons(visibleIconPaths, iconVersion);
  const refreshTitle = loading
    ? "Scanning installed applications…"
    : "Refresh installed applications";

  return (
    <div className="tools panel-scroll">
      <div className="tool-page apps-page">
        <header>
          <div>
            <h1>Applications</h1>
            <p>
              {work.apps.length} pinned · {unpinned.length} available on this device. Launch pinned
              apps directly or open the list to pin favorites.
            </p>
          </div>
          <div className="apps-header-actions">
            <button
              type="button"
              className="aui-btn apps-header-icon-btn"
              disabled={loading}
              onClick={() => void loadCatalog({ clearIcons: true, silent: false })}
              title={refreshTitle}
              aria-label="Refresh installed applications"
            >
              <RefreshCw size={15} aria-hidden="true" className={loading ? "spin" : undefined} />
            </button>
            <button
              type="button"
              className="aui-btn apps-header-icon-btn"
              onClick={() => void browse()}
              title="Browse for application or shortcut"
              aria-label="Browse for application or shortcut"
            >
              <FolderOpen size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="aui-btn aui-btn-primary apps-header-icon-btn"
              aria-haspopup="dialog"
              onClick={openCatalog}
              title={`Installed applications (${unpinned.length} available)`}
              aria-label={`Open installed applications list (${unpinned.length} available)`}
            >
              <List size={15} aria-hidden="true" />
            </button>
          </div>
        </header>

        {error && !catalogOpen && <p role="alert">{error}</p>}

        {/* Pinned shelf */}
        <section className="apps-section" aria-label="Pinned applications">
          <div className="apps-section-head">
            <div className="apps-section-meta">
              <h2>Pinned</h2>
              <span className="apps-count">{work.apps.length}</span>
            </div>
            {lastAction?.kind === "unpinned" && (
              <div className="apps-undo-pill" role="status">
                <span>Unpinned {lastAction.app.name}</span>
                <button type="button" className="apps-undo-btn" onClick={undoLastAction}>
                  <RotateCcw size={12} aria-hidden="true" />
                  Undo
                </button>
              </div>
            )}
          </div>
          {pinnedEntries.length === 0 ? (
            <div className="tool-card apps-empty-pinned">
              <p>
                No apps pinned yet. Open the installed apps list to pin favorites, or browse for a
                shortcut.
              </p>
              <div className="apps-empty-actions">
                <button type="button" className="aui-btn aui-btn-primary" onClick={openCatalog}>
                  <List size={14} aria-hidden="true" />
                  Installed apps
                </button>
                <button type="button" className="aui-btn" onClick={() => void browse()}>
                  <FolderOpen size={14} aria-hidden="true" />
                  Browse
                </button>
              </div>
            </div>
          ) : (
            <div className="apps-grid">
              {pinnedEntries.map(({ app, group, initials }) => (
                <AppCard
                  key={app.id}
                  id={app.id}
                  name={app.name}
                  path={app.path}
                  group={group}
                  initials={initials}
                  icon={appIcons[app.path]}
                  pinned
                  onLaunch={launch}
                  onUnpin={unpin}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      <dialog
        ref={catalogDialogRef}
        className="apps-catalog-dialog"
        aria-labelledby={catalogTitleId}
        onClose={() => setCatalogOpen(false)}
        {...({ closedby: "any" } as Record<string, string>)}
      >
        {catalogOpen && (
          <>
            <div className="apps-catalog-header">
              <div className="apps-catalog-title-wrap">
                <h1 id={catalogTitleId} className="apps-catalog-title">
                  Installed applications
                </h1>
                <span className="apps-count">{unpinned.length}</span>
              </div>
              <div className="apps-catalog-head-actions">
                <button
                  type="button"
                  className="aui-icon-btn"
                  disabled={loading}
                  onClick={() => void loadCatalog({ clearIcons: true, silent: false })}
                  title={refreshTitle}
                  aria-label="Refresh installed applications"
                >
                  <RefreshCw size={14} aria-hidden="true" className={loading ? "spin" : undefined} />
                </button>
                <button
                  type="button"
                  className="aui-icon-btn"
                  onClick={closeCatalog}
                  title="Close"
                  aria-label="Close installed applications"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="apps-catalog-controls">
              <div className="apps-toolbar">
                <div className="apps-search-wrap">
                  <Search size={15} className="apps-search-icon" aria-hidden="true" />
                  <input
                    ref={searchRef}
                    type="search"
                    className="apps-search-input"
                    placeholder="Search by app name or folder…"
                    aria-label="Search applications"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setGridLimit(INITIAL_GRID_COUNT);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && hasImmediateFilters) {
                        e.preventDefault();
                        e.stopPropagation();
                        clearFilters();
                      }
                    }}
                  />
                  {query && (
                    <button
                      type="button"
                      className="aui-icon-btn apps-search-clear"
                      aria-label="Clear search"
                      title="Clear search"
                      onClick={() => {
                        setQuery("");
                        searchRef.current?.focus();
                      }}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="segmented" role="group" aria-label="Applications layout">
                  <button
                    type="button"
                    className={`segmented-btn ${viewMode === "grouped" ? "is-active" : ""}`}
                    onClick={() => setViewMode("grouped")}
                  >
                    <Folder size={13} aria-hidden="true" />
                    Folders
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${viewMode === "grid" ? "is-active" : ""}`}
                    onClick={() => setViewMode("grid")}
                  >
                    <LayoutGrid size={13} aria-hidden="true" />
                    Grid
                  </button>
                </div>
              </div>
            </div>

            {error && (
              <div className="apps-catalog-error" role="alert">
                {error}
              </div>
            )}

            <div className="apps-catalog-body">
              {/* Folder chips */}
              {folders.length > 1 && (
                <div className="apps-filter-row" role="group" aria-label="Filter by folder">
                  <button
                    type="button"
                    className={`apps-chip ${selectedGroup === null ? "is-active" : ""}`}
                    onClick={() => setSelectedGroup(null)}
                  >
                    All folders
                    <span className="apps-chip-count">{unpinned.length}</span>
                  </button>
                  {visibleFolders.map(({ group, count }) => (
                    <button
                      key={group}
                      type="button"
                      className={`apps-chip ${selectedGroup === group ? "is-active" : ""}`}
                      onClick={() => setSelectedGroup((prev) => (prev === group ? null : group))}
                    >
                      <span>{group}</span>
                      <span className="apps-chip-count">{count}</span>
                    </button>
                  ))}
                  {folders.length > DEFAULT_VISIBLE_FOLDERS && (
                    <button
                      type="button"
                      className="apps-chip is-more"
                      onClick={() => setShowAllFolders((v) => !v)}
                    >
                      {showAllFolders
                        ? "Fewer folders"
                        : `+${folders.length - DEFAULT_VISIBLE_FOLDERS} more`}
                    </button>
                  )}
                </div>
              )}

              {/* A–Z quick jump */}
              {letters.length > 2 && (
                <div className="apps-alpha-bar" role="group" aria-label="Filter by first letter">
                  <button
                    type="button"
                    className={`apps-alpha-btn ${selectedLetter === null ? "is-active" : ""}`}
                    onClick={() => setSelectedLetter(null)}
                  >
                    All
                  </button>
                  {letters.map((letter) => (
                    <button
                      key={letter}
                      type="button"
                      className={`apps-alpha-btn ${selectedLetter === letter ? "is-active" : ""}`}
                      onClick={() => setSelectedLetter((prev) => (prev === letter ? null : letter))}
                    >
                      {letter}
                    </button>
                  ))}
                </div>
              )}

              <div className="apps-section-head">
                <h2>
                  {selectedGroup
                    ? selectedGroup
                    : selectedLetter
                      ? `Starts with "${selectedLetter}"`
                      : "Available on this device"}
                </h2>
                <div className="apps-section-meta">
                  <span className="apps-count">
                    {filteredAvailable.length}
                    {hasFilters ? ` of ${unpinned.length}` : ""}
                  </span>
                  {hasFilters && (
                    <button type="button" className="apps-reset-link" onClick={clearFilters}>
                      Clear filters
                    </button>
                  )}
                </div>
              </div>

              {loading && normalized.length === 0 ? (
                <div className="tool-card apps-empty">
                  <p>Scanning installed applications…</p>
                </div>
              ) : filteredAvailable.length === 0 ? (
                <div className="tool-card apps-empty">
                  <p>
                    {hasFilters
                      ? "No apps match your current search or filters."
                      : "All discovered apps are already pinned."}
                  </p>
                  {hasFilters && (
                    <button type="button" className="aui-btn aui-btn-sm" onClick={clearFilters}>
                      Clear filters
                    </button>
                  )}
                </div>
              ) : viewMode === "grouped" ? (
                <div className="apps-groups">
                  {groupedAvailable.map(({ group, items }) => {
                    const isOpen = hasFilters || expandedGroups.has(group);
                    return (
                      <div key={group} className="apps-group">
                        <button
                          type="button"
                          className="apps-group-header"
                          aria-expanded={isOpen}
                          onClick={() => toggleGroup(group)}
                        >
                          {isOpen ? (
                            <ChevronDown size={14} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={14} aria-hidden="true" />
                          )}
                          <Folder size={13} className="apps-group-icon" aria-hidden="true" />
                          <span className="apps-group-title">{group}</span>
                          <span className="apps-count">{items.length}</span>
                        </button>
                        {isOpen && (
                          <div className="apps-grid">
                            {items.map((app) => (
                              <AppCard
                                key={app.path}
                                id={app.path}
                                name={app.name}
                                path={app.path}
                                group={app.group}
                                initials={app.initials}
                                icon={appIcons[app.path]}
                                pinned={false}
                                onLaunch={launch}
                                onPin={add}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <>
                  <div className="apps-grid">
                    {gridItems.map((app) => (
                      <AppCard
                        key={app.path}
                        id={app.path}
                        name={app.name}
                        path={app.path}
                        group={app.group}
                        initials={app.initials}
                        icon={appIcons[app.path]}
                        pinned={false}
                        onLaunch={launch}
                        onPin={add}
                      />
                    ))}
                  </div>
                  {!hasFilters && filteredAvailable.length > gridLimit && (
                    <div className="apps-load-more">
                      <button
                        type="button"
                        className="aui-btn"
                        onClick={() => setGridLimit((n) => n + INITIAL_GRID_COUNT)}
                      >
                        Show more ({filteredAvailable.length - gridLimit} remaining)
                      </button>
                      <button
                        type="button"
                        className="aui-btn"
                        onClick={() => setGridLimit(filteredAvailable.length)}
                      >
                        Show all
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            {lastAction?.kind === "pinned" && (
              <div className="apps-catalog-status" role="status">
                <span>Pinned {lastAction.app.name}</span>
                <button type="button" className="apps-undo-btn" onClick={undoLastAction}>
                  <RotateCcw size={12} aria-hidden="true" />
                  Undo
                </button>
              </div>
            )}
          </>
        )}
      </dialog>
    </div>
  );
}
