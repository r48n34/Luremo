import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Folder,
  LayoutGrid,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  extractAppGroup,
  filterApps,
  getAppGroups,
  getAppInitials,
  getAppLetters,
  groupAppsByFolder,
  normalizeAppCatalog,
  type AppEntry,
} from "../../lib/apps";
import { clearAppIconCache, useAppIcons } from "../../lib/appIcons";
import type { Workbench } from "../../lib/workbench";

const INITIAL_GRID_COUNT = 24;
const DEFAULT_VISIBLE_FOLDERS = 10;

function tileHue(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return hash % 360;
}

function AppTile({ name, initials, icon }: { name: string; initials: string; icon?: string }) {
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
}

export function Apps({ work }: { work: Workbench }) {
  const [catalog, setCatalog] = useState<[string, string][]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [selectedLetter, setSelectedLetter] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"grouped" | "grid">("grouped");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set(["General"]));
  const [showAllFolders, setShowAllFolders] = useState(false);
  const [gridLimit, setGridLimit] = useState(INITIAL_GRID_COUNT);
  const [error, setError] = useState("");
  const [iconVersion, setIconVersion] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const loadCatalog = useCallback(async (clearIcons = false) => {
    setLoading(true);
    setError("");
    try {
      if (clearIcons) {
        await clearAppIconCache();
        setIconVersion((v) => v + 1);
      }
      const list = await invoke<[string, string][]>("installed_apps");
      setCatalog(list);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  function add(name: string, path: string) {
    const key = path.toLowerCase();
    work.setApps((prev) => [
      { id: crypto.randomUUID(), name, path },
      ...prev.filter((a) => a.path.toLowerCase() !== key),
    ]);
  }

  function launchPath(name: string, path: string) {
    work.launch({ id: path, name, path });
  }

  async function browse() {
    try {
      const path = await open({
        title: "Select application or shortcut",
        filters: [{ name: "Applications", extensions: ["exe", "lnk", "appref-ms", "app"] }],
      });
      if (path) {
        add(
          path
            .split(/[\\/]/)
            .pop()!
            .replace(/\.[^.]+$/, ""),
          path,
        );
      }
    } catch (e) {
      setError(String(e));
    }
  }

  const normalized = useMemo(() => normalizeAppCatalog(catalog), [catalog]);
  const pinnedPaths = useMemo(
    () => new Set(work.apps.map((a) => a.path.toLowerCase())),
    [work.apps],
  );

  const unpinned = useMemo(
    () => normalized.filter((a) => !pinnedPaths.has(a.path.toLowerCase())),
    [normalized, pinnedPaths],
  );

  const folders = useMemo(() => getAppGroups(unpinned), [unpinned]);
  const letters = useMemo(() => getAppLetters(unpinned), [unpinned]);

  const hasFilters = Boolean(query.trim() || selectedGroup || selectedLetter);

  const filteredPinned = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return work.apps;
    return work.apps.filter(
      (a) =>
        a.name.toLowerCase().includes(term) || extractAppGroup(a.path).toLowerCase().includes(term),
    );
  }, [work.apps, query]);

  const filteredAvailable = useMemo(
    () => filterApps(unpinned, query, selectedGroup, selectedLetter),
    [unpinned, query, selectedGroup, selectedLetter],
  );

  const groupedAvailable = useMemo(() => groupAppsByFolder(filteredAvailable), [filteredAvailable]);

  // If "General" isn't present after catalog loads, expand the first folder group automatically.
  useEffect(() => {
    if (folders.length === 0) return;
    setExpandedGroups((prev) => {
      if (prev.size > 0 && Array.from(prev).some((g) => folders.some((f) => f.group === g))) {
        return prev;
      }
      return new Set([folders[0].group]);
    });
  }, [folders]);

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
    for (const a of filteredPinned) {
      out.push(a.path);
    }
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
    return out;
  }, [filteredPinned, viewMode, groupedAvailable, hasFilters, expandedGroups, gridItems]);

  const appIcons = useAppIcons(visibleIconPaths, iconVersion);

  const renderAvailableCard = (app: AppEntry) => (
    <div key={app.path} className="app-card">
      <button
        type="button"
        className="app-card-launch"
        title={`Launch ${app.name}\n${app.path}`}
        onClick={() => launchPath(app.name, app.path)}
      >
        <AppTile name={app.name} initials={app.initials} icon={appIcons[app.path]} />
        <span className="app-card-meta">
          <span className="app-card-name">{app.name}</span>
          <span className="app-card-sub">{app.group}</span>
        </span>
      </button>
      <div className="app-card-actions">
        <button
          type="button"
          className="aui-icon-btn"
          title={`Launch ${app.name}`}
          aria-label={`Launch ${app.name}`}
          onClick={() => launchPath(app.name, app.path)}
        >
          <ArrowUpRight size={14} />
        </button>
        <button
          type="button"
          className="aui-icon-btn app-pin-btn"
          title={`Pin ${app.name}`}
          aria-label={`Pin ${app.name}`}
          onClick={() => add(app.name, app.path)}
        >
          <Pin size={14} />
        </button>
      </div>
    </div>
  );

  return (
    <div className="tools panel-scroll">
      <div className="tool-page apps-page">
        <header>
          <div>
            <h1>Applications</h1>
            <p>
              {work.apps.length} pinned · {unpinned.length} available on this device. Launch any app
              directly or pin favorites for Quick Command.
            </p>
          </div>
          <div className="apps-header-actions">
            <button
              type="button"
              className="aui-btn"
              disabled={loading}
              onClick={() => void loadCatalog(true)}
              title="Re-scan installed applications"
            >
              <RefreshCw size={14} className={loading ? "spin" : undefined} />
              Refresh
            </button>
            <button type="button" className="aui-btn aui-btn-primary" onClick={() => void browse()}>
              <Plus size={15} />
              Browse
            </button>
          </div>
        </header>

        {error && <p role="alert">{error}</p>}

        {/* Pinned shelf */}
        <section className="apps-section" aria-label="Pinned applications">
          <div className="apps-section-head">
            <h2>Pinned</h2>
            <span className="apps-count">{filteredPinned.length}</span>
          </div>
          {work.apps.length === 0 ? (
            <div className="tool-card apps-empty-pinned">
              <p>
                No apps pinned yet. Click the pin icon on any app below, or use{" "}
                <strong>Browse</strong> to add a shortcut.
              </p>
            </div>
          ) : filteredPinned.length === 0 ? (
            <p className="apps-muted">No pinned apps match &ldquo;{query.trim()}&rdquo;.</p>
          ) : (
            <div className="apps-grid">
              {filteredPinned.map((a) => {
                const group = extractAppGroup(a.path);
                return (
                  <div key={a.id} className="app-card is-pinned">
                    <button
                      type="button"
                      className="app-card-launch"
                      title={`Launch ${a.name}\n${a.path}`}
                      onClick={() => work.launch(a)}
                    >
                      <AppTile
                        name={a.name}
                        initials={getAppInitials(a.name)}
                        icon={appIcons[a.path]}
                      />
                      <span className="app-card-meta">
                        <span className="app-card-name">{a.name}</span>
                        <span className="app-card-sub">{group}</span>
                      </span>
                    </button>
                    <div className="app-card-actions">
                      <button
                        type="button"
                        className="aui-icon-btn"
                        title={`Launch ${a.name}`}
                        aria-label={`Launch ${a.name}`}
                        onClick={() => work.launch(a)}
                      >
                        <ArrowUpRight size={14} />
                      </button>
                      <button
                        type="button"
                        className="aui-icon-btn danger"
                        title={`Unpin ${a.name}`}
                        aria-label={`Unpin ${a.name}`}
                        onClick={() => work.setApps((prev) => prev.filter((x) => x.id !== a.id))}
                      >
                        <PinOff size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Search & filters toolbar */}
        <section className="apps-section" aria-label="Available applications">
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
                  if (e.key === "Escape" && hasFilters) {
                    e.preventDefault();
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
                  <X size={13} />
                </button>
              )}
            </div>

            <div className="segmented" role="group" aria-label="Applications layout">
              <button
                type="button"
                className={`segmented-btn ${viewMode === "grouped" ? "is-active" : ""}`}
                onClick={() => setViewMode("grouped")}
              >
                <Folder size={13} />
                Folders
              </button>
              <button
                type="button"
                className={`segmented-btn ${viewMode === "grid" ? "is-active" : ""}`}
                onClick={() => setViewMode("grid")}
              >
                <LayoutGrid size={13} />
                Grid
              </button>
            </div>
          </div>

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
                      {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <Folder size={13} className="apps-group-icon" />
                      <span className="apps-group-title">{group}</span>
                      <span className="apps-count">{items.length}</span>
                    </button>
                    {isOpen && <div className="apps-grid">{items.map(renderAvailableCard)}</div>}
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              <div className="apps-grid">{gridItems.map(renderAvailableCard)}</div>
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
        </section>
      </div>
    </div>
  );
}
