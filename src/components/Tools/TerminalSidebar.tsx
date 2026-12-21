import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock3,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
  Plus,
  Search,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../../lib/tauri";
import {
  blankPane,
  pathBaseName,
  pathParentLabel,
  rootKey,
  type Session,
  type Workbench,
} from "../../lib/workbench";
import { TermIcon } from "./ProfileMetaControls";

interface TerminalSidebarProps {
  work: Workbench;
  vault: string;
  onCloseSession: (session: Session) => void;
  onOpenExplorer: (path: string) => void;
  onNewProfile: () => void;
}

interface MenuState {
  root: string;
  top: number;
  left: number;
}

export function TerminalSidebar({
  work,
  vault,
  onCloseSession,
  onOpenExplorer,
  onNewProfile,
}: TerminalSidebarProps) {
  const { roots, selectedRoot, setSelectedRoot, addRoot, removeRoot, profiles, sessions, active, setActive } =
    work;
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [draftPath, setDraftPath] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState<MenuState | null>(null);
  const addInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (adding) {
      requestAnimationFrame(() => addInputRef.current?.focus());
    }
  }, [adding]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (menuRef.current?.contains(target) || target?.closest(".term-run-menu-btn")) return;
      setMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenu(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menu]);

  const filteredRoots = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return roots;
    return roots.filter(
      (r) => r.toLowerCase().includes(q) || pathBaseName(r).toLowerCase().includes(q),
    );
  }, [query, roots]);

  const sessionsByRoot = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const s of sessions) {
      if (s.jobId || !s.root) continue;
      const key = rootKey(s.root);
      const list = map.get(key);
      if (list) list.push(s);
      else map.set(key, [s]);
    }
    return map;
  }, [sessions]);

  const jobSessions = useMemo(() => sessions.filter((s) => Boolean(s.jobId)), [sessions]);

  const rootKeys = useMemo(() => new Set(roots.map((r) => rootKey(r))), [roots]);
  const detachedSessions = useMemo(
    () => sessions.filter((s) => !s.jobId && (!s.root || !rootKeys.has(rootKey(s.root)))),
    [rootKeys, sessions],
  );

  const selectedKey = rootKey(selectedRoot);
  const hasVaultRoot = Boolean(vault) && rootKeys.has(rootKey(vault));

  const submitDraftPath = () => {
    const added = addRoot(draftPath);
    if (!added) return;
    setDraftPath("");
    setAdding(false);
    setActive("");
  };

  const pickDirectory = async () => {
    const picked = await api.pickFolder("Add project root directory");
    if (!picked) return;
    addRoot(picked);
    setDraftPath("");
    setAdding(false);
    setActive("");
  };

  const openProfileMenu = (e: React.MouseEvent<HTMLButtonElement>, root: string) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 224;
    const estHeight = Math.min(320, 110 + profiles.length * 42);
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - menuWidth - 8);
    const top =
      rect.bottom + 4 + estHeight > window.innerHeight
        ? Math.max(8, rect.top - estHeight - 4)
        : rect.bottom + 4;
    setMenu((prev) => (prev && rootKey(prev.root) === rootKey(root) ? null : { root, top, left }));
  };

  const launchQuickShell = (root: string) => {
    work.start({
      id: crypto.randomUUID(),
      name: pathBaseName(root) || root,
      split: false,
      root,
      panes: [blankPane(root)],
    });
    setMenu(null);
  };

  const renderSessionRow = (s: Session, targetRoot?: string) => {
    const isActive = s.id === active;
    return (
      <div
        key={s.id}
        className={`term-session-item ${isActive ? "is-active" : ""}`}
        onClick={() => {
          if (targetRoot) setSelectedRoot(targetRoot);
          setActive(s.id);
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (targetRoot) setSelectedRoot(targetRoot);
            setActive(s.id);
          }
        }}
        title={s.panes.map((p) => `${p.name}: ${p.cwd}`).join("\n")}
      >
        <span
          className={`term-status-dot ${s.ended ? "is-ended" : "is-running"}`}
          aria-label={s.ended ? "Ended" : "Running"}
        />
        <span className="term-session-name">{s.name}</span>
        {s.panes.length > 1 && <span className="term-session-count">{s.panes.length}</span>}
        <button
          type="button"
          className="aui-icon-btn term-session-close"
          title="Close session"
          aria-label={`Close ${s.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onCloseSession(s);
          }}
        >
          <X size={12} />
        </button>
      </div>
    );
  };

  return (
    <>
      <div className="sidebar-header">
        <span className="sidebar-title">Directories</span>
        <div className="sidebar-actions">
          <button
            type="button"
            className="aui-icon-btn"
            title="Add directory"
            aria-label="Add directory"
            onClick={() => setAdding((v) => !v)}
          >
            <FolderPlus size={15} />
          </button>
        </div>
      </div>

      {adding && (
        <form
          className="term-sidebar-add"
          onSubmit={(e) => {
            e.preventDefault();
            submitDraftPath();
          }}
        >
          <div className="term-sidebar-add-row">
            <input
              ref={addInputRef}
              className="aui-input"
              placeholder="Paste project root path…"
              value={draftPath}
              onChange={(e) => setDraftPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setAdding(false);
                  setDraftPath("");
                }
              }}
            />
            <button
              type="button"
              className="aui-icon-btn"
              title="Browse folder"
              aria-label="Browse folder"
              onClick={() => void pickDirectory()}
            >
              <FolderOpen size={14} />
            </button>
          </div>
          <div className="term-sidebar-add-actions">
            <button type="submit" className="aui-btn aui-btn-primary aui-btn-sm" disabled={!draftPath.trim()}>
              Add
            </button>
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              onClick={() => {
                setAdding(false);
                setDraftPath("");
              }}
            >
              Cancel
            </button>
            {vault && !hasVaultRoot && (
              <button
                type="button"
                className="aui-btn aui-btn-sm term-vault-quick-btn"
                onClick={() => {
                  addRoot(vault);
                  setAdding(false);
                  setDraftPath("");
                  setActive("");
                }}
              >
                Use vault
              </button>
            )}
          </div>
        </form>
      )}

      {roots.length > 0 && (
        <div className="sidebar-search">
          <div className="aui-input-wrap">
            <span className="aui-input-icon">
              <Search size={13} />
            </span>
            <input
              className="aui-input has-icon"
              placeholder="Filter directories…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
      )}

      <div className="sidebar-content">
        {roots.length === 0 ? (
          <div className="term-sidebar-empty">
            <p>Add a project directory to select it and run reusable terminal profiles inside it.</p>
            <form
              className="term-sidebar-empty-form"
              onSubmit={(e) => {
                e.preventDefault();
                submitDraftPath();
              }}
            >
              <input
                className="aui-input"
                placeholder="D:\path\to\project"
                value={draftPath}
                onChange={(e) => setDraftPath(e.target.value)}
              />
              <button
                type="submit"
                className="aui-btn aui-btn-primary aui-btn-sm"
                disabled={!draftPath.trim()}
              >
                <Plus size={13} />
                Add
              </button>
            </form>
            <div className="term-sidebar-empty-actions">
              <button type="button" className="aui-btn aui-btn-sm" onClick={() => void pickDirectory()}>
                <FolderOpen size={13} />
                Browse folder…
              </button>
              {vault && (
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => {
                    addRoot(vault);
                    setActive("");
                  }}
                >
                  Add Notes Vault
                </button>
              )}
            </div>
          </div>
        ) : filteredRoots.length === 0 ? (
          <div className="term-sidebar-no-match">No directories match "{query}".</div>
        ) : (
          <div className="term-root-list">
            {filteredRoots.map((root) => {
              const key = rootKey(root);
              const rootSessions = sessionsByRoot.get(key) ?? [];
              const runningCount = rootSessions.filter((s) => !s.ended).length;
              const isSelected = key === selectedKey;
              const isLauncherActive = isSelected && !active;
              const isExpanded = !collapsed[key] && rootSessions.length > 0;
              const baseName = pathBaseName(root);
              const parentLabel = pathParentLabel(root);

              return (
                <div key={key} className="term-root-group">
                  <div
                    className={`term-root-row ${isSelected ? "is-selected" : ""} ${isLauncherActive ? "is-launcher" : ""}`}
                    onClick={() => {
                      setSelectedRoot(root);
                      setActive("");
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedRoot(root);
                        setActive("");
                      }
                    }}
                    title={root}
                  >
                    {rootSessions.length > 0 ? (
                      <button
                        type="button"
                        className="term-root-chevron"
                        aria-label={isExpanded ? "Collapse sessions" : "Expand sessions"}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
                        }}
                      >
                        {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </button>
                    ) : (
                      <span className="term-root-chevron-spacer" aria-hidden="true" />
                    )}

                    <span className="term-root-icon">
                      {isSelected ? <FolderOpen size={14} /> : <Folder size={14} />}
                    </span>

                    <div className="term-root-meta">
                      <span className="term-root-name">{baseName}</span>
                      {parentLabel && <span className="term-root-sub">{parentLabel}</span>}
                    </div>

                    {runningCount > 0 && (
                      <span
                        className="term-root-live-badge"
                        title={`${runningCount} running session${runningCount === 1 ? "" : "s"}`}
                      >
                        {runningCount}
                      </span>
                    )}

                    <div className="term-root-actions">
                      <button
                        type="button"
                        className="aui-icon-btn term-run-menu-btn"
                        title="Run profile in this directory"
                        aria-label={`Run profile in ${baseName}`}
                        onClick={(e) => openProfileMenu(e, root)}
                      >
                        <Plus size={13} />
                      </button>
                      <button
                        type="button"
                        className="aui-icon-btn"
                        title="Open in Explorer"
                        aria-label={`Open ${baseName} in Explorer`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenExplorer(root);
                        }}
                      >
                        <ExternalLink size={12} />
                      </button>
                      <button
                        type="button"
                        className="aui-icon-btn danger"
                        title="Remove directory from list"
                        aria-label={`Remove ${baseName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeRoot(root);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="term-session-list">
                      {rootSessions.map((s) => renderSessionRow(s, root))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {detachedSessions.length > 0 && (
          <div className="term-sidebar-section">
            <div className="term-sidebar-section-label">Other sessions</div>
            <div className="term-session-list">
              {detachedSessions.map((s) => renderSessionRow(s))}
            </div>
          </div>
        )}

        {jobSessions.length > 0 && (
          <div className="term-sidebar-section">
            <div className="term-sidebar-section-label">
              <Clock3 size={11} /> Scheduled jobs
            </div>
            <div className="term-session-list">
              {jobSessions.map((s) => renderSessionRow(s))}
            </div>
          </div>
        )}
      </div>

      {menu && (
        <div
          ref={menuRef}
          className="term-menu-popover"
          role="menu"
          style={{ top: menu.top, left: menu.left }}
        >
          <div className="term-menu-header" title={menu.root}>
            Run in {pathBaseName(menu.root)}
          </div>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onClick={() => launchQuickShell(menu.root)}
          >
            <SquareTerminal size={14} />
            <span className="term-menu-item-body">
              <strong>Quick shell</strong>
              <small>Blank terminal at root</small>
            </span>
          </button>
          {profiles.length > 0 && <div className="term-menu-divider" />}
          {profiles.map((p) => (
            <button
              key={p.id}
              type="button"
              className="term-menu-item"
              role="menuitem"
              onClick={() => {
                work.startOnRoot(p, menu.root);
                setMenu(null);
              }}
            >
              <TermIcon name={p.icon} size={14} color={p.color} />
              <span className="term-menu-item-body">
                <strong>{p.name}</strong>
                <small>
                  {p.description ||
                    `${p.panes.map((t) => t.name).join(" · ")} · ${p.split ? "Split" : "Tabs"}`}
                </small>
              </span>
            </button>
          ))}
          <div className="term-menu-divider" />
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onClick={() => {
              const target = menu.root;
              setMenu(null);
              setSelectedRoot(target);
              setActive("");
              onNewProfile();
            }}
          >
            <Plus size={14} />
            <span className="term-menu-item-body">
              <strong>New profile…</strong>
            </span>
          </button>
        </div>
      )}
    </>
  );
}
