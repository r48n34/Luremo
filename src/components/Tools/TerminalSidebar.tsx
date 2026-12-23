import { useEffect, useMemo, useRef, useState } from "react";
import {
  AppWindow,
  ChevronDown,
  ChevronRight,
  Clock3,
  Code2,
  Copy,
  ExternalLink,
  FileCode2,
  Folder,
  FolderOpen,
  FolderPlus,
  Pin,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import type { AiCliLauncher } from "../../lib/aiLaunchers";
import type { IdeEntry } from "../../lib/ides";
import { ProjectFileTree } from "./ProjectFileTree";
import { api } from "../../lib/tauri";
import {
  blankPane,
  findBlockedEnvKeys,
  getPaneSteps,
  isRootPinned,
  mergeEnv,
  parseEnvText,
  pathBaseName,
  pathParentLabel,
  resolveRootDropSlot,
  rootKey,
  sortRootsPinnedFirst,
  type Session,
  type Workbench,
} from "../../lib/workbench";
import { TermIcon } from "./ProfileMetaControls";

interface TerminalSidebarProps {
  work: Workbench;
  vault: string;
  ides: IdeEntry[];
  aiLaunchers: AiCliLauncher[];
  focusRequest?: { root: string; seq: number } | null;
  onCloseSession: (session: Session) => void;
  onOpenExplorer: (path: string) => void;
  onOpenExternalTerminal: (path: string) => void;
  onOpenCodeEditor: (path: string) => void;
  onOpenIde: (path: string, ide: IdeEntry) => void;
  onOpenIdeSettings: () => void;
  onCopyPath: (path: string) => void;
  onNewProfile: () => void;
  onOpenFilePreview: (root: string, relPath: string) => void;
  onCompareEnv: (root: string) => void;
  onLaunchAiCli: (root: string, launcher: AiCliLauncher) => void;
}

interface MenuState {
  root: string;
  top: number;
  left: number;
}

type ContextSubmenuId = "profiles" | "ides" | "agents" | "files";

interface SubmenuState {
  id: ContextSubmenuId;
  top: number;
  left: number;
}

interface DropTargetState {
  root: string;
  key: string;
  position: "before" | "after";
}

interface DragState {
  root: string;
  key: string;
  pinned: boolean;
  x: number;
  y: number;
}

interface PendingDrag {
  root: string;
  key: string;
  pinned: boolean;
  startX: number;
  startY: number;
  pointerId: number;
  active: boolean;
}

const DRAG_THRESHOLD_PX = 4;

export function TerminalSidebar({
  work,
  vault,
  ides,
  aiLaunchers,
  focusRequest,
  onCloseSession,
  onOpenExplorer,
  onOpenExternalTerminal,
  onOpenCodeEditor,
  onOpenIde,
  onOpenIdeSettings,
  onCopyPath,
  onNewProfile,
  onOpenFilePreview,
  onCompareEnv,
  onLaunchAiCli,
}: TerminalSidebarProps) {
  const {
    roots,
    pinnedRoots,
    selectedRoot,
    setSelectedRoot,
    addRoot,
    removeRoot,
    togglePinRoot,
    reorderRoots,
    moveRoot,
    profiles,
    sessions,
    active,
    setActive,
  } = work;
  const [query, setQuery] = useState("");
  const [sidebarTab, setSidebarTab] = useState<"roots" | "files">("roots");
  const [adding, setAdding] = useState(false);
  const [draftPath, setDraftPath] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [pulsingRootKey, setPulsingRootKey] = useState("");
  const pulseTimerRef = useRef<number | undefined>(undefined);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [contextMenu, setContextMenu] = useState<MenuState | null>(null);
  const [submenu, setSubmenu] = useState<SubmenuState | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTargetState | null>(null);
  const addInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const submenuCloseTimerRef = useRef<number | undefined>(undefined);
  const listRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const pendingDragRef = useRef<PendingDrag | null>(null);
  const dropTargetRef = useRef<DropTargetState | null>(null);
  const suppressClickRef = useRef(false);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const reorderRootsRef = useRef(reorderRoots);
  reorderRootsRef.current = reorderRoots;

  useEffect(
    () => () => {
      cleanupDragRef.current?.();
      window.clearTimeout(pulseTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!focusRequest?.root) return;
    const targetKey = rootKey(focusRequest.root);
    if (!targetKey) return;
    setSidebarTab("roots");
    setQuery("");
    setPulsingRootKey(targetKey);
    window.clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = window.setTimeout(() => {
      setPulsingRootKey((cur) => (cur === targetKey ? "" : cur));
    }, 1250);
    const raf = requestAnimationFrame(() => {
      const container = listRef.current;
      if (!container) return;
      const selector = `[data-root-key="${CSS.escape(targetKey)}"]`;
      const row = container.querySelector<HTMLElement>(selector);
      row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(raf);
  }, [focusRequest?.root, focusRequest?.seq]);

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

  useEffect(() => {
    if (!contextMenu) {
      setSubmenu(null);
      window.clearTimeout(submenuCloseTimerRef.current);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (contextMenuRef.current?.contains(target) || submenuRef.current?.contains(target)) return;
      setContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setContextMenu(null);
      }
    };
    const onClose = () => setContextMenu(null);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onClose);
    return () => {
      window.clearTimeout(submenuCloseTimerRef.current);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onClose);
    };
  }, [contextMenu]);

  const cancelSubmenuClose = () => {
    window.clearTimeout(submenuCloseTimerRef.current);
  };

  const scheduleSubmenuClose = () => {
    window.clearTimeout(submenuCloseTimerRef.current);
    submenuCloseTimerRef.current = window.setTimeout(() => {
      setSubmenu(null);
    }, 140);
  };

  const openSubmenuFromItem = (id: ContextSubmenuId, el: HTMLElement, itemCount: number) => {
    cancelSubmenuClose();
    const rect = el.getBoundingClientRect();
    const subWidth = 236;
    const estHeight = Math.min(340, 20 + itemCount * 36);
    const fitsRight = rect.right + 4 + subWidth <= window.innerWidth - 8;
    const left = fitsRight ? rect.right + 4 : Math.max(8, rect.left - subWidth - 4);
    const top = Math.max(8, Math.min(rect.top - 5, window.innerHeight - estHeight - 8));
    setSubmenu({ id, top, left });
  };

  const validIdes = useMemo(() => ides.filter((ide) => ide.command.trim().length > 0), [ides]);

  const isFiltering = query.trim().length > 0;
  const filteredRoots = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = sortRootsPinnedFirst(roots, pinnedRoots);
    if (!q) return base;
    return base.filter(
      (r) => r.toLowerCase().includes(q) || pathBaseName(r).toLowerCase().includes(q),
    );
  }, [pinnedRoots, query, roots]);

  const pinnedList = useMemo(
    () => filteredRoots.filter((r) => isRootPinned(pinnedRoots, r)),
    [filteredRoots, pinnedRoots],
  );
  const unpinnedList = useMemo(
    () => filteredRoots.filter((r) => !isRootPinned(pinnedRoots, r)),
    [filteredRoots, pinnedRoots],
  );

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

  const openProfileMenuAt = (
    root: string,
    anchorLeft: number,
    anchorTop: number,
    anchorBottom: number,
  ) => {
    const menuWidth = 224;
    const estHeight = Math.min(320, 110 + profiles.length * 42);
    const left = Math.min(Math.max(8, anchorLeft), window.innerWidth - menuWidth - 8);
    const top =
      anchorBottom + 4 + estHeight > window.innerHeight
        ? Math.max(8, anchorTop - estHeight - 4)
        : anchorBottom + 4;
    setContextMenu(null);
    setMenu((prev) => (prev && rootKey(prev.root) === rootKey(root) ? null : { root, top, left }));
  };

  const openProfileMenu = (e: React.MouseEvent<HTMLButtonElement>, root: string) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    openProfileMenuAt(root, rect.left, rect.top, rect.bottom);
  };

  const enabledLaunchers = useMemo(() => aiLaunchers.filter((l) => l.enabled), [aiLaunchers]);

  const openContextMenu = (e: React.MouseEvent<HTMLDivElement>, root: string) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 236;
    const itemCount = 9 + (enabledLaunchers.length > 0 ? 1 : 0);
    const estHeight = Math.min(400, 44 + itemCount * 33);
    const left = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8));
    const top = Math.max(8, Math.min(e.clientY, window.innerHeight - estHeight - 8));
    setMenu(null);
    setSubmenu(null);
    setContextMenu({ root, top, left });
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
          if (e.target !== e.currentTarget) return;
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

  const startPointerDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    root: string,
    key: string,
    pinned: boolean,
    canDrag: boolean,
  ) => {
    if (!canDrag || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, a, select, textarea")) return;

    cleanupDragRef.current?.();
    const pending: PendingDrag = {
      root,
      key,
      pinned,
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
      active: false,
    };
    pendingDragRef.current = pending;

    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onCancel);
      document.body.classList.remove("is-term-root-dragging");
      pendingDragRef.current = null;
      dropTargetRef.current = null;
      cleanupDragRef.current = null;
      setDragState(null);
      setDropTarget(null);
    };

    const finish = (commit: boolean) => {
      const wasActive = pending.active;
      const drop = dropTargetRef.current;
      cleanup();
      if (wasActive) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        if (commit && drop) {
          reorderRootsRef.current(pending.root, drop.root, drop.position);
        }
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pending.pointerId) return;
      if (!pending.active) {
        if (
          Math.hypot(ev.clientX - pending.startX, ev.clientY - pending.startY) < DRAG_THRESHOLD_PX
        ) {
          return;
        }
        pending.active = true;
        setMenu(null);
        setContextMenu(null);
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("is-term-root-dragging");
        setDragState({
          root: pending.root,
          key: pending.key,
          pinned: pending.pinned,
          x: ev.clientX,
          y: ev.clientY,
        });
      } else if (ghostRef.current) {
        ghostRef.current.style.transform = `translate3d(${ev.clientX + 12}px, ${ev.clientY - 14}px, 0)`;
      }

      const rowEls = Array.from(
        listRef.current?.querySelectorAll<HTMLElement>(".term-root-row") ?? [],
      ).filter((el) => el.dataset.rootPinned === String(pending.pinned));
      const rows = rowEls
        .map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            root: el.dataset.rootPath ?? "",
            key: el.dataset.rootKey ?? "",
            midY: rect.top + rect.height / 2,
          };
        })
        .filter((row) => Boolean(row.key && row.root));

      const nextTarget = resolveRootDropSlot(rows, pending.key, ev.clientY);
      const prev = dropTargetRef.current;
      const changed = prev?.key !== nextTarget?.key || prev?.position !== nextTarget?.position;
      if (changed) {
        dropTargetRef.current = nextTarget;
        setDropTarget(nextTarget);
      }
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pending.pointerId) return;
      finish(true);
    };

    const onCancel = () => {
      finish(false);
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        finish(false);
      }
    };

    cleanupDragRef.current = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onCancel);
  };

  const renderRootGroup = (root: string) => {
    const key = rootKey(root);
    const pinned = isRootPinned(pinnedRoots, root);
    const rootSessions = sessionsByRoot.get(key) ?? [];
    const runningCount = rootSessions.filter((s) => !s.ended).length;
    const isSelected = key === selectedKey;
    const isLauncherActive = isSelected && !active;
    const isExpanded = !collapsed[key] && rootSessions.length > 0;
    const baseName = pathBaseName(root);
    const parentLabel = pathParentLabel(root);
    const isDragging = dragState !== null && dragState.key === key;
    const dropPos = dropTarget?.key === key ? dropTarget.position : null;
    const sectionCount = pinned ? pinnedList.length : unpinnedList.length;
    const canDrag = !isFiltering && sectionCount > 1;

    return (
      <div key={key} className="term-root-group">
        <div
          className={[
            "term-root-row",
            isSelected ? "is-selected" : "",
            pulsingRootKey === key ? "is-focus-pulse" : "",
            isLauncherActive ? "is-launcher" : "",
            pinned ? "is-pinned" : "",
            canDrag ? "is-draggable" : "",
            isDragging ? "is-dragging" : "",
            dropPos === "before" ? "is-drop-before" : "",
            dropPos === "after" ? "is-drop-after" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          data-root-key={key}
          data-root-path={root}
          data-root-pinned={String(pinned)}
          onPointerDown={(e) => startPointerDrag(e, root, key, pinned, canDrag)}
          onContextMenu={(e) => openContextMenu(e, root)}
          onClick={() => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false;
              return;
            }
            setSelectedRoot(root);
            setActive("");
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
              e.preventDefault();
              moveRoot(root, e.key === "ArrowUp" ? -1 : 1);
              return;
            }
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setSelectedRoot(root);
              setActive("");
            }
          }}
          title={canDrag ? `${root}\nDrag or Alt+↑/↓ to reorder` : root}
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

          {pinned && (
            <span className="term-root-pin-indicator" aria-hidden="true" title="Pinned">
              <Pin size={11} />
            </span>
          )}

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
              className={`aui-icon-btn ${pinned ? "is-pinned" : ""}`}
              title={pinned ? "Unpin directory" : "Pin directory to top"}
              aria-label={pinned ? `Unpin ${baseName}` : `Pin ${baseName}`}
              aria-pressed={pinned}
              onClick={(e) => {
                e.stopPropagation();
                togglePinRoot(root);
              }}
            >
              <Pin size={12} />
            </button>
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
              title="Open code editor"
              aria-label={`Open ${baseName} in code editor`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenCodeEditor(root);
              }}
            >
              <FileCode2 size={12} />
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
  };

  return (
    <>
      <div className="sidebar-header">
        <div
          className="segmented term-sidebar-tabs"
          role="tablist"
          aria-label="Project sidebar tabs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "roots"}
            className={`segmented-btn ${sidebarTab === "roots" ? "is-active" : ""}`}
            onClick={() => setSidebarTab("roots")}
          >
            Directories
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "files"}
            className={`segmented-btn ${sidebarTab === "files" ? "is-active" : ""}`}
            onClick={() => setSidebarTab("files")}
          >
            Files
          </button>
        </div>
        <div className="sidebar-actions">
          {sidebarTab === "roots" && (
            <button
              type="button"
              className="aui-icon-btn"
              title="Add directory"
              aria-label="Add directory"
              onClick={() => setAdding((v) => !v)}
            >
              <FolderPlus size={15} />
            </button>
          )}
        </div>
      </div>

      {sidebarTab === "files" ? (
        <ProjectFileTree
          root={selectedRoot}
          onOpenFile={onOpenFilePreview}
          onCompareEnv={onCompareEnv}
        />
      ) : (
        <>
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
                <button
                  type="submit"
                  className="aui-btn aui-btn-primary aui-btn-sm"
                  disabled={!draftPath.trim()}
                >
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
                <p>
                  Add a project directory to select it and run reusable terminal profiles inside it.
                </p>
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
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => void pickDirectory()}
                  >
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
              <div ref={listRef} className="term-root-list">
                {pinnedList.length > 0 && (
                  <>
                    <div className="term-root-section-label">
                      <Pin size={11} /> Pinned
                    </div>
                    {pinnedList.map(renderRootGroup)}
                    {unpinnedList.length > 0 && (
                      <div className="term-root-section-label term-root-section-spaced">
                        Directories
                      </div>
                    )}
                  </>
                )}
                {unpinnedList.map(renderRootGroup)}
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
        </>
      )}

      {dragState && (
        <div
          ref={ghostRef}
          className="term-root-drag-ghost"
          aria-hidden="true"
          style={{
            transform: `translate3d(${dragState.x + 12}px, ${dragState.y - 14}px, 0)`,
          }}
        >
          <Folder size={13} />
          <span>{pathBaseName(dragState.root)}</span>
        </div>
      )}

      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="term-menu-popover term-context-menu"
          role="menu"
          aria-label={`Actions for ${pathBaseName(contextMenu.root)}`}
          style={{ top: contextMenu.top, left: contextMenu.left }}
        >
          <div className="term-menu-header" title={contextMenu.root}>
            {pathBaseName(contextMenu.root)}
          </div>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              setContextMenu(null);
              launchQuickShell(target);
            }}
          >
            <SquareTerminal size={14} />
            <span className="term-menu-item-body">
              <strong>Quick shell</strong>
            </span>
          </button>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              setContextMenu(null);
              onOpenCodeEditor(target);
            }}
          >
            <FileCode2 size={14} />
            <span className="term-menu-item-body">
              <strong>Open code editor</strong>
            </span>
          </button>
          <button
            type="button"
            className={`term-menu-item ${submenu?.id === "profiles" ? "is-sub-open" : ""}`}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={submenu?.id === "profiles"}
            onMouseEnter={(e) =>
              openSubmenuFromItem("profiles", e.currentTarget, profiles.length + 1)
            }
            onMouseLeave={scheduleSubmenuClose}
            onClick={(e) => openSubmenuFromItem("profiles", e.currentTarget, profiles.length + 1)}
          >
            <Plus size={14} />
            <span className="term-menu-item-body">
              <strong>Run profile</strong>
            </span>
            <ChevronRight size={13} className="term-menu-caret" aria-hidden="true" />
          </button>
          {enabledLaunchers.length > 0 && (
            <button
              type="button"
              className={`term-menu-item ${submenu?.id === "agents" ? "is-sub-open" : ""}`}
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={submenu?.id === "agents"}
              onMouseEnter={(e) =>
                openSubmenuFromItem("agents", e.currentTarget, enabledLaunchers.length)
              }
              onMouseLeave={scheduleSubmenuClose}
              onClick={(e) =>
                openSubmenuFromItem("agents", e.currentTarget, enabledLaunchers.length)
              }
            >
              <Sparkles size={14} />
              <span className="term-menu-item-body">
                <strong>AI Agents</strong>
              </span>
              <ChevronRight size={13} className="term-menu-caret" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className={`term-menu-item ${submenu?.id === "ides" ? "is-sub-open" : ""}`}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={submenu?.id === "ides"}
            onMouseEnter={(e) => openSubmenuFromItem("ides", e.currentTarget, validIdes.length + 1)}
            onMouseLeave={scheduleSubmenuClose}
            onClick={(e) => openSubmenuFromItem("ides", e.currentTarget, validIdes.length + 1)}
          >
            <Code2 size={14} />
            <span className="term-menu-item-body">
              <strong>Open in IDE</strong>
            </span>
            <ChevronRight size={13} className="term-menu-caret" aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`term-menu-item ${submenu?.id === "files" ? "is-sub-open" : ""}`}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={submenu?.id === "files"}
            onMouseEnter={(e) => openSubmenuFromItem("files", e.currentTarget, 3)}
            onMouseLeave={scheduleSubmenuClose}
            onClick={(e) => openSubmenuFromItem("files", e.currentTarget, 3)}
          >
            <FileCode2 size={14} />
            <span className="term-menu-item-body">
              <strong>Files</strong>
            </span>
            <ChevronRight size={13} className="term-menu-caret" aria-hidden="true" />
          </button>

          <div className="term-menu-divider" />
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              setContextMenu(null);
              onOpenExternalTerminal(target);
            }}
          >
            <AppWindow size={14} />
            <span className="term-menu-item-body">
              <strong>Open terminal in new window</strong>
            </span>
          </button>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              setContextMenu(null);
              togglePinRoot(target);
            }}
          >
            <Pin size={14} />
            <span className="term-menu-item-body">
              <strong>
                {isRootPinned(pinnedRoots, contextMenu.root) ? "Unpin directory" : "Pin directory"}
              </strong>
            </span>
          </button>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              setContextMenu(null);
              onCopyPath(target);
            }}
          >
            <Copy size={14} />
            <span className="term-menu-item-body">
              <strong>Copy path</strong>
            </span>
          </button>

          <div className="term-menu-divider" />
          <button
            type="button"
            className="term-menu-item danger"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              setContextMenu(null);
              removeRoot(target);
            }}
          >
            <Trash2 size={14} />
            <span className="term-menu-item-body">
              <strong>Remove from list</strong>
            </span>
          </button>
        </div>
      )}

      {contextMenu && submenu && (
        <div
          ref={submenuRef}
          className="term-menu-popover term-submenu-popover"
          role="menu"
          style={{ top: submenu.top, left: submenu.left }}
          onMouseEnter={cancelSubmenuClose}
          onMouseLeave={scheduleSubmenuClose}
        >
          {submenu.id === "profiles" && (
            <>
              {profiles.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="term-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const target = contextMenu.root;
                    setContextMenu(null);
                    work.startOnRoot(p, target);
                  }}
                >
                  <TermIcon name={p.icon} size={14} color={p.color} />
                  <span className="term-menu-item-body">
                    <strong>{p.name}</strong>
                    <small>{p.description || `${p.panes.map((t) => t.name).join(" · ")}`}</small>
                  </span>
                  {p.pinned && <Pin size={11} className="term-menu-pin" aria-label="Pinned" />}
                </button>
              ))}
              {profiles.length > 0 && <div className="term-menu-divider" />}
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.root;
                  setContextMenu(null);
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
            </>
          )}

          {submenu.id === "agents" &&
            enabledLaunchers.map((launcher) => (
              <button
                key={launcher.id}
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.root;
                  setContextMenu(null);
                  onLaunchAiCli(target, launcher);
                }}
              >
                <TermIcon name={launcher.icon} size={14} color={launcher.color} />
                <span className="term-menu-item-body">
                  <strong>{launcher.label}</strong>
                  <small>{launcher.command}</small>
                </span>
              </button>
            ))}

          {submenu.id === "ides" && (
            <>
              {validIdes.map((ide) => (
                <button
                  key={ide.id}
                  type="button"
                  className="term-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const target = contextMenu.root;
                    setContextMenu(null);
                    onOpenIde(target, ide);
                  }}
                >
                  <Code2 size={14} />
                  <span className="term-menu-item-body">
                    <strong>{ide.name.trim() || "IDE"}</strong>
                  </span>
                </button>
              ))}
              {validIdes.length > 0 && <div className="term-menu-divider" />}
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  setContextMenu(null);
                  onOpenIdeSettings();
                }}
              >
                <Settings2 size={14} />
                <span className="term-menu-item-body">
                  <strong>{validIdes.length > 0 ? "Manage IDEs…" : "Configure IDEs…"}</strong>
                </span>
              </button>
            </>
          )}

          {submenu.id === "files" && (
            <>
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.root;
                  setContextMenu(null);
                  setSelectedRoot(target);
                  setSidebarTab("files");
                }}
              >
                <FileCode2 size={14} />
                <span className="term-menu-item-body">
                  <strong>Browse files (read-only)</strong>
                </span>
              </button>
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.root;
                  setContextMenu(null);
                  onCompareEnv(target);
                }}
              >
                <ShieldCheck size={14} />
                <span className="term-menu-item-body">
                  <strong>Compare .env keys</strong>
                </span>
              </button>
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.root;
                  setContextMenu(null);
                  onOpenExplorer(target);
                }}
              >
                <ExternalLink size={14} />
                <span className="term-menu-item-body">
                  <strong>Open in Explorer</strong>
                </span>
              </button>
            </>
          )}
        </div>
      )}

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
          {aiLaunchers.some((l) => l.enabled) && (
            <>
              <div className="term-menu-divider" />
              {aiLaunchers
                .filter((l) => l.enabled)
                .map((launcher) => (
                  <button
                    key={launcher.id}
                    type="button"
                    className="term-menu-item"
                    role="menuitem"
                    onClick={() => {
                      const target = menu.root;
                      setMenu(null);
                      onLaunchAiCli(target, launcher);
                    }}
                  >
                    <TermIcon name={launcher.icon} size={14} color={launcher.color} />
                    <span className="term-menu-item-body">
                      <strong>{launcher.label}</strong>
                      <small>{launcher.command}</small>
                    </span>
                  </button>
                ))}
            </>
          )}
          {profiles.length > 0 && <div className="term-menu-divider" />}
          {profiles.map((p) => {
            const allEnv = p.panes.reduce<Record<string, string>>(
              (acc, t) => ({ ...acc, ...mergeEnv(p.env, t.env) }),
              parseEnvText(p.env),
            );
            const envKeys = Object.keys(allEnv);
            const blockedKeys = findBlockedEnvKeys(allEnv);
            const cmdCount = p.panes.reduce(
              (sum, t) => sum + getPaneSteps(t).filter((s) => s.command.trim().length > 0).length,
              0,
            );
            const metaParts = [
              p.description ||
                `${p.panes.map((t) => t.name).join(" · ")} · ${p.split ? "Split" : "Tabs"}`,
              cmdCount > 0 ? `${cmdCount} cmd${cmdCount === 1 ? "" : "s"}` : "",
              envKeys.length > 0
                ? `env: ${envKeys.slice(0, 3).join(", ")}${envKeys.length > 3 ? "…" : ""}`
                : "",
              blockedKeys.length > 0 ? "blocked env" : "",
            ].filter(Boolean);
            return (
              <button
                key={p.id}
                type="button"
                className="term-menu-item"
                role="menuitem"
                title={[
                  cmdCount > 0
                    ? `Commands:\n${p.panes
                        .flatMap((t) =>
                          getPaneSteps(t)
                            .filter((s) => s.command.trim())
                            .map((s) => `[${s.action}] ${s.command.trim()}`),
                        )
                        .join("\n")}`
                    : "",
                  envKeys.length > 0 ? `Env keys: ${envKeys.join(", ")}` : "",
                  blockedKeys.length > 0 ? `Blocked env: ${blockedKeys.join(", ")}` : "",
                ]
                  .filter(Boolean)
                  .join("\n")}
                onClick={() => {
                  work.startOnRoot(p, menu.root);
                  setMenu(null);
                }}
              >
                <TermIcon name={p.icon} size={14} color={p.color} />
                <span className="term-menu-item-body">
                  <strong>{p.name}</strong>
                  <small>{metaParts.join(" · ")}</small>
                </span>
                {p.pinned && <Pin size={11} className="term-menu-pin" aria-label="Pinned" />}
              </button>
            );
          })}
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
